#!/usr/bin/env bash
set -euo pipefail

TICKET_ID="${1:-}"
PHASE="${2:-}"
ATTEMPT="${3:-0}"
CONTEXT_TOKENS="${4:-0}"
LAST_MESSAGE="${5:-}"
LOG_TAIL="${6:-}"

if [[ -z "$TICKET_ID" || -z "$PHASE" ]]; then
  echo "Usage: $0 <ticket-id> <phase> [attempt] [context_tokens] [last_message] [log_tail]" >&2
  exit 1
fi

if [[ ! "$ATTEMPT" =~ ^[0-9]+$ ]]; then
  ATTEMPT=0
fi

if [[ ! "$CONTEXT_TOKENS" =~ ^[0-9]+$ ]]; then
  CONTEXT_TOKENS=0
fi

resolve_main_repo_root() {
  local repo_root common_dir
  repo_root="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
  common_dir="$(git rev-parse --git-common-dir 2>/dev/null || true)"
  if [[ -z "$common_dir" ]]; then
    printf '%s\n' "$repo_root"
    return 0
  fi
  if [[ "$common_dir" != /* ]]; then
    common_dir="$(cd "$repo_root" && cd "$common_dir" 2>/dev/null && pwd -P || echo "$common_dir")"
  else
    common_dir="$(cd "$common_dir" 2>/dev/null && pwd -P || echo "$common_dir")"
  fi
  if [[ "$(basename "$common_dir")" == ".git" ]]; then
    dirname "$common_dir"
    return 0
  fi
  printf '%s\n' "$repo_root"
}

MAIN_REPO_ROOT="$(resolve_main_repo_root)"
WORKFLOW_JSON="$MAIN_REPO_ROOT/.agents/workflow.json"
RUNTIME_DIR="$MAIN_REPO_ROOT/.agents/runtime"

MAX_ATTEMPTS=3
SMART_ZONE_LIMIT=100000
if [[ -f "$WORKFLOW_JSON" ]] && command -v jq >/dev/null 2>&1; then
  MAX_ATTEMPTS="$(jq -r '.orchestration.maxReviewIterations // 3' "$WORKFLOW_JSON" 2>/dev/null || echo 3)"
  SMART_ZONE_LIMIT="$(jq -r '.orchestration.smartZoneLimitTokens // 100000' "$WORKFLOW_JSON" 2>/dev/null || echo 100000)"
fi

if [[ ! "$MAX_ATTEMPTS" =~ ^[0-9]+$ ]]; then
  MAX_ATTEMPTS=3
fi

if [[ ! "$SMART_ZONE_LIMIT" =~ ^[0-9]+$ ]]; then
  SMART_ZONE_LIMIT=100000
fi

UPDATED_AT="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"

mkdir -p "$RUNTIME_DIR"
TARGET_FILE="$RUNTIME_DIR/${TICKET_ID}.json"
TMP_FILE="$RUNTIME_DIR/.${TICKET_ID}.json.tmp.$$"

if command -v jq >/dev/null 2>&1; then
  jq -n \
    --arg ticket_id "$TICKET_ID" \
    --arg phase "$PHASE" \
    --argjson attempt "$ATTEMPT" \
    --argjson max_attempts "$MAX_ATTEMPTS" \
    --argjson context_tokens "$CONTEXT_TOKENS" \
    --argjson smart_zone_limit "$SMART_ZONE_LIMIT" \
    --arg updated_at "$UPDATED_AT" \
    --arg last_message "$LAST_MESSAGE" \
    --arg log_tail "$LOG_TAIL" \
    '{
      ticket_id: $ticket_id,
      phase: $phase,
      attempt: $attempt,
      max_attempts: $max_attempts,
      context_tokens: $context_tokens,
      smart_zone_limit: $smart_zone_limit,
      updated_at: $updated_at,
      last_message: $last_message,
      log_tail: $log_tail
    }' > "$TMP_FILE" && mv "$TMP_FILE" "$TARGET_FILE"
else
  ESC_MSG="${LAST_MESSAGE//\\/\\\\}"
  ESC_MSG="${ESC_MSG//\"/\\\"}"
  ESC_MSG="${ESC_MSG//$'\n'/\\n}"
  ESC_TAIL="${LOG_TAIL//\\/\\\\}"
  ESC_TAIL="${ESC_TAIL//\"/\\\"}"
  ESC_TAIL="${ESC_TAIL//$'\n'/\\n}"
  printf '{"ticket_id":"%s","phase":"%s","attempt":%s,"max_attempts":%s,"context_tokens":%s,"smart_zone_limit":%s,"updated_at":"%s","last_message":"%s","log_tail":"%s"}\n' \
    "$TICKET_ID" "$PHASE" "$ATTEMPT" "$MAX_ATTEMPTS" "$CONTEXT_TOKENS" "$SMART_ZONE_LIMIT" "$UPDATED_AT" "$ESC_MSG" "$ESC_TAIL" > "$TMP_FILE" && mv "$TMP_FILE" "$TARGET_FILE"
fi
