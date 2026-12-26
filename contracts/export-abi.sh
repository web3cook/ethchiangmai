#!/bin/sh
# Rebuilds the contracts and writes the published ABI files. Run it after any contract change.
set -eu
cd "$(dirname "$0")"
forge build src --silent
for name in SprintEscrow TestUSDC MockArbitrator; do
  forge inspect "$name" abi --json > "abi/$name.json"
  echo "abi/$name.json"
done
