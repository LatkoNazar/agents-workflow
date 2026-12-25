#!/usr/bin/env bash
set -euo pipefail
selector="$(cd "$(dirname "$0")/.." && pwd)/skills/basic/aw-implement/scripts/select-breakers.sh"
repo="$(mktemp -d)"
trap 'rm -rf "$repo"' EXIT
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
cd "$repo"
git init -q
snapshot() {
  git add -A
  git -c user.email=test@example.org -c user.name=Fixture -c commit.gpgsign=false commit -qm test
}
echo base > README.md
snapshot
echo "transaction retry process.env" >> README.md
snapshot
[[ "$("$selector" HEAD^ HEAD)" == "" ]]
echo "await Promise.all(tasks)" > jobs.js
snapshot
[[ "$("$selector" HEAD^ HEAD)" == concurrency-breaker ]]
echo "fetch(url, {timeout: 5})" > gateway.js
snapshot
[[ "$("$selector" HEAD^ HEAD)" == recovery-breaker ]]
mkdir migrations
touch migrations/001.sql
snapshot
[[ "$("$selector" HEAD^ HEAD)" == migration-breaker ]]
echo "PORT=4000" > .env.example
snapshot
[[ "$("$selector" HEAD^ HEAD)" == environment-breaker ]]
[[ "$("$selector" HEAD~5 HEAD)" == $'concurrency-breaker\nrecovery-breaker\nmigration-breaker\nenvironment-breaker' ]]
if "$selector" invalid HEAD 2>/dev/null; then exit 1; fi
