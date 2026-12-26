#!/bin/bash
# Puts the current SprintEscrow code at the address it already has on the local copy, and keeps every sprint, balance and
# setting. Real Gnosis has no such shortcut. There, a change needs a new contract at a new address.
# Use it only if the contract's stored fields and events did not change. Otherwise start again with
# "docker compose down -v".
set -euo pipefail
export ETH_RPC_URL=${RPC_URL:?} FOUNDRY_DISABLE_NIGHTLY_WARNING=1

id=$(cast chain-id)
if [ "$id" != "$CHAIN_ID" ] || [ "$CHAIN_ID" = 100 ]; then
  echo "Refusing to change anything. $RPC_URL has chain ID $id, but the local copy should have $CHAIN_ID." >&2
  exit 1
fi

read_escrow() { cast call "$ESCROW_ADDRESS" "$1"; }
settings() { for what in 'owner()(address)' 'feeRecipient()(address)' 'klerosArbitrator()(address)' 'mockArbitrator()(address)' 'arbitratorExtraData()(bytes)'; do read_escrow "$what"; done; }

before=$(settings)
court=$(cast abi-decode 'x()(uint256,uint256)' "$(read_escrow 'arbitratorExtraData()(bytes)')")
# Runs the constructor with the settings the contract has now, without saving anything, to get the finished code.
code=$(cast call --create "$(forge inspect SprintEscrow bytecode)" \
  'constructor(address,address,address,address,address,uint256,uint256,string)' \
  "$(read_escrow 'owner()(address)')" "$USDC_ADDRESS" "$(read_escrow 'feeRecipient()(address)')" \
  "$(read_escrow 'klerosArbitrator()(address)')" "$(read_escrow 'mockArbitrator()(address)')" \
  "$(sed -n 1p <<< "$court")" "$(sed -n 2p <<< "$court")" "$META_EVIDENCE_URI")
[ "${#code}" -gt 1000 ] || { echo "Could not build the new code" >&2; exit 1; }

cast rpc anvil_setCode "$ESCROW_ADDRESS" "$code" > /dev/null
[ "$(settings)" = "$before" ] || { echo "The settings changed. Start again with 'docker compose down -v'." >&2; exit 1; }
echo "SprintEscrow at $ESCROW_ADDRESS now runs the current code. Its settings are unchanged."
