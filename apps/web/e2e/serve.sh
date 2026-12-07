#!/usr/bin/env bash
# Playwright webServer: fake engine + gateway serving the built web app.
set -euo pipefail
root=$(cd "$(dirname "$0")/../../.." && pwd)
dir="$root/apps/web/.e2e-data"
rm -rf "$dir"
mkdir -p "$dir/voices" "$dir/outputs" "$dir/presets" "$dir/web"
trap 'kill $pid 2>/dev/null || true' EXIT
echo fake > "$dir/model.gguf"
cp "$root"/presets/*.breeze "$dir/presets/" 2>/dev/null || true

cd "$root"
export PORT=4199 HOST=127.0.0.1
export ENGINE_PORT=4250 ENGINE_WS_PORT=4251
export ENGINE_BIN=node
export ENGINE_ARGS="[\"$root/fake-engine/server.js\"]"
export MODEL_PATH="$dir/model.gguf" DATA_DIR="$dir"
export VOICES_DIR="$dir/voices" OUTPUTS_DIR="$dir/outputs" PRESETS_DIR="$dir/presets"
export WEB_DIR="$root/apps/web/dist"
export BREEZE_API_KEYS=e2e-key-1234567890 BREEZE_INTERNAL_TOKEN=e2e-internal-123456
export GPU_MODE=resident LOG_LEVEL=warn
export FAKE_SPEECH_DELAY_MS=40
node apps/gateway/dist/server.js &
pid=$!
wait "$pid"
