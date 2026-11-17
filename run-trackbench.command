#!/bin/zsh
# Builds and launches TrackBench from this repo. Double-click in Finder.
cd "$(dirname "$0")" || exit 1
[ -f "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"
echo "Building TrackBench (first build takes a few minutes)…"
cargo run --release 2>&1 | tee target/run-trackbench.log
