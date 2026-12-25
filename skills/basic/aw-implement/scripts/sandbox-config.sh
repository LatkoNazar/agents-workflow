#!/usr/bin/env bash
WORKFLOW_JSON="$REPO_ROOT/.agents/workflow.json"
CLONE_STATE="$(jq -ec '.sandbox.cloneState // {}' "$WORKFLOW_JSON")"

service_container() {
  jq -er --arg key "$1" '.[$key] | if .enabled == true then .container | select(test("^[A-Za-z0-9][A-Za-z0-9_.-]*$")) else "" end' <<<"$CLONE_STATE"
}

PG_CONTAINER="$(service_container postgres)"
MONGO_CONTAINER="$(service_container mongodb)"
REDIS_CONTAINER="$(service_container redis)"
PG_SOURCE_DB="$(jq -r '.postgres.sourceDb // ""' <<<"$CLONE_STATE")"
PG_USER="$(jq -r '.postgres.user // "postgres"' <<<"$CLONE_STATE")"
MONGO_SOURCE_DB="$(jq -r '.mongodb.sourceDb // ""' <<<"$CLONE_STATE")"
CLONE_DOCKER_VOLUMES="$(jq -er '.dockerVolumes // [] | select(all(.[];test("^[A-Za-z0-9][A-Za-z0-9_.-]*$"))) | join(" ")' <<<"$CLONE_STATE")"

if [[ -n "$PG_CONTAINER" && ! "$PG_SOURCE_DB" =~ ^[a-zA-Z0-9_]+$ ]] ||
   [[ -n "$MONGO_CONTAINER" && ! "$MONGO_SOURCE_DB" =~ ^[a-zA-Z0-9_]+$ ]]; then
  echo "Set explicit database names for enabled services" >&2
  exit 1
fi

PG_TARGET_DB="${PG_SOURCE_DB}_${SANDBOX_PROJECT}"
MONGO_TARGET_DB="${MONGO_SOURCE_DB}_${SANDBOX_PROJECT}"
