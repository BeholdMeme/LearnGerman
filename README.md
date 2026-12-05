# Learn German

An offline German ⇄ English translator and a learn-German course, for iPhone and Android.
Everything runs on the phone - after the one-time download it works with no internet at all.

**iPhone:** open **https://beholdmeme.github.io/LearnGerman/** in Safari → Share → **Add to Home Screen**,
then open it from the home screen and tap *Download for offline use* (about 330 MB, once).

**Android:** download **LearnGerman.apk** from the [latest release](../../releases/latest) on the phone and open it
(allow "install unknown apps"). Every model is already inside the APK - nothing else to download.

## What's inside

- **Live translator** - tap Listen and speak German or English; each line is translated as you talk.
  Type in either language too (the app works out which one). Spoken numbers become digits (fünfundvierzigtausend → 45.000).
- **Pronunciation everywhere** - every German line has an easy English-letter guide in gold, with the stressed syllable in CAPITALS
  (Entschuldigung = ehnt-SHUL-di-gung), and a 🔊 button to hear it read aloud.
- **Camera reader** - take a photo of a sign, menu or document and get the English. Photos are never saved.
- **Euro ⇄ Dollar converter** with the amount said in German.
- **Chats and Saved** - conversations are kept on the phone; star any line to save it.

## Learn German

Finish the Learn section and **you can read basic German** - signs, menus, short texts - out loud, with the right pronunciation:

- **Alphabet** - all 30 letters (A-Z plus Ä Ö Ü ß), the name of each letter, its sound and an example word, all with audio.
- **10 reading lessons** - letters that work like English, the false friends (W V J Z), the dotted letters,
  letter teams (sch, ch, ei/ie, eu, au, sp/st), how words really sound, real signs (EINGANG, AUSGANG, DRÜCKEN, ZIEHEN…)
  and a first story. Each has words, sentences, flashcards and a quiz.
- **Grammar, Rookie → Amateur → Pro** - der/die/das, sein/haben, questions and nicht/kein, verb endings, directions,
  word order, du vs Sie, wo/wohin/woher, cases (den, dem, im/ins), plurals, modal verbs, separable verbs, the past tense,
  weil/dass/wenn and polite requests - each with examples and a quiz.
- **Numbers** - say any number up to 999 billion, ordinals (der fünfte, am fünften Mai), dates and months, with quizzes.
- **Colors, common phrases, Bible verses (Luther 1912 + KJV) and military phrases.**

## How it's built

Speech recognition: sherpa-onnx streaming Zipformer models (German: icefall Common Voice model, Apache-2.0; English: sherpa-onnx 20M).
Translation: Opus-MT de-en / en-de (CC BY 4.0) in onnxruntime-web. Voice: Piper "thorsten" (German). Camera text: Tesseract.
Pronunciation: eSpeak NG + the FrequencyWords German list (CC BY-SA 4.0).
GitHub Actions builds everything, tests it in Chromium, WebKit (the iPhone engine) and an Android emulator, publishes the iPhone
site to GitHub Pages and the APK to Releases.
