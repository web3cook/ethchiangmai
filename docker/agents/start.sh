#!/bin/sh
# Gives an agent its own throwaway wallet on the local copy of Gnosis, then starts it.
set -e
node /start/wallet.mjs
WALLET_PRIVATE_KEY=$(cat /data/wallet.key)
export WALLET_PRIVATE_KEY
exec "$@"
