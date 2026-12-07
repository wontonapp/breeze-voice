#!/usr/bin/env bash
# 本地编引擎：打 patches/ 里的补丁，各编一份 Vulkan 和 CPU。
# 上游子模块保持不动，补丁在副本 build/src 里打；重复跑会重新拉一份。
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d upstream/Breeze-TTS-2.cpp/.git ] || { echo "先 git submodule update --init --recursive"; exit 1; }
src=build/src
rm -rf "$src"
mkdir -p "$src"
git -C upstream/Breeze-TTS-2.cpp archive HEAD | tar -x -C "$src"
cp -r upstream/Breeze-TTS-2.cpp/third_party/ggml "$src/third_party/ggml"
cp -r upstream/Breeze-TTS-2.cpp/third_party/shine "$src/third_party/shine"
for p in "$PWD"/patches/*.patch; do [ -e "$p" ] && (cd "$src" && git apply -p1 "$p"); done
jobs=${JOBS:-8}
for backend in vulkan cpu; do
  echo "== $backend"
  flags="-DBREEZE_VULKAN=ON"
  [ "$backend" = cpu ] && flags="-DBREEZE_VULKAN=OFF"
  cmake -S "$src" -B "build/$backend" -G Ninja -DCMAKE_BUILD_TYPE=Release \
    -DBREEZE_BUILD_CLI=OFF -DBREEZE_BUILD_SHARED=OFF $flags
  cmake --build "build/$backend" -j "$jobs"
  ldd "build/$backend/breeze-server" > "build/$backend/ldd.txt"
  echo "build/$backend/breeze-server"
done
