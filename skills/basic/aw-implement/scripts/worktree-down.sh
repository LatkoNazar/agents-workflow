#!/usr/bin/env bash
set -euo pipefail


TICKET_ID="${1:-}"
DELETE_BRANCH="${2:-true}"

if [[ ! "$TICKET_ID" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]]; then
  echo "Usage: $0 <ticket-id> [delete-branch:true|false]" >&2
  exit 1
fi

REPO_ROOT="$(git rev-parse --show-toplevel)"
SAFE_ID="$(echo "$TICKET_ID" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/_/g' | sed -E 's/^_|_$//g')"
WT_DIR="$REPO_ROOT/.worktrees/wt-$TICKET_ID"
BRANCH_NAME="feat/$TICKET_ID"
SANDBOX_PROJECT="wt_${SAFE_ID}"
source "$REPO_ROOT/.agents/scripts/sandbox-config.sh"

echo "==> [1/4] Purging cloned databases & sandbox containers for '$SANDBOX_PROJECT'..."

if [[ -n "$PG_CONTAINER" ]]; then
  echo "    [Postgres] Dropping database '$PG_TARGET_DB'..."
  docker exec "$PG_CONTAINER" psql -U "$PG_USER" -d postgres \
    -c "DROP DATABASE IF EXISTS \"$PG_TARGET_DB\" WITH (FORCE);" >/dev/null 2>&1 || \
  docker exec "$PG_CONTAINER" psql -U "$PG_USER" -d postgres \
    -c "DROP DATABASE IF EXISTS \"$PG_TARGET_DB\";" >/dev/null 2>&1 || true
fi

if [[ -n "$MONGO_CONTAINER" ]]; then
  echo "    [MongoDB] Dropping database '$MONGO_TARGET_DB'..."
  docker exec "$MONGO_CONTAINER" mongosh "$MONGO_TARGET_DB" --quiet --eval "db.dropDatabase()" >/dev/null 2>&1 || \
  docker exec "$MONGO_CONTAINER" mongo "$MONGO_TARGET_DB" --quiet --eval "db.dropDatabase()" >/dev/null 2>&1 || true
fi

if [[ -n "$REDIS_CONTAINER" ]] && docker ps -a --format '{{.Names}}' | grep -q "^${SANDBOX_PROJECT}_redis$"; then
  echo "    [Redis] Removing container '${SANDBOX_PROJECT}_redis'..."
  docker rm -f "${SANDBOX_PROJECT}_redis" >/dev/null 2>&1 || true
fi

for SRC_VOL in $CLONE_DOCKER_VOLUMES; do
  VOL="${SANDBOX_PROJECT}_${SRC_VOL}"
  echo "    [Volume] Removing cloned volume '$VOL'..."
  docker volume rm -f "$VOL" >/dev/null 2>&1 || true
done

echo "==> [2/4] Removing Git worktree '$WT_DIR'..."
if [[ -d "$WT_DIR" ]]; then
  git worktree remove --force "$WT_DIR"
fi
git worktree prune

SLOT_FILE="$REPO_ROOT/.worktrees/.slots"
if [[ -f "$SLOT_FILE" ]]; then
  grep -v ":${TICKET_ID}$" "$SLOT_FILE" > "${SLOT_FILE}.tmp" || true
  mv "${SLOT_FILE}.tmp" "$SLOT_FILE"
fi

echo "==> [3/4] Cleaning branch '$BRANCH_NAME' (delete=$DELETE_BRANCH)..."
if [[ "$DELETE_BRANCH" == "true" ]] && git show-ref --verify --quiet "refs/heads/$BRANCH_NAME"; then
  git branch -D "$BRANCH_NAME" >/dev/null 2>&1 || true
fi

if [[ -x "$REPO_ROOT/.agents/scripts/runtime-state.sh" ]]; then
  "$REPO_ROOT/.agents/scripts/runtime-state.sh" "$TICKET_ID" "done" 0 0 "Worktree torn down" || true
fi

echo "✅ Sandbox & Worktree '$TICKET_ID' completely removed."
