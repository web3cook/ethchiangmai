#!/bin/bash
# Connects the backend here to the platform's GitHub App, or disconnects it. While it is connected, every paid job
# creates a real public repository. Only the GITHUB_ settings are taken from backend/.env. They are kept in a Docker
# volume that only the backend can read, and are never shown. "off" keeps them there, unused.
set -euo pipefail
cd "$(dirname "$0")/.."

# Saves what it is given as one file in that volume.
save() {
  docker compose run --rm -T --no-deps --entrypoint sh github-settings -c "umask 077 && cat > /github/$1 && chown node /github/$1"
}
restart() { docker compose up -d --no-deps --force-recreate backend; }

copy_settings() {
  local file key
  [ -f backend/.env ] || { echo "backend/.env is missing" >&2; exit 1; }
  file=$(sed -n 's/^GITHUB_APP_PRIVATE_KEY_FILE=//p' backend/.env | tail -1 | tr -d "\"'")
  if [ -n "$file" ]; then
    # As in the backend, a relative path starts from the backend folder.
    key=$(cd backend && cat "$file")
  else
    key=$(sed -n 's/^GITHUB_APP_PRIVATE_KEY=//p' backend/.env | tail -1 | tr -d "\"'" | awk '{ gsub(/\\n/, "\n"); print }')
  fi
  case $key in
    *"PRIVATE KEY"*) ;;
    *) echo "backend/.env has no usable GitHub private key" >&2; exit 1 ;;
  esac
  { grep -E '^GITHUB_(ORG|APP_ID|INSTALLATION_ID)=' backend/.env; echo "GITHUB_APP_PRIVATE_KEY_FILE=/github/key.pem"; } | save settings
  echo "$key" | save key.pem
}

# Asks GitHub whether the app has what it needs. It changes nothing there.
check() {
  docker compose run --rm -T --no-deps --entrypoint node -v "$PWD/backend/scripts:/app/scripts:ro" backend \
    --env-file=/github/settings --import tsx scripts/github-check.ts < /dev/null
}

case "${1:-}" in
  on)
    copy_settings
    check
    echo on | save switch
    restart
    echo "GitHub is on. Every job that is paid from now on creates a public repository."
    ;;
  off)
    echo off | save switch
    restart
    echo "GitHub is off."
    ;;
  *)
    echo "Usage: docker/github.sh on|off" >&2
    exit 1
    ;;
esac
