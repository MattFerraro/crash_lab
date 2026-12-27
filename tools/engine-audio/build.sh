#!/bin/sh
# Clone, patch and build the headless Engine Simulator renderer, then regenerate every loop.
# usage: tools/engine-audio/build.sh <empty work dir outside this repo>
# Needs cmake, clang++, flex, bison >= 3.2, boost, ffmpeg and python3.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$1"
work=$(cd "$1" && pwd)
sub=dependencies/submodules

git clone https://github.com/ange-yaghi/engine-sim "$work/engine-sim"
cd "$work/engine-sim"
git checkout -q 85f7c3b959a908ed5232ede4f1a4ac7eafe6b630
git submodule update --init $sub/simple-2d-constraint-solver $sub/csv-io $sub/piranha
git apply "$here/engine-sim.patch"
git -C $sub/piranha apply -p4 "$here/piranha.patch"

bison=$(ls /opt/homebrew/opt/bison*/bin/bison 2>/dev/null | head -1 || true)
cmake -S "$here" -B "$work/build" -DES="$work/engine-sim" -DBISON_EXECUTABLE="${bison:-$(command -v bison)}"
cmake --build "$work/build" -j

python3 -m venv "$work/venv"
"$work/venv/bin/pip" install -q numpy scipy
"$work/venv/bin/python" "$here/make_loops.py" "$work/engine-sim" "$work/build/render" "$work/raw" \
    "${OUT:-$here/../../public/audio/engines}"
