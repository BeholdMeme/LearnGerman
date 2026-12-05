// Checks the German logic in web/js/core.js (numbers, pronunciation, language detection) and runs
// the real translation models through onnxruntime-web, the same engine the browser uses.
// usage: node node_test.js <models_dir>
'use strict';
const fs = require('fs');
const path = require('path');
const FT = require('../js/core.js');

const models = process.argv[2];
let failures = 0;
function check(name, got, want) {
  const ok = want instanceof RegExp ? want.test(got) : got === want;
  if (!ok) { failures++; console.log(`MISMATCH ${name}\n  want: ${want}\n  got:  ${got}`); }
}

async function main() {
  // numbers
  const N = { 0: 'null', 1: 'eins', 16: 'sechzehn', 17: 'siebzehn', 21: 'einundzwanzig', 30: 'dreißig', 99: 'neunundneunzig', 101: 'hunderteins',
    345: 'dreihundertfünfundvierzig', 2025: 'zweitausendfünfundzwanzig', 45000: 'fünfundvierzigtausend', 1000000: 'eine Million',
    2500000: 'zwei Millionen fünfhunderttausend', 1000000000: 'eine Milliarde' };
  for (const [n, w] of Object.entries(N)) check('number ' + n, FT.numberToWords(Number(n)), w);
  const O = { 1: 'erste', 3: 'dritte', 7: 'siebte', 8: 'achte', 11: 'elfte', 19: 'neunzehnte', 20: 'zwanzigste', 21: 'einundzwanzigste', 100: 'hundertste', 2000: 'zweitausendste' };
  for (const [n, w] of Object.entries(O)) { check('ordinal ' + n, FT.numberToOrdinal(Number(n)), w); check('ordinal dat ' + n, FT.numberToOrdinal(Number(n), 'dat'), w + 'n'); }
  check('digits', FT.formatDigits(45000), '45.000');
  check('digits small', FT.formatDigits(2025), '2025');
  let bad = 0;
  for (let n = 1; n < 1000000; n += (n < 5000 ? 1 : 97)) if (FT.parseNumberWord(FT.numberToWords(n)) !== n) bad++;
  check('number words read back', bad, 0);
  check('words to digits', FT.wordsToDigits('das kostet fünfundvierzigtausend Euro').text, 'das kostet 45.000 Euro');
  check('words to digits 2', FT.wordsToDigits('zwei Millionen fünfhunderttausend').text, '2.500.000');
  check('small number stays a word', FT.wordsToDigits('ich habe drei Kinder').text, 'ich habe drei Kinder');
  // language detection
  for (const [t, want] of [['Where is the station?', false], ['Wo ist der Bahnhof?', true], ['Danke schön', true], ['I need help', false], ['Ich brauche Hilfe', true]])
    check('detect ' + t, FT.detectGerman(t), want);

  // pronunciation with the real dictionary
  const learnDir = path.join(models, 'learn');
  const P = new FT.Pronouncer(fs.readFileSync(path.join(learnDir, 'pron.tsv'), 'utf8'));
  const PR = { 'Guten Tag!': 'GOO-tuhn tahk!', 'Entschuldigung': 'ehnt-SHUL-di-gung', 'Wo ist der Bahnhof?': 'voh ist dehr BAHN-hohf?',
    'schön': 'shurn', 'Zug': 'tsook', 'Hotel': 'hoh-TEHL', 'Wasser': 'VAH-suh' };
  for (const [t, w] of Object.entries(PR)) check('pron ' + t, P.pronounce(t), w);
  check('compound', P.pronounce('Straßenbahnhaltestelle'), /^SHTRAH-suhn-bahn/);
  const nouns = new Set(fs.readFileSync(path.join(learnDir, 'nouns.txt'), 'utf8').split('\n'));
  check('truecase', FT.truecase('wo ist der bahnhof', nouns), 'Wo ist der Bahnhof');
  check('truecase 2', FT.truecase('sprechen sie englisch', nouns), 'Sprechen Sie Englisch');
  const learn = JSON.parse(fs.readFileSync(path.join(learnDir, 'learn.json'), 'utf8'));
  check('alphabet', learn.alphabet.length, 30);
  console.log('pronunciation e.g. ' + learn.phrases[15].ru + ' = ' + learn.phrases[15].pron);

  // translator
  const ort = require('onnxruntime-web');
  ort.env.wasm.numThreads = 1;
  for (const [pair, text, want] of [['de-en', 'Wo ist der Bahnhof?', /station/i], ['en-de', 'I need a doctor.', /Arzt/],
    ['de-en', 'Das kostet 45.000 Euro.', /45,000/]]) {
    const rd = f => fs.readFileSync(path.join(models, 'mt', pair, f));
    const tr = await FT.MarianTranslator.create(ort, { props: rd('model.properties').toString('utf8'), spm: rd('spm_source.tsv').toString('utf8'),
      vocab: rd('vocab.txt').toString('utf8'), encoder: rd('encoder.onnx'), decoder: rd('decoder.onnx') });
    const out = await tr.translate(text);
    console.log(`  ${pair}: ${text} -> ${out}`);
    check('translate ' + text, out, want);
  }
  if (failures) { console.log(`${failures} mismatches`); process.exit(1); }
  console.log('ALL JS CHECKS PASSED');
}
main().catch(e => { console.error(e); process.exit(1); });
