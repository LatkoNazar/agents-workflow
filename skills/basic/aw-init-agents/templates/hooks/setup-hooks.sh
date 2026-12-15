#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"

STANDARD_HOOKS_PAYLOAD='{
  "hooks": {
    "UserPromptSubmit": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "./.agents/scripts/hook-prompt-route.sh"
          }
        ]
      }
    ],
    "PreToolUse": [
      {
        "matcher": "Bash|run_shell_command|run_command",
        "hooks": [
          {
            "type": "command",
            "command": "./.agents/scripts/hook-pre-bash.sh"
          }
        ]
      },
      {
        "matcher": "Edit|Write|MultiEdit|NotebookEdit|edit_file|write_file|replace_file_content|multi_replace_file_content|write_to_file|apply_patch",
        "hooks": [
          {
            "type": "command",
            "command": "./.agents/scripts/hook-pre-edit.sh"
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "./.agents/scripts/hook-stop-verify.sh"
          }
        ]
      }
    ]
  }
}'

GEMINI_HOOKS_PAYLOAD='{
  "hooks": {
    "BeforeAgent": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "./.agents/scripts/hook-prompt-route.sh"
          }
        ]
      }
    ],
    "BeforeTool": [
      {
        "matcher": "run_shell_command|Bash|run_command",
        "hooks": [
          {
            "type": "command",
            "command": "./.agents/scripts/hook-pre-bash.sh"
          }
        ]
      },
      {
        "matcher": "Edit|Write|MultiEdit|NotebookEdit|edit_file|write_file|replace_file_content|multi_replace_file_content|write_to_file|apply_patch",
        "hooks": [
          {
            "type": "command",
            "command": "./.agents/scripts/hook-pre-edit.sh"
          }
        ]
      }
    ],
    "AfterAgent": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "./.agents/scripts/hook-stop-verify.sh"
          }
        ]
      }
    ]
  }
}'

ensure_agent_hook_file() {
  local agent_name="$1"
  local file_path="$REPO_ROOT/$2"
  local payload="$3"

  mkdir -p "$(dirname "$file_path")"

  if [[ -f "$file_path" ]]; then
    if grep -q "hook-pre-bash.sh" "$file_path" 2>/dev/null && grep -q "hook-pre-edit.sh" "$file_path" 2>/dev/null && grep -q "hook-prompt-route.sh" "$file_path" 2>/dev/null; then
      echo "✅ [$agent_name] Hooks already configured in $2"
      return 0
    fi
    if command -v jq >/dev/null 2>&1; then
      local merged
      merged="$(jq -s '.[0] * .[1]' "$file_path" <(echo "$payload"))"
      echo "$merged" > "$file_path"
      echo "✅ [$agent_name] Merged hooks into existing $2"
      return 0
    elif command -v python3 >/dev/null 2>&1; then
      python3 -c '
import sys, json
def deep_merge(dict1, dict2):
    for k, v in dict2.items():
        if isinstance(v, dict) and k in dict1 and isinstance(dict1[k], dict):
            deep_merge(dict1[k], v)
        else:
            dict1[k] = v
    return dict1
fpath, payload_str = sys.argv[1], sys.argv[2]
try:
    with open(fpath, "r") as f:
        data = json.load(f)
except Exception:
    data = {}
p = json.loads(payload_str)
deep_merge(data, p)
with open(fpath, "w") as f:
    json.dump(data, f, indent=2)
' "$file_path" "$payload"
      echo "✅ [$agent_name] Merged hooks into existing $2"
      return 0
    fi
  fi

  echo "$payload" > "$file_path"
  echo "✅ [$agent_name] Created hooks config at $2"
}

ensure_agent_hook_file "Claude Code" ".claude/settings.json" "$STANDARD_HOOKS_PAYLOAD"
ensure_agent_hook_file "Codex CLI" ".codex/hooks.json" "$STANDARD_HOOKS_PAYLOAD"
ensure_agent_hook_file "Gemini CLI" ".gemini/settings.json" "$GEMINI_HOOKS_PAYLOAD"
ensure_agent_hook_file "Cursor" ".cursor/hooks.json" "$STANDARD_HOOKS_PAYLOAD"
