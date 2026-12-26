#!/bin/bash
# Starts a private copy of Gnosis. It reads real Gnosis, but nothing sent here ever leaves this container.
set -euo pipefail

if [ "$CHAIN_ID" = 100 ]; then
  echo "CHAIN_ID must not be 100. A wallet could not tell this copy from real Gnosis." >&2
  exit 1
fi

# The block is chosen once and kept, so the copy continues from the same place after a restart.
if [ ! -s /state/fork-block ]; then
  cast block-number --rpc-url "$GNOSIS_RPC_URL" > /state/fork-block.new
  mv /state/fork-block.new /state/fork-block
fi
block=$(cat /state/fork-block)
echo "Local copy of Gnosis, taken at block $block. Its own chain ID is $CHAIN_ID."

# After a stop, Anvil carries on from the time of its last block. The rest of the platform uses the real time, so review
# periods would look finished too early. This moves the copy's clock forward again. It never moves it back.
keep_time() {
  local last now
  while sleep 2; do
    last=$(cast block latest --field timestamp 2> /dev/null) || continue
    now=$(date +%s)
    if [ $((now - last)) -gt 15 ]; then
      cast rpc evm_setTime "$now" > /dev/null 2>&1 && cast rpc evm_mine > /dev/null 2>&1 || true
    fi
  done
}
keep_time &

# --mixed-mining adds a block for each transaction at once, and one every 5 seconds to keep the clock right.
# --auto-impersonate lets the helper commands act as any address. That works only on this copy.
exec anvil --quiet --host 0.0.0.0 --port 8545 \
  --fork-url "$GNOSIS_RPC_URL" --fork-block-number "$block" --chain-id "$CHAIN_ID" \
  --hardfork prague --block-time 5 --mixed-mining --prune-history 256 \
  --state /state/chain.json --state-interval 30 \
  --accounts 1 --mnemonic-random --auto-impersonate
