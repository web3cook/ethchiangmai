#!/bin/bash
# Deploys our contracts to the local copy of Gnosis with the normal deploy script. Safe to run again.
set -euo pipefail
export ETH_RPC_URL=${RPC_URL:?} FOUNDRY_DISABLE_NIGHTLY_WARNING=1

id=$(cast chain-id)
if [ "$id" != "$CHAIN_ID" ] || [ "$CHAIN_ID" = 100 ]; then
  echo "Refusing to deploy. $RPC_URL has chain ID $id, but the local copy should have $CHAIN_ID." >&2
  exit 1
fi

# The backend needs a wallet of its own. This one is made here, stays in a Docker volume that only the backend shares,
# and holds pretend xDAI.
if [ ! -s /keeper/keeper.key ]; then
  cast wallet new --json | grep -o '0x[0-9a-f]\{64\}' > /keeper/keeper.key
fi
keeper=$(cast wallet address --private-key "$(cat /keeper/keeper.key)")
cast rpc anvil_setBalance "$keeper" 0x56bc75e2d63100000 > /dev/null # 100 xDAI

if [ "$(cast code "$ESCROW_ADDRESS")" = 0x ]; then
  # The deploy script accepts only chain 100, so the copy uses that ID for these few seconds. The backend starts
  # afterwards. The deployer address has no known private key, so nothing is signed that real Gnosis would accept.
  trap 'cast rpc anvil_setChainId "$CHAIN_ID" > /dev/null' EXIT
  cast rpc anvil_setBalance "$DEPLOYER" 0x56bc75e2d63100000 > /dev/null
  cast rpc anvil_setChainId 100 > /dev/null
  forge script script/Deploy.s.sol --rpc-url "$RPC_URL" --sender "$DEPLOYER" --unlocked --broadcast --slow
  cast rpc anvil_setChainId "$CHAIN_ID" > /dev/null
  trap - EXIT
  sed 's/"chainId": 100\b/"chainId": '"$CHAIN_ID"'/' deployments/100.json > "/deployments/$CHAIN_ID.json"
fi

# The frontend is built with these addresses, so they have to be exactly the expected ones.
for address in "$ESCROW_ADDRESS" "$USDC_ADDRESS" "$MOCK_ADDRESS"; do
  if [ "$(cast code "$address")" = 0x ]; then
    echo "Nothing was deployed at $address. Remove this copy with 'docker compose down -v' and start again." >&2
    exit 1
  fi
done
echo "Contracts are ready on the local copy of Gnosis:"
cat "/deployments/$CHAIN_ID.json"
