#!/usr/bin/env node
/*
 * Builds the Learn data for the app.
 *   node build_learn.js words OUT.txt                         every German word used in the lessons (for make_dict.py)
 *   node build_learn.js build PRON.tsv SPM_SOURCE.tsv OUT_DIR  writes learn.json, pron.tsv, nouns.txt
 */
'use strict';
const fs = require('fs');
const path = require('path');
const FT = require('../web/js/core.js');
const C = require('./content_de.js');

const NAMES = { A: 'A', B: 'Be', C: 'Ce', D: 'De', E: 'E', F: 'Ef', G: 'Ge', H: 'Ha', I: 'I', J: 'Jot', K: 'Ka', L: 'El', M: 'Em', N: 'En', O: 'O',
  P: 'Pe', Q: 'Ku', R: 'Er', S: 'Es', T: 'Te', U: 'U', V: 'Vau', W: 'We', X: 'Ix', Y: 'Ypsilon', Z: 'Zett', 'Ä': 'Ä', 'Ö': 'Ö', 'Ü': 'Ü', 'ß': 'Eszett' };

function allGerman() {
  const t = [];
  for (const a of C.ALPHABET) t.push(a[5]);
  for (const l of C.LESSONS) { for (const w of l.words) t.push(w[0]); for (const s of l.sentences) t.push(s[0]); }
  for (const p of C.PHRASES) t.push(p[1]);
  for (const v of C.VERSES) t.push(v[1]);
  for (const m of C.MILITARY.concat(C.DRONES)) t.push(m[0]);
  for (const c of C.COLORS) t.push(c[0]);
  for (const c of C.COLOR_EXAMPLES.concat(C.ORDINAL_EXAMPLES, C.DATES)) t.push(c[0]);
  for (const m of C.MONTHS) t.push(m[0], m[1]);
  for (const g of C.GRAMMAR) for (const e of g.examples) t.push(e[0]);
  for (let n = 0; n <= 1000; n++) { t.push(FT.numberToWords(n)); if (n) t.push(FT.numberToOrdinal(n), FT.numberToOrdinal(n, 'dat')); }
  t.push('Millionen Milliarden Milliarde Million tausend hundert Euro Cent zwo');
  return t;
}

// words that the translator's vocabulary sees capitalized but that are usually not nouns
const NOT_NOUNS = new Set(('sie ihnen ihr ihrem ihren ihrer ja nein danke hallo okay ok hey oh na ach ne hi he ah tja wow ha naja mist super ' +
  'komm lass mach hör sag geh warte sieh gib nimm schau bleib ruf hol vergiss setz denk zeig zieh fahr hilf erzähl lauf stell leg steh ' +
  'verschwinde frag hau nehmt lasst bring pass tu wach halt achtung versuch versuche suche entschuldige ' +
  'wer wen wem warum wieso woher wohin dies weg recht außerdem falls neu klein jung links rechts morgen essen fragen folgen tanzen lügen ' +
  'überleben vertrauen leben bitte tschüss gerne heute gestern hier dort jetzt also aber und oder dann so da wenn weil nur noch schon ' +
  'sehr gut viel mehr alle alles nichts etwas immer nie wieder zusammen willkommen gott the you new miss sir mr').split(' '));

function nounsFrom(spmFile) {
  const cap = new Map(), low = new Map();
  for (const line of fs.readFileSync(spmFile, 'utf8').split('\n')) {
    const [p, s] = line.split('\t');
    if (!p || !p.startsWith('▁') || p.length < 3) continue;
    const w = p.slice(1);
    if (!/^[A-Za-zÄÖÜäöüß]+$/.test(w)) continue;
    if (w[0] !== w[0].toLowerCase() && w !== w.toUpperCase()) cap.set(w.toLowerCase(), Number(s));
    else if (w === w.toLowerCase()) low.set(w, Number(s));
  }
  const out = [];
  for (const [w, s] of cap) if (!NOT_NOUNS.has(w) && (!low.has(w) || s > low.get(w))) out.push(w);
  return out.sort();
}

function build(pronFile, spmFile, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const dictText = fs.readFileSync(pronFile, 'utf8').replace(/\n*$/, '\n') +
    Object.entries(C.PRON_FIX || {}).map(([w, r]) => w + '\t' + r).join('\n') + '\n';
  const P = new FT.Pronouncer(dictText);
  const pr = t => P.pronounce(t);
  const alphabet = C.ALPHABET.map(([up, low, nameSay, hint, sound, ex, meaning]) => ({
    upper: up, lower: low, name: NAMES[up], name_ru: NAMES[up], name_say: nameSay, name_hint: hint,
    say: NAMES[up] + '. ' + ex + '.', sound, example: ex, example_pron: pr(ex), example_meaning: meaning }));
  const lessons = C.LESSONS.map(l => ({
    title: l.title, letters: l.letters ? l.letters.split(' ') : [], intro: l.intro, points: l.points || [],
    syllables: (l.syllables || []).map(([s, p]) => ({ s, pron: p })),
    words: l.words.map(([w, m]) => ({ word: w, pron: pr(w), meaning: m })),
    sentences: l.sentences.map(([de, en]) => ({ ru: de, en, pron: pr(de) })) }));
  const num = n => { const w = FT.numberToWords(n); return { n, digits: FT.formatDigits(n), ru: w, pron: pr(w) }; };
  const ordn = n => { const w = FT.numberToOrdinal(n), d = FT.numberToOrdinal(n, 'dat');
    return { n, digits: n + '.', ru: 'der ' + w, pron: pr('der ' + w), ru_f: d, pron_f: pr('am ' + d), ru_n: d, pron_n: pr(d) }; };
  const pairs = items => items.map(([de, en]) => ({ ru: de, en, pron: pr(de) }));
  const data = {
    source: 'Pronunciation: eSpeak NG (GPL) with the FrequencyWords German list (CC BY-SA 4.0). Translation: Opus-MT (CC BY 4.0). ' +
      'Bible verses: Luther Bible 1912 and King James Version (both public domain).',
    tips: C.TIPS, alphabet, lessons,
    phrases: C.PHRASES.map(([c, de, en]) => ({ category: c, ru: de, en, pron: pr(de) })),
    verses: C.VERSES.map(([ref, de, en]) => ({ ref, ru: de, en, pron: pr(de) })),
    military: C.MILITARY.map(([de, en]) => ({ category: 'Commands', ru: de, en, pron: pr(de) }))
      .concat(C.DRONES.map(([de, en]) => ({ category: 'Drones', ru: de, en, pron: pr(de) }))),
    numbers: { groups: C.NUMBER_GROUPS.map(([t, note, ns]) => ({ title: t, note, items: ns.map(num) })), tips: C.NUMBER_TIPS,
      ordinals: { groups: C.ORDINAL_GROUPS.map(([t, note, ns]) => ({ title: t, note, items: ns.map(ordn) })),
        examples: pairs(C.ORDINAL_EXAMPLES), dates: pairs(C.DATES),
        months: C.MONTHS.map(([m, of, en]) => ({ ru: m, of, en, pron: pr(m), pron_of: pr(of) })), tips: C.ORDINAL_TIPS } },
    colors: { items: C.COLORS.map(([de, en, hex]) => ({ ru: de, en, hex, pron: pr(de) })), tips: C.COLOR_TIPS, examples: pairs(C.COLOR_EXAMPLES) },
    grammar: C.GRAMMAR.map(g => ({ level: g.level, title: g.title, intro: g.intro, points: g.points,
      examples: g.examples.map(([de, en, note]) => ({ ru: de, en, note, pron: pr(de) })),
      quiz: g.quiz.map(([prompt, shown, answer, wrong]) => ({ prompt, shown, answer, wrong })) })),
  };
  for (const g of data.grammar) for (const q of g.quiz) if (q.wrong.length < 3 || q.wrong.includes(q.answer)) throw new Error('bad quiz ' + q.prompt);
  fs.writeFileSync(path.join(outDir, 'learn.json'), JSON.stringify(data));
  fs.writeFileSync(path.join(outDir, 'pron.tsv'), dictText);
  const nouns = nounsFrom(spmFile);
  fs.writeFileSync(path.join(outDir, 'nouns.txt'), nouns.join('\n') + '\n');
  console.log('learn.json written: %d lessons, %d grammar, %d phrases, %d verses; %d nouns', lessons.length, data.grammar.length,
    data.phrases.length, data.verses.length, nouns.length);
}

const [cmd, a, b, c] = process.argv.slice(2);
if (cmd === 'words') {
  const set = new Set();
  for (const t of allGerman()) for (const w of t.toLowerCase().match(/[a-zäöüß]+/g) || []) set.add(w);
  fs.writeFileSync(a, [...set].sort().join('\n') + '\n');
  console.log(set.size + ' words');
} else if (cmd === 'build') build(a, b, c);
else { console.error('usage: build_learn.js words OUT | build PRON.tsv SPM.tsv OUT_DIR'); process.exit(2); }
