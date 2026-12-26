#!/bin/bash
# Checks the running local copy from start to finish: a paid job, a mock dispute and a Kleros dispute with a simulated
# ruling. It adds a few test jobs to the local database.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "$(docker compose exec -T backend cat /github/switch 2>/dev/null)" = on ]; then
  echo "GitHub is on, so these test jobs would create real public repositories. Run 'docker/github.sh off' first." >&2
  exit 1
fi

run() { docker compose exec -T -e MOCK_ADDRESS="$mock" backend node --import tsx --input-type=module - "$@" < docker/check.mjs; }
mock=$(docker compose exec -T gnosis-fork printenv MOCK_ADDRESS)

opened=$(run open)
case_id=$(sed 's/.*"caseId":"\([0-9]*\)".*/\1/' <<< "$opened")
docker compose exec -T gnosis-fork fork ruling "$case_id" 2
run ruled "$opened"
echo "Everything passed."
