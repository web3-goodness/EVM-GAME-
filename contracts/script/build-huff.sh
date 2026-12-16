#!/usr/bin/env bash
# Compiles the Huff contracts to creation bytecode in huff-out/, which tests and the deploy script load.
# Requires huff-neo's `hnc` (https://github.com/cakevm/huff-neo/releases).
set -euo pipefail
cd "$(dirname "$0")/.."
HNC="${HNC:-hnc}"
mkdir -p huff-out
for f in src/huff/*.huff; do
  name="$(basename "$f" .huff)"
  "$HNC" -b "$f" | tr -d '\r\n' > "huff-out/$name.bin"
  echo "huff-out/$name.bin ($(($(wc -c < "huff-out/$name.bin") / 2)) bytes)"
done
