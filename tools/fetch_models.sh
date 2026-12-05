#!/usr/bin/env bash
# Downloads the offline models into MODELS_DIR (default: models/):
#   asr/de-zipformer   German streaming speech recognition (icefall Zipformer, Common Voice, Apache-2.0)
#   asr/en-zipformer   English streaming speech recognition (sherpa-onnx 20M Zipformer)
#   mt/de-en, mt/en-de Opus-MT translation, int8 ONNX (Xenova exports of Helsinki-NLP models, CC-BY 4.0)
#   tts/de             German voice (Piper "thorsten" medium, int8, via sherpa-onnx)
#   ocr                German text reader for the camera (Tesseract)  - added by build_web.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$ROOT/models}"
CACHE="${MODEL_CACHE:-$ROOT/.model-cache}"
PY="${PYTHON:-python3}"
mkdir -p "$CACHE" "$OUT"

dl() {  # url dest
  if [ -s "$2" ]; then return 0; fi
  echo "downloading $1"
  curl -fL --retry 5 --retry-delay 5 -o "$2.part" "$1"
  mv "$2.part" "$2"
}

# --- German speech recognition
DE="https://huggingface.co/daniel-dona/icefall-asr-commonvoice-zipformer-streaming-de/resolve/main"
SUF="epoch-30-avg-5-chunk-16,32,64,-1-left-64,128,256,-1.int8.onnx"
mkdir -p "$CACHE/de-zipformer" "$OUT/asr/de-zipformer"
for p in encoder decoder joiner; do
  dl "$DE/exp/epoch-30/$p-$SUF" "$CACHE/de-zipformer/$p.int8.onnx"
  cp "$CACHE/de-zipformer/$p.int8.onnx" "$OUT/asr/de-zipformer/"
done
dl "$DE/lang_bpe_500/tokens.txt" "$CACHE/de-zipformer/tokens.txt"
cp "$CACHE/de-zipformer/tokens.txt" "$OUT/asr/de-zipformer/"

# --- English speech recognition
EN=sherpa-onnx-streaming-zipformer-en-20M-2023-02-17
dl "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/$EN.tar.bz2" "$CACHE/$EN.tar.bz2"
rm -rf "$CACHE/en-x"; mkdir -p "$CACHE/en-x" "$OUT/asr/en-zipformer"
tar xjf "$CACHE/$EN.tar.bz2" -C "$CACHE/en-x"
pick() { local f; f="$(find "$CACHE/en-x" -name "$1*.int8.onnx" | head -1)"; [ -n "$f" ] || f="$(find "$CACHE/en-x" -name "$1*.onnx" | head -1)"; echo "$f"; }
cp "$(pick encoder)" "$OUT/asr/en-zipformer/encoder.int8.onnx"
cp "$(pick decoder)" "$OUT/asr/en-zipformer/decoder.int8.onnx"
cp "$(pick joiner)" "$OUT/asr/en-zipformer/joiner.int8.onnx"
cp "$(find "$CACHE/en-x" -name tokens.txt | head -1)" "$OUT/asr/en-zipformer/tokens.txt"
rm -rf "$CACHE/en-x"

# --- translation
for pair in de-en en-de; do
  d="$CACHE/opus-mt-$pair"
  mkdir -p "$d"
  base="https://huggingface.co/Xenova/opus-mt-$pair/resolve/main"
  for f in config.json vocab.json source.spm target.spm; do dl "$base/$f" "$d/$f"; done
  for f in encoder_model_quantized.onnx decoder_model_merged_quantized.onnx; do dl "$base/onnx/$f" "$d/$f"; done
  rm -rf "$OUT/mt/$pair"
  "$PY" "$ROOT/tools/prepare_mt.py" "$d" "$OUT/mt/$pair"
done

# --- German voice
V=vits-piper-de_DE-thorsten-medium-int8
dl "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/$V.tar.bz2" "$CACHE/$V.tar.bz2"
rm -rf "$CACHE/tts-x" "$OUT/tts"; mkdir -p "$CACHE/tts-x" "$OUT/tts/de"
tar xjf "$CACHE/$V.tar.bz2" -C "$CACHE/tts-x"
src="$(find "$CACHE/tts-x" -maxdepth 1 -mindepth 1 -type d | head -1)"
cp "$(find "$src" -maxdepth 1 -name '*.onnx' | head -1)" "$OUT/tts/de/model.onnx"
cp "$src/tokens.txt" "$OUT/tts/de/tokens.txt"
cp -r "$src/espeak-ng-data" "$OUT/tts/de/espeak-ng-data"
# keep only the German (and English, for loan words) pronunciation dictionaries
find "$OUT/tts/de/espeak-ng-data" -maxdepth 1 -name "*_dict" ! -name "de_dict" ! -name "en_dict" -delete
rm -rf "$CACHE/tts-x"
echo "models ready in $OUT:"; du -sh "$OUT"/*
