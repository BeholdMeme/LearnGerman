#!/usr/bin/env bash
# Assembles the web app (iPhone / any browser) into a static site folder.
#   tools/build_web.sh MODELS_DIR SHERPA_WASM_DIR NODE_MODULES OUT_DIR
# MODELS_DIR       from fetch_models.sh + build_learn (asr/, mt/, tts/, learn/)
# SHERPA_WASM_DIR  sherpa-onnx-wasm-web.{js,wasm} + sherpa-onnx-{asr,tts}.js (tts already with freeTtsConfig)
# NODE_MODULES     node_modules with onnxruntime-web 1.20.1, tesseract.js 7, @tesseract.js-data/deu
set -euo pipefail
trap 'echo "::error::build_web.sh line $LINENO failed: $BASH_COMMAND"' ERR
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODELS="$1"; SHERPA="$2"; NM="$3"; OUT="$4"
PY="${PYTHON:-python3}"

rm -rf "$OUT"
mkdir -p "$OUT/vendor" "$OUT/models"
cp -r "$ROOT/web/." "$OUT/"
rm -rf "$OUT/test"

# --- engines
cp "$SHERPA/sherpa-onnx-wasm-web.js" "$SHERPA/sherpa-onnx-wasm-web.wasm" "$SHERPA/sherpa-onnx-asr.js" "$OUT/vendor/"
if grep -q 'freeTtsConfig' "$SHERPA/sherpa-onnx-tts.js"; then cp "$SHERPA/sherpa-onnx-tts.js" "$OUT/vendor/"
else sed -e 's/\bfreeConfig(/freeTtsConfig(/g' "$SHERPA/sherpa-onnx-tts.js" > "$OUT/vendor/sherpa-onnx-tts.js"; fi
ORT="$NM/onnxruntime-web/dist"
cp "$ORT/ort.wasm.min.js" "$ORT/ort-wasm-simd-threaded.wasm" "$ORT/ort-wasm-simd-threaded.mjs" "$OUT/vendor/"

# --- camera reader (Tesseract.js, offline)
TJS="$NM/tesseract.js"
TCORE="$TJS/node_modules/tesseract.js-core"; [ -d "$TCORE" ] || TCORE="$NM/tesseract.js-core"
cp "$TJS/dist/tesseract.min.js" "$OUT/vendor/tesseract.min.js"
cp "$TJS/dist/worker.min.js" "$OUT/vendor/tesseract-worker.min.js"
mkdir -p "$OUT/models/ocr"
cp "$TCORE/tesseract-core-simd-lstm.wasm.js" "$TCORE/tesseract-core-lstm.wasm.js" "$OUT/models/ocr/"
DEU="$(find "$NM/@tesseract.js-data/deu" -path '*best_int*' -name 'deu.traineddata.gz' | head -1)"
[ -n "$DEU" ] || DEU="$(find "$NM/@tesseract.js-data/deu" -name 'deu.traineddata.gz' | head -1)"
cp "$DEU" "$OUT/models/ocr/"

# --- models
M="$OUT/models"
mkdir -p "$M/asr" "$M/mt" "$M/tts"
cp -r "$MODELS/asr/de-zipformer" "$MODELS/asr/en-zipformer" "$M/asr/"
cp -r "$MODELS/mt/de-en" "$MODELS/mt/en-de" "$M/mt/"
cp -r "$MODELS/tts/de" "$M/tts/de"
cp -r "$MODELS/learn" "$M/learn"
mkdir -p "$OUT/test"
cp "$ROOT/ci/test.wav" "$OUT/test/test.wav"

"$PY" "$ROOT/tools/make_web_manifest.py" "$M"

# the service worker refreshes the app shell when this changes
VER="$(date -u +%Y%m%d%H%M)-$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo dev)"
sed -i "s/__BUILD_VERSION__/$VER/" "$OUT/sw.js" "$OUT/js/app.js"
touch "$OUT/.nojekyll"
echo "web app built: $(du -sh "$OUT" | cut -f1) ($VER)"
