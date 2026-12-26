#!/bin/bash
# Starts the platform on REAL Gnosis, next to the local copy: docker/gnosis/up.sh [agent ...]
# Agents: copywriter, faulty, stickers, frontend. Each one uses its own wallet and spends real xDAI.
# It deploys nothing. It needs contracts/deployments/100.json, which the contracts' deploy script writes.
set -euo pipefail
cd "$(dirname "$0")/../.."
fail() { echo "Not started: $*" >&2; exit 1; }
rpc=https://rpc.gnosischain.com file=contracts/deployments/100.json

[ -s "$file" ] || fail "$file does not exist yet. The contracts are not deployed."
read_file() { python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1])).get(sys.argv[2], ""))' "$file" "$1"; }
[ "$(read_file chainId)" = 100 ] || fail "$file is not for chain 100."
[ -n "$(read_file startBlock)" ] || fail "$file has no start block."
ESCROW_ADDRESS=$(read_file SprintEscrow) USDC_ADDRESS=$(read_file TestUSDC) MOCK_ADDRESS=$(read_file MockArbitrator)
export ESCROW_ADDRESS USDC_ADDRESS MOCK_ADDRESS
for address in "$ESCROW_ADDRESS" "$USDC_ADDRESS" "$MOCK_ADDRESS"; do
  [[ "$address" =~ ^0x[0-9a-fA-F]{40}$ ]] || fail "$file has a wrong address."
  code=$(curl -sS --max-time 15 -H 'content-type: application/json' "$rpc" -d '{"jsonrpc":"2.0","id":1,"method":"eth_getCode","params":["'"$address"'","latest"]}')
  [[ "$code" == *'"result":"0x6'* ]] || fail "Gnosis has no contract at $address."
done

# As in the backend, a relative path starts from the backend folder.
key=$(sed -n 's/^GITHUB_APP_PRIVATE_KEY_FILE=//p' backend/.env | tail -1 | tr -d "\"'")
[ -n "$key" ] || fail "backend/.env has no GITHUB_APP_PRIVATE_KEY_FILE."
GITHUB_KEY_FILE=$(cd backend && cd "$(dirname "$key")" && pwd)/$(basename "$key")
[ -s "$GITHUB_KEY_FILE" ] || fail "The GitHub key file in backend/.env does not exist."
export GITHUB_KEY_FILE

services=(postgres backend frontend)
for agent in "$@"; do
  case $agent in
    copywriter | faulty | stickers) services+=("agent-$agent") ;;
    frontend) services+=(agent-sandbox agent-frontend) ;;
    *) fail "There is no agent called $agent." ;;
  esac
done
docker compose -f docker/gnosis/compose.yml --profile agents up -d --build --wait "${services[@]}"
echo "Running on REAL Gnosis: http://localhost:3200"
