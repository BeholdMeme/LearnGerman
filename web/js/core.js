/*
 * Learn German - shared logic for the web app (browser main thread, workers and Node tests).
 */
(function (root) {
  'use strict';

  // ------------------------------------------------------------------ SentencePiece unigram tokenizer
  const SPACE = '▁';
  const UNK_PENALTY = 10.0;

  function isWs(c) {
    // Java: Character.isWhitespace || Character.isSpaceChar
    return /[\t\n\u000b\f\r\u001c-\u001f \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/.test(c);
  }

  class SpmTokenizer {
    constructor(tsvText) {
      this.scores = new Map();
      let minScore = Infinity, maxLen = 1;
      for (const line of tsvText.split('\n')) {
        if (!line) continue;
        const p = line.split('\t');
        if (p.length < 3) continue;
        const type = parseInt(p[2], 10);
        const score = parseFloat(p[1]);
        if (type === 1 || type === 4) {
          this.scores.set(p[0], type === 4 ? 0 : Math.fround(score));
          maxLen = Math.max(maxLen, p[0].length);
        }
        if (type === 1) minScore = Math.min(minScore, Math.fround(score));
      }
      this.maxPieceLen = maxLen;
      this.unkScore = Math.fround(minScore - UNK_PENALTY);
    }

    static normalize(text) {
      const s = text.normalize('NFKC');
      let b = '';
      let lastSpace = true;
      for (const c of s) {
        if (isWs(c)) {
          if (!lastSpace) { b += ' '; lastSpace = true; }
        } else if (/\p{Cc}/u.test(c)) {
          // drop control characters
        } else {
          b += c;
          lastSpace = false;
        }
      }
      b = b.replace(/ +$/, '');
      if (!b) return '';
      return (SPACE + b).split(' ').join(SPACE);
    }

    encode(text) {
      const s = SpmTokenizer.normalize(text);
      const n = s.length;
      const out = [];
      if (n === 0) return out;
      const best = new Float32Array(n + 1).fill(-Infinity);
      const from = new Int32Array(n + 1);
      const unk = new Uint8Array(n + 1);
      best[0] = 0;
      for (let i = 0; i < n; i++) {
        if (best[i] === -Infinity) continue;
        const code = s.charCodeAt(i);
        if (code >= 0xdc00 && code <= 0xdfff && i > 0) {
          const prev = s.charCodeAt(i - 1);
          if (prev >= 0xd800 && prev <= 0xdbff) continue;
        }
        let matchedSingle = false;
        const charLen = (code >= 0xd800 && code <= 0xdbff && i + 1 < n) ? 2 : 1;
        const limit = Math.min(n, i + this.maxPieceLen);
        for (let j = i + 1; j <= limit; j++) {
          const sc = this.scores.get(s.substring(i, j));
          if (sc === undefined) continue;
          if (j === i + charLen) matchedSingle = true;
          const v = Math.fround(best[i] + sc);
          if (v > best[j]) { best[j] = v; from[j] = i; unk[j] = 0; }
        }
        if (!matchedSingle) {
          const j = i + charLen;
          const v = Math.fround(best[i] + this.unkScore);
          if (v > best[j]) { best[j] = v; from[j] = i; unk[j] = 1; }
        }
      }
      const rev = [], revUnk = [];
      for (let j = n; j > 0; j = from[j]) { rev.push(s.substring(from[j], j)); revUnk.push(unk[j]); }
      let lastWasUnk = false;
      for (let k = rev.length - 1; k >= 0; k--) {
        if (revUnk[k] && lastWasUnk) out[out.length - 1] += rev[k];
        else out.push(rev[k]);
        lastWasUnk = !!revUnk[k];
      }
      return out;
    }

    static detokenize(pieces) {
      return pieces.join('').split(SPACE).join(' ').trim();
    }
  }

  // ------------------------------------------------------------------ Marian (Opus-MT) translator
  function parseProps(text) {
    const p = {};
    for (const raw of text.split('\n')) {
      const line = raw.trim();
      if (!line || line[0] === '#' || line.indexOf('=') < 0) continue;
      const k = line.slice(0, line.indexOf('=')).trim();
      p[k] = line.slice(line.indexOf('=') + 1).trim();
    }
    return p;
  }

  function prepareText(text) {
    let t = text.trim().split(/\s+/).filter(Boolean).join(' ');
    if (!t) return t;
    const first = String.fromCodePoint(t.codePointAt(0));
    t = first.toUpperCase() + t.slice(first.length);
    if ('.!?…'.indexOf(t[t.length - 1]) < 0) t += '.';
    return t;
  }

  class MarianTranslator {
    /** files: {props, spm, vocab (strings), encoder, decoder (ArrayBuffer/Uint8Array)}; ort = onnxruntime-web */
    static async create(ort, files) {
      const tr = new MarianTranslator();
      const p = parseProps(files.props);
      tr.ort = ort;
      tr.eos = +p.eos_token_id; tr.pad = +p.pad_token_id; tr.unk = +p.unk_token_id;
      tr.start = +p.decoder_start_token_id; tr.heads = +p.decoder_attention_heads;
      tr.headDim = (+p.d_model) / tr.heads;
      tr.maxInputTokens = +(p.max_input_tokens || 200);
      tr.tok = new SpmTokenizer(files.spm);
      tr.id2piece = files.vocab.split('\n');
      if (tr.id2piece.length && tr.id2piece[tr.id2piece.length - 1] === '') tr.id2piece.pop();
      tr.piece2id = new Map();
      tr.id2piece.forEach((pc, i) => { if (!tr.piece2id.has(pc)) tr.piece2id.set(pc, i); });
      // memory-lean settings (phones): no arena / pre-planned buffers; results are identical
      const opts = { executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableCpuMemArena: false, enableMemPattern: false };
      const bytes = b => (b instanceof Uint8Array ? b : new Uint8Array(b));
      tr.encoder = await ort.InferenceSession.create(bytes(files.encoder), opts);
      tr.decoder = await ort.InferenceSession.create(bytes(files.decoder), opts);
      return tr;
    }

    async release() {
      try { if (this.encoder) await this.encoder.release(); } catch (e) { /* ignore */ }
      try { if (this.decoder) await this.decoder.release(); } catch (e) { /* ignore */ }
      this.encoder = this.decoder = null;
    }

    encodeIds(text) {
      const pieces = this.tok.encode(text);
      const n = Math.min(pieces.length, this.maxInputTokens - 1);
      const ids = new Array(n + 1);
      for (let i = 0; i < n; i++) {
        const id = this.piece2id.get(pieces[i]);
        ids[i] = id === undefined ? this.unk : id;
      }
      ids[n] = this.eos;
      return ids;
    }

    async translateIds(src) {
      const ort = this.ort;
      const T = (type, data, dims) => new ort.Tensor(type, data, dims);
      const ids = T('int64', BigInt64Array.from(src.map(BigInt)), [1, src.length]);
      const mask = T('int64', new BigInt64Array(src.length).fill(1n), [1, src.length]);
      const enc = await this.encoder.run({ input_ids: ids, attention_mask: mask });
      const hidden = enc.last_hidden_state;
      const dummy = T('float32', new Float32Array(this.heads * this.headDim), [1, this.heads, 1, this.headDim]);
      const maxLen = Math.min(256, 3 * src.length + 10);
      let first = null, prev = null;
      let last = this.start;
      const out = [];
      for (let step = 0; step < maxLen; step++) {
        const feeds = {};
        for (const name of this.decoder.inputNames) {
          if (name === 'input_ids') feeds[name] = T('int64', BigInt64Array.from([BigInt(last)]), [1, 1]);
          else if (name === 'encoder_attention_mask') feeds[name] = mask;
          else if (name === 'encoder_hidden_states') feeds[name] = hidden;
          else if (name === 'use_cache_branch') feeds[name] = T('bool', new Uint8Array([step > 0 ? 1 : 0]), [1]);
          else if (name.startsWith('past_key_values')) {
            if (step === 0) feeds[name] = dummy;
            else {
              const present = 'present' + name.slice('past_key_values'.length);
              feeds[name] = (present.indexOf('.encoder.') >= 0 ? first : prev)[present];
            }
          } else throw new Error('unexpected decoder input ' + name);
        }
        const res = await this.decoder.run(feeds);
        if (step === 0) first = res;
        prev = res;
        const logits = res.logits;
        const vocab = logits.dims[logits.dims.length - 1];
        const data = logits.data;
        const base = data.length - vocab;
        let best = -1, bestV = -Infinity;
        for (let v = 0; v < vocab; v++) {
          if (v === this.pad) continue;
          const x = data[base + v];
          if (x > bestV) { bestV = x; best = v; }
        }
        if (best === this.eos || best < 0) break;
        out.push(best);
        last = best;
      }
      return out;
    }

    decodeIds(ids) {
      const pieces = [];
      for (const id of ids) {
        if (id === this.pad || id === this.eos || id === this.unk || id < 0 || id >= this.id2piece.length) continue;
        pieces.push(this.id2piece[id]);
      }
      return SpmTokenizer.detokenize(pieces);
    }

    async translate(text) {
      const t = prepareText(text);
      if (!t) return '';
      return this.decodeIds(await this.translateIds(this.encodeIds(t)));
    }
  }

  // ------------------------------------------------------------------ stress dictionary + pronouncer
  // ------------------------------------------------------------------ German pronunciation for English speakers
  // Dictionary (word -> respelling from espeak-ng, stressed syllable in CAPITALS) + compound splitting
  // + spelling rules for words that are not in the dictionary.
  class PronDict {
    /** text: "word\trespelling\n" lines */
    constructor(text) {
      this.map = new Map();
      if (!text) return;
      if (typeof text !== 'string') text = new TextDecoder().decode(text);
      for (const line of text.split('\n')) {
        const t = line.indexOf('\t');
        if (t > 0) this.map.set(line.slice(0, t), line.slice(t + 1).trim());
      }
    }
    get(w) { return this.map.get(w); }
  }
  const StressDict = PronDict;   // older name used by the app

  const DE_WORD = /[A-Za-zÄÖÜäöüß]+/g;
  const PREFIX_UNSTRESSED = ['be', 'ge', 'er', 'ver', 'zer', 'ent', 'emp', 'miss'];

  function ruleSyllables(w) {
    // German spelling -> sound units, then group into syllables around the vowels
    const units = [];
    let i = 0;
    const s = w;
    const at = (str) => s.startsWith(str, i);
    while (i < s.length) {
      const start = i === 0;
      let m = null;
      const rules = [
        ['tsch', 'ch', 0], ['sch', 'sh', 0], ['chs', 'ks', 0], ['ch', 'kh', 0], ['ck', 'k', 0], ['ph', 'f', 0], ['th', 't', 0],
        ['qu', 'kv', 0], ['ng', 'ng', 0], ['nk', 'ngk', 0], ['tz', 'ts', 0], ['ß', 's', 0], ['ss', 's', 0],
        ['ie', 'ee', 1], ['ei', 'ai', 1], ['ai', 'ai', 1], ['ey', 'ai', 1], ['eu', 'oy', 1], ['äu', 'oy', 1], ['au', 'ow', 1],
        ['aa', 'ah', 1], ['ee', 'ay', 1], ['oo', 'oh', 1], ['ah', 'ah', 1], ['eh', 'ay', 1], ['ih', 'ee', 1], ['oh', 'oh', 1],
        ['uh', 'oo', 1], ['äh', 'eh', 1], ['öh', 'ur', 1], ['üh', 'ew', 1],
        ['ä', 'eh', 1], ['ö', 'ur', 1], ['ü', 'ew', 1], ['a', 'ah', 1], ['e', 'eh', 1], ['i', 'i', 1], ['o', 'o', 1], ['u', 'u', 1], ['y', 'ew', 1],
        ['z', 'ts', 0], ['w', 'v', 0], ['v', 'f', 0], ['j', 'y', 0],
      ];
      if (start && (at('sp') || at('st'))) { units.push(['sh', 0]); units.push([s[i + 1], 0]); i += 2; continue; }
      for (const [g, out, vowel] of rules) if (at(g)) { m = [out, vowel, g.length]; break; }
      if (m) { units.push([m[0], m[1]]); i += m[2]; continue; }
      const c = s[i];
      if (c === 's' && start && /[aeiouäöüy]/.test(s[i + 1] || '')) units.push(['z', 0]);
      else units.push([c, 0]);
      i++;
    }
    // endings
    const last = units.length - 1;
    if (last >= 0 && !units[last][1]) {
      const dev = { b: 'p', d: 't', g: 'k' };
      if (dev[units[last][0]]) units[last][0] = dev[units[last][0]];
      if (w.endsWith('ig')) units[last][0] = 'kh';
    }
    if (w.endsWith('er') && units.length > 2) { units.pop(); units[units.length - 1] = ['uh', 1]; }
    else if (/[^aeiou]e$/.test(w) && units.length > 1) units[units.length - 1] = ['uh', 1];
    else if (/[^aeiou]en$/.test(w) && units.length > 2) units[units.length - 2] = ['uh', 1];
    // syllables
    const nuclei = [];
    units.forEach((u, k) => { if (u[1]) nuclei.push(k); });
    if (!nuclei.length) return [units.map(u => u[0]).join('')];
    const syls = [];
    let st = 0;
    nuclei.forEach((k, n) => {
      let end = units.length;
      if (n + 1 < nuclei.length) {
        const next = nuclei[n + 1];
        const cons = next - k - 1;
        end = cons <= 1 ? k + 1 : next - 1;
      }
      syls.push(units.slice(st, end).map(u => u[0]).join(''));
      st = end;
    });
    return syls;
  }

  function ruleRespell(w) {
    const syls = ruleSyllables(w);
    if (syls.length < 2) return syls.join('');
    let stress = 0;
    if (PREFIX_UNSTRESSED.some(p => w.startsWith(p) && w.length > p.length + 2)) stress = 1;
    return syls.map((x, k) => (k === stress ? x.toUpperCase() : x)).join('-');
  }

  class Pronouncer {
    constructor(dict) { this.dict = dict instanceof PronDict ? dict : new PronDict(dict); this.cache = new Map(); }

    /** one lower-case word */
    word(w) {
      if (this.cache.has(w)) return this.cache.get(w);
      let r = this.dict.get(w);
      if (!r) r = this.compound(w) || ruleRespell(w);
      this.cache.set(w, r);
      return r;
    }

    /** German compounds: Hauptbahnhof = haupt + bahnhof; the first part keeps the stress */
    compound(w) {
      const n = w.length;
      if (n < 6) return null;
      const best = new Array(n + 1).fill(null);
      best[0] = [];
      for (let i = 0; i < n; i++) {
        if (!best[i]) continue;
        for (let j = n; j >= i + 3; j--) {
          let part = w.slice(i, j);
          let r = this.dict.get(part);
          // linking -s- / -n- between parts (Arbeitsplatz, Straßenbahn)
          if (!r && i > 0 && (part[0] === 's' || part[0] === 'n') && w.slice(i + 1, j).length >= 3 && this.dict.get(w.slice(i + 1, j))) {
            const prev = best[i];
            if (prev.length) {
              const cand = prev.slice(0, -1).concat([prev[prev.length - 1] + part[0]], [this.dict.get(w.slice(i + 1, j))]);
              if (!best[j] || best[j].length > cand.length) best[j] = cand;
            }
            continue;
          }
          if (r && (!best[j] || best[j].length > best[i].length + 1)) best[j] = best[i].concat([r]);
        }
      }
      const parts = best[n];
      if (!parts || parts.length < 2) return null;
      return parts.map((p, k) => (k === 0 ? p : p.toLowerCase())).join('-');
    }

    pronounce(text) {
      return String(text).replace(DE_WORD, m => {
        const w = m.toLowerCase();
        return this.word(w);
      });
    }
  }

  // ------------------------------------------------------------------ German numbers
  const MAX = 999999999999;
  const DE_UNITS = ['null', 'eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun'];
  const DE_TEENS = ['zehn', 'elf', 'zwölf', 'dreizehn', 'vierzehn', 'fünfzehn', 'sechzehn', 'siebzehn', 'achtzehn', 'neunzehn'];
  const DE_TENS = ['', '', 'zwanzig', 'dreißig', 'vierzig', 'fünfzig', 'sechzig', 'siebzig', 'achtzig', 'neunzig'];

  function under100(n, final) {
    if (n < 10) return n === 1 ? (final ? 'eins' : 'ein') : DE_UNITS[n];
    if (n < 20) return DE_TEENS[n - 10];
    const t = Math.floor(n / 10), u = n % 10;
    return u ? (u === 1 ? 'ein' : DE_UNITS[u]) + 'und' + DE_TENS[t] : DE_TENS[t];
  }
  /** 0 < n < 1000, written as one word; `final` = this is the end of the number (eins vs ein) */
  function under1000(n, final) {
    const h = Math.floor(n / 100), r = n % 100;
    let s = '';
    if (h) s = (h === 1 ? '' : DE_UNITS[h]) + 'hundert';
    if (r) s += under100(r, final);
    return s;
  }
  function numberToWords(n) {
    n = Math.trunc(Number(n));
    if (!isFinite(n) || Math.abs(n) > MAX) throw new Error('number out of range');
    if (n < 0) return 'minus ' + numberToWords(-n);
    if (n === 0) return 'null';
    const parts = [];
    const bil = Math.floor(n / 1e9), mil = Math.floor(n / 1e6) % 1000, rest = n % 1e6;
    if (bil) parts.push(bil === 1 ? 'eine Milliarde' : under1000(bil, false) + ' Milliarden');
    if (mil) parts.push(mil === 1 ? 'eine Million' : under1000(mil, false) + ' Millionen');
    if (rest) {
      const th = Math.floor(rest / 1000), r = rest % 1000;
      let w = '';
      if (th) w += (th === 1 ? '' : under1000(th, false)) + 'tausend';
      if (r) w += under1000(r, true);
      parts.push(w);
    }
    return parts.join(' ');
  }
  function formatDigits(n) {
    const s = String(Math.abs(Math.trunc(n)));
    const g = s.length > 4 ? s.replace(/\B(?=(\d{3})+(?!\d))/g, '.') : s;
    return (n < 0 ? '-' : '') + g;
  }

  // ordinals: der/die/das fünfte (form 'base'), am fünften (form 'dat': dates, "on the 5th")
  const DE_ORD_SMALL = { 1: 'erste', 3: 'dritte', 7: 'siebte', 8: 'achte' };
  function numberToOrdinal(n, form) {
    n = Math.trunc(Number(n));
    if (!(n >= 1 && n <= MAX)) throw new Error('number out of range');
    let w;
    const r = n % 100;
    if (n < 20) w = DE_ORD_SMALL[n] || (numberToWords(n) + 'te');
    else if (r >= 1 && r < 20 && n >= 100) {
      const head = numberToWords(n - r).replace(/ /g, '').toLowerCase().replace(/^eine/, '');
      w = head + (DE_ORD_SMALL[r] || (numberToWords(r) + 'te'));
    } else w = numberToWords(n).replace(/ /g, '').toLowerCase().replace(/^eine(?=milli)/, '').replace(/million(en)?$/, 'million').replace(/milliarden?$/, 'milliard') + 'ste';
    w = w.replace('einste', 'erste');
    if (form === 'dat' || form === 'f') return w + 'n';
    return w;
  }
  function ordinalSuffix(n) {
    n = Math.trunc(Number(n));
    if (n % 100 >= 11 && n % 100 <= 13) return n + 'th';
    return n + ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
  }

  // spoken number words -> digits: "fünfundvierzigtausend Euro" -> "45.000 Euro"
  const W_UNITS = { null: 0, ein: 1, eins: 1, eine: 1, einen: 1, zwei: 2, zwo: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9 };
  const W_TEENS = { zehn: 10, elf: 11, zwölf: 12, dreizehn: 13, vierzehn: 14, fünfzehn: 15, sechzehn: 16, siebzehn: 17, achtzehn: 18, neunzehn: 19 };
  const W_TENS = { zwanzig: 20, dreißig: 30, vierzig: 40, fünfzig: 50, sechzig: 60, siebzig: 70, achtzig: 80, neunzig: 90 };
  function parse100(s) {
    if (s === '') return null;
    if (s in W_UNITS) return W_UNITS[s];
    if (s in W_TEENS) return W_TEENS[s];
    if (s in W_TENS) return W_TENS[s];
    const k = s.indexOf('und');
    if (k > 0) {
      const u = W_UNITS[s.slice(0, k)], t = W_TENS[s.slice(k + 3)];
      if (u >= 1 && t) return u + t;
    }
    return null;
  }
  function parse1000(s) {
    if (s === '') return null;
    const k = s.indexOf('hundert');
    if (k < 0) return parse100(s);
    const left = s.slice(0, k), right = s.slice(k + 7);
    const h = left === '' ? 1 : W_UNITS[left];
    if (!(h >= 1)) return null;
    if (right === '') return h * 100;
    const r = parse100(right.replace(/^und/, ''));
    return r === null ? null : h * 100 + r;
  }
  function parseNumberWord(s) {
    const k = s.indexOf('tausend');
    if (k < 0) return parse1000(s);
    const left = s.slice(0, k), right = s.slice(k + 7);
    const t = left === '' ? 1 : parse1000(left);
    if (t === null) return null;
    if (right === '') return t * 1000;
    const r = parse1000(right.replace(/^und/, ''));
    return r === null ? null : t * 1000 + r;
  }
  const W_SCALE = { million: 1e6, millionen: 1e6, milliarde: 1e9, milliarden: 1e9 };
  const ORD_AFTER = /^(te|ten|ter|tes|tem|ste|sten|ster|stes|stem)$/;
  function wordsToDigits(text) {
    const toks = text.split(/(\s+)/);
    const out = [];
    let changed = false, i = 0;
    while (i < toks.length) {
      const m = /^([A-Za-zÄÖÜäöüß]+)([^A-Za-zÄÖÜäöüß]*)$/.exec(toks[i]);
      const w = m && m[1].toLowerCase();
      const v = w ? parseNumberWord(w) : null;
      if (v === null && !(w in W_SCALE && false)) { out.push(toks[i]); i++; continue; }
      // number word (maybe followed by Million(en) / Milliarde(n) and more)
      let total = 0, cur = v, tail = m[2], j = i, words = 1;
      while (!tail && j + 2 < toks.length) {
        const mm = /^([A-Za-zÄÖÜäöüß]+)([^A-Za-zÄÖÜäöüß]*)$/.exec(toks[j + 2]);
        if (!mm) break;
        const ww = mm[1].toLowerCase();
        if (ww in W_SCALE) { total += cur * W_SCALE[ww]; cur = 0; j += 2; tail = mm[2]; words++; continue; }
        const nv = parseNumberWord(ww);
        if (nv !== null && cur === 0 && total > 0) { cur = nv; j += 2; tail = mm[2]; words++; continue; }
        break;
      }
      const value = total + cur;
      if (words >= 2 || value >= 10) { out.push(formatDigits(value) + tail); changed = true; }
      else for (let k = i; k <= j; k++) out.push(toks[k]);
      i = j + 1;
    }
    return { text: out.join(''), changed };
  }

  // ------------------------------------------------------------------ is this text German or English?
  const DE_HINT = new Set(('der die das und ist nicht ich du sie wir ihr ein eine einen einem zu mit von auf für den dem des ja nein bitte ' +
    'danke wo was wie wer warum wann bin bist sind haben habe hast hat kann können möchte gibt es im am zum zur auch noch nur schon sehr ' +
    'gut hallo tschüss entschuldigung guten tag morgen abend nacht mein meine dein deine kein keine sprechen spreche verstehe heiße ' +
    'woher wohin hier dort heute gestern euro bahnhof wasser essen trinken mir mich dich ihnen uns oder aber weil dass wenn').split(' '));
  const EN_HINT = new Set(('the and is are am i you he she we they it a an to of in on for with this that what where when why how who ' +
    'yes no please thank thanks hello hi good morning do does can could would will my your me not much many have has there here ' +
    'speak understand name from go want need help train station water food eat drink today tomorrow').split(' '));
  function detectGerman(text) {
    if (/[äöüßÄÖÜ]/.test(text)) return true;
    let de = 0, en = 0;
    for (const w of String(text).toLowerCase().match(/[a-z]+/g) || []) {
      if (DE_HINT.has(w)) de++;
      if (EN_HINT.has(w)) en++;
    }
    if (de === en) return null;
    return de > en;
  }

  // speech recognition writes all lower case: put back German capital letters (nouns, Sie, sentence start)
  function truecase(text, nouns) {
    let first = true;
    let prev = '';
    return String(text).replace(/[A-Za-zÄÖÜäöüß]+/g, w => {
      const l = w.toLowerCase();
      let out = l;
      if (nouns && nouns.has(l)) out = l.charAt(0).toUpperCase() + l.slice(1);
      else if (l === 'sie' && /en$/.test(prev) && !first) out = 'Sie';
      if (first) out = out.charAt(0).toUpperCase() + out.slice(1);
      first = false;
      prev = l;
      return out;
    });
  }

  const api = { SpmTokenizer, MarianTranslator, prepareText, StressDict, PronDict, Pronouncer, numberToWords, numberToOrdinal,
    ordinalSuffix, formatDigits, wordsToDigits, parseNumberWord, detectGerman, truecase, MAX_NUMBER: MAX };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FT = api;
})(typeof self !== 'undefined' ? self : this);
