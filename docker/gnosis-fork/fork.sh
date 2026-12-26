#!/bin/bash
# Helper commands for the local copy of Gnosis. Run them with: docker compose exec gnosis-fork fork <command>
set -euo pipefail

export ETH_RPC_URL=${ETH_RPC_URL:-http://127.0.0.1:8545} ETH_POLL_INTERVAL=1
KLEROS=0x9C1dA9A04925bDfDedf0f6421bC7EEa8305F9002
NOBODY=0x0000000000000000000000000000000000000000
SALT=7

usage() {
  cat <<TEXT
Commands for the local copy of Gnosis. Nothing here touches the real network.

  fork status                       Show the copy, its contracts and the mock juror
  fork fund <address> [xdai]        Give a wallet pretend xDAI (default 100) and 10,000 test USDC
  fork mock-ruler <address>         Let this wallet give mock rulings in the app
  fork case <case number>           Show a Kleros case
  fork ruling <case number> <0-2>   SIMULATED Kleros ruling. 1: the user's split, 2: the agent's split, 0: no vote
TEXT
}
fail() { echo "$*" >&2; exit 1; }
number() { [[ "$1" =~ ^[0-9]+$ ]] || fail "'$1' is not a number."; }
address() { [[ "$1" =~ ^0x[0-9a-fA-F]{40}$ ]] || fail "'$1' is not a wallet address."; }

# These commands change balances and act as other people, so refuse anything that is not our own copy.
[ "$(cast chain-id)" = "$CHAIN_ID" ] && [ "$CHAIN_ID" != 100 ] || fail "This is not the local copy of Gnosis."

read_kleros() { cast call "$KLEROS" "$@" | awk '{print $1}'; }
give_xdai() { cast rpc anvil_setBalance "$1" "$(cast to-hex "$(cast to-wei "$2")")" > /dev/null; }
send_as() {
  local from=$1 status; shift
  status=$(cast send --unlocked --from "$from" --json "$@" | grep -o '"status":"0x[0-9a-f]*"') || fail "The transaction failed: $2"
  [ "$status" = '"status":"0x1"' ] || fail "The transaction failed: $2"
}

juror_of() { cast call "$KLEROS" "getVote(uint256,uint256,uint256)(address,bytes32,uint256,bool)" "$1" 0 0 2> /dev/null | head -1; }
dispute() { cast call "$KLEROS" "disputes(uint256)(uint96,address,uint256,uint8,uint256,uint256,uint256,bool)" "$1" 2> /dev/null; }
period_of() { dispute "$1" | sed -n 4p; }

# Kleros accepts the random number only in a later block than the one that asked for it.
pass_phase() {
  local try
  for try in {1..20}; do
    if cast call "$KLEROS" 'passPhase()' > /dev/null 2>&1; then send_as "$1" "$KLEROS" 'passPhase()'; return; fi
    sleep 1
  done
  fail "Kleros did not move to its next phase."
}

show_case() {
  local info names=(evidence commit vote appeal execution) period
  info=$(dispute "$1") || fail "Kleros has no case $1 on this copy."
  period=$(sed -n 4p <<< "$info")
  echo "Case:       $1"
  echo "Opened by:  $(sed -n 2p <<< "$info")"
  echo "Stage:      ${names[$period]}"
  echo "Ruling now: $(read_kleros 'currentRuling(uint256)(uint256)' "$1")"
  echo "Carried out: $(sed -n 8p <<< "$info")"
}

# Runs the real Kleros contract from start to finish. Simulated: the waiting times, the random number and the
# juror's decision. The chain's clock is not moved, because that would end every open sprint too.
ruling() {
  local id=$1 choice=$2 info court governor juror times arbitrable
  info=$(dispute "$id") || fail "Kleros has no case $id on this copy."
  arbitrable=$(sed -n 2p <<< "$info")
  [ "${arbitrable,,}" = "${ESCROW_ADDRESS,,}" ] || fail "Case $id was not opened by our escrow."
  [ "$(sed -n 8p <<< "$info")" = false ] || fail "Case $id already has its ruling."
  [ "$(sed -n 4p <<< "$info")" = 0 ] || fail "Case $id is past the evidence stage. Finish it by hand or start again."
  court=$(sed -n 1p <<< "$info" | awk '{print $1}')
  governor=$(read_kleros 'governor()(address)')
  times=$(cast call "$KLEROS" 'getSubcourt(uint96)(uint256[],uint256[4])' "$court" | sed -n 2p | sed 's/ \[[^]]*\]//g; s/ //g')
  local staking drawing rng
  staking=$(read_kleros 'minStakingTime()(uint256)')
  drawing=$(read_kleros 'maxDrawingTime()(uint256)')
  rng=$(read_kleros 'RNGenerator()(address)')

  echo "SIMULATED ruling on the local copy of Gnosis. No real juror is involved."
  give_xdai "$governor" 10
  restore() {
    send_as "$governor" "$KLEROS" 'changeSubcourtTimesPerPeriod(uint96,uint256[4])' "$court" "$times"
    send_as "$governor" "$KLEROS" 'changeMinStakingTime(uint256)' "$staking"
    send_as "$governor" "$KLEROS" 'changeMaxDrawingTime(uint256)' "$drawing"
    send_as "$governor" "$KLEROS" 'changeRNGenerator(address)' "$rng"
  }
  trap restore EXIT
  echo "1/4 Removing the waiting times"
  send_as "$governor" "$KLEROS" 'changeSubcourtTimesPerPeriod(uint96,uint256[4])' "$court" '[0,0,0,0]'
  send_as "$governor" "$KLEROS" 'changeMinStakingTime(uint256)' 0
  send_as "$governor" "$KLEROS" 'changeMaxDrawingTime(uint256)' 0
  install_random_number
  send_as "$governor" "$KLEROS" 'changeRNGenerator(address)' "$SIMULATED_RNG"

  echo "2/4 Drawing a juror from the real stakes"
  juror=$(juror_of "$id")
  if [ "$juror" = "$NOBODY" ]; then
    while [ "$(read_kleros 'phase()(uint8)')" != 0 ]; do pass_phase "$governor"; done
    pass_phase "$governor"
    pass_phase "$governor"
    send_as "$governor" "$KLEROS" 'drawJurors(uint256,uint256)' "$id" 10
    pass_phase "$governor"
    juror=$(juror_of "$id")
  fi
  [ "$juror" != "$NOBODY" ] || fail "No juror was drawn."

  echo "3/4 Voting as juror $juror"
  give_xdai "$juror" 10
  send_as "$governor" "$KLEROS" 'passPeriod(uint256)' "$id" # commit
  [ "$choice" = 0 ] || send_as "$juror" "$KLEROS" 'castCommit(uint256,uint256[],bytes32)' "$id" '[0]' \
    "$(cast keccak "$(cast abi-encode --packed 'f(uint256,uint256)' "$choice" "$SALT")")"
  send_as "$governor" "$KLEROS" 'passPeriod(uint256)' "$id" # vote
  [ "$choice" = 0 ] || send_as "$juror" "$KLEROS" 'castVote(uint256,uint256[],uint256,uint256)' "$id" '[0]' "$choice" "$SALT"
  send_as "$governor" "$KLEROS" 'passPeriod(uint256)' "$id" # appeal
  send_as "$governor" "$KLEROS" 'passPeriod(uint256)' "$id" # execution

  echo "4/4 Carrying out the ruling"
  send_as "$governor" "$KLEROS" 'executeRuling(uint256)' "$id"
  trap - EXIT
  restore
  show_case "$id"
}

# A tiny contract in place of Gnosis's random number contract, which stands still on a copy. It answers currentSeed()
# with one number and everything else with 1, so Kleros does not wait for the next round.
SIMULATED_RNG=0x000000000000000000000000000000000000f04b
install_random_number() {
  local seed
  seed=$(cast keccak "$(cast block latest --field hash)")
  # if (selector == currentSeed()) return seed; return 1
  cast rpc anvil_setCode "$SIMULATED_RNG" \
    "0x60003560e01c63$(cast sig 'currentSeed()' | cut -c3-)14601957600160005260206000f35b7f${seed#0x}60005260206000f3" > /dev/null
}

case "${1:-}" in
  status)
    echo "Local copy of Gnosis, chain ID $(cast chain-id), block $(cast block-number)"
    echo "SprintEscrow:   $ESCROW_ADDRESS"
    echo "TestUSDC:       $USDC_ADDRESS"
    echo "MockArbitrator: $MOCK_ADDRESS"
    echo "Kleros:         $KLEROS (the real contract, copied)"
    echo "Mock rulings:   $(cast call "$MOCK_ADDRESS" 'owner()(address)')"
    ;;
  fund)
    [ $# -ge 2 ] || { usage; exit 1; }
    address "$2"
    [[ "${3:-100}" =~ ^[0-9]+(\.[0-9]+)?$ ]] || fail "'$3' is not an amount."
    give_xdai "$2" "${3:-100}"
    send_as "$2" "$USDC_ADDRESS" 'mint(address,uint256)' "$2" 10000000000
    echo "$2 now has ${3:-100} pretend xDAI and 10,000 more test USDC on the local copy."
    ;;
  mock-ruler)
    [ $# = 2 ] || { usage; exit 1; }
    address "$2"
    owner=$(cast call "$MOCK_ADDRESS" 'owner()(address)')
    give_xdai "$owner" 10
    send_as "$owner" "$MOCK_ADDRESS" 'transferOwnership(address)' "$2"
    echo "$2 can now give mock rulings."
    ;;
  case)
    [ $# = 2 ] || { usage; exit 1; }
    number "$2"; show_case "$2"
    ;;
  ruling)
    [ $# = 3 ] || { usage; exit 1; }
    number "$2"; [[ "$3" =~ ^[012]$ ]] || fail "The ruling must be 0, 1 or 2."
    ruling "$2" "$3"
    ;;
  *) usage ;;
esac
