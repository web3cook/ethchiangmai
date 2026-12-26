#!/bin/sh
# Makes a new wallet.
#   ./new-wallet.sh           shows a new private key and its address. Nothing is saved.
#   ./new-wallet.sh deployer  saves the key encrypted as the Foundry account "deployer", and shows only its address.
set -eu
PATH="$PATH:$HOME/.foundry/bin"
command -v cast >/dev/null || { echo "Install Foundry first: https://getfoundry.sh" >&2; exit 1; }

if [ $# -eq 0 ]; then
  # The key is shown on screen only, so it cannot end up in a file or a log by accident.
  [ -t 1 ] || { echo "Run this in a terminal. It does not write the private key to a file or a pipe." >&2; exit 1; }
  cast wallet new
  echo
  echo "Anyone with this private key controls the wallet. Do not share it or commit it."
  exit 0
fi

case "$1" in
  ''|*[!A-Za-z0-9_-]*) echo "Use only letters, numbers, - and _ in the name." >&2; exit 1 ;;
esac
keystores="$HOME/.foundry/keystores"
[ ! -e "$keystores/$1" ] || { echo "\"$1\" already exists in $keystores. Choose another name." >&2; exit 1; }
mkdir -p "$keystores"
chmod 700 "$keystores"
echo "Choose a password for \"$1\". Without it, the wallet cannot be used or recovered."
cast wallet new "$keystores" "$1"
echo "Use it with: --account $1"
