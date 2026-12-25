#!/usr/bin/env bash
set -euo pipefail
[[ $# == 2 ]] || { echo 'Usage: select-breakers.sh BASE CANDIDATE' >&2; exit 2; }
base="$(git rev-parse --verify --end-of-options "$1^{commit}")"
candidate="$(git rev-parse --verify --end-of-options "$2^{commit}")"
git diff --no-color --no-ext-diff --no-textconv --no-renames --unified=0 "$base...$candidate" -- | LC_ALL=C awk '
/^diff --git / {
  path = tolower($0)
  skip = path ~ /\.(md|mdx|rst|lock)$/ || path ~ /\/(docs|\.agents)\//
  if (skip) next
  if (path ~ /(concurren|mutex|transaction|optimistic[-_]?lock|semaphore)/) concurrent=1
  if (path ~ /(retry|retries|circuit[-_]?breaker|webhook|gateway|http[-_]?client|backoff|timeout)/) recovery=1
  if (path ~ /(migrations?\/|migrat(e|ion)[._-]|alembic\/|schema\.(prisma|sql)|flyway\/)/) migration=1
  if (path ~ /\/(\.env|dockerfile|containerfile|(docker-)?compose[.]|config[.]|settings[.]|\.github\/workflows\/|k8s\/|infra\/|deploy\/|package\.json|pyproject\.toml|requirements\.txt)/) environment=1
  next
}
skip || /^(\+\+\+ |--- )/ || !/^[+-]/ { next }
{
  line = tolower($0)
  if (line ~ /(promise\.all|concurrent|mutex|semaphore|transaction|for update|optimisticlock|asyncio\.gather|threadpool|atomic[._(]|compareandswap)/) concurrent=1
  if (line ~ /(retries|retry|timeout|backoff|circuitbreaker|fetch\(|axios\.|requests\.|httpclient)/) recovery=1
  if (line ~ /(alter|drop|create) +table |add_column\(|drop_column\(/) migration=1
  if (line ~ /(process\.env|import\.meta\.env|os\.environ|getenv\(|env::var\()/) environment=1
}
END {
  if (concurrent) print "concurrency-breaker"
  if (recovery) print "recovery-breaker"
  if (migration) print "migration-breaker"
  if (environment) print "environment-breaker"
}'
