#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# update-agents.sh — Update Agents Workflow & Scripts in Target Project
# 1. Updates installed skills from git repo via npx skills
# 2. Updates core scripts (setup-hooks.sh, hook-pre-bash.sh, hook-stop-verify.sh, ui-ref.py)
# 3. Copies any new agent personas to .agents/agents/
# 4. Re-runs setup-hooks.sh to update hooks across Claude, Codex, Gemini, Cursor
# 5. Never overwrites project-specific configs (workflow.json, custom verify.sh logic)
# ==============================================================================

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$REPO_ROOT"

echo "🔄 Updating agents-workflow in $REPO_ROOT..."

# 1. Update skills via npx skills
if command -v npx >/dev/null 2>&1; then
  echo "📦 Fetching latest skills from https://github.com/LatkoNazar/agents-workflow..."
  npx -y skills add https://github.com/LatkoNazar/agents-workflow --all -y >/dev/null 2>&1 || {
    echo "⚠️  npx skills update returned non-zero, continuing with local templates..."
  }
fi

TEMPLATES_DIR=""
POSSIBLE_PATHS=(
  "$REPO_ROOT/.agents/skills/aw-init-agents/templates"
  "$REPO_ROOT/.claude/skills/aw-init-agents/templates"
  "$HOME/.claude/skills/aw-init-agents/templates"
  "$HOME/.agents/skills/aw-init-agents/templates"
  "$REPO_ROOT/.agents/skills/init-agents/templates"
  "$REPO_ROOT/.claude/skills/init-agents/templates"
  "$HOME/.claude/skills/init-agents/templates"
  "$HOME/.agents/skills/init-agents/templates"
)

for p in "${POSSIBLE_PATHS[@]}"; do
  if [[ -d "$p/scripts" ]]; then
    TEMPLATES_DIR="$p"
    break
  fi
done

if [[ -n "$TEMPLATES_DIR" ]]; then
  echo "📂 Found updated templates at: $TEMPLATES_DIR"

  mkdir -p "$REPO_ROOT/.agents/scripts"
  for s in hook-pre-bash.sh hook-pre-edit.sh hook-stop-verify.sh runtime-state.sh setup-hooks.sh ui-ref.py update-agents.sh lint-ui.sh dashboard.mjs; do
    if [[ -f "$TEMPLATES_DIR/scripts/$s" ]]; then
      cp "$TEMPLATES_DIR/scripts/$s" "$REPO_ROOT/.agents/scripts/$s"
      chmod +x "$REPO_ROOT/.agents/scripts/$s" 2>/dev/null || true
    fi
  done

  if [[ -d "$TEMPLATES_DIR/rules" ]]; then
    mkdir -p "$REPO_ROOT/.agents/rules"
    for r in "$TEMPLATES_DIR/rules"/*.md; do
      if [[ -f "$r" ]]; then
        rname="$(basename "$r")"
        cp "$r" "$REPO_ROOT/.agents/rules/$rname"
      fi
    done
  fi

  mkdir -p "$REPO_ROOT/.agents/agents"
  for a in "$TEMPLATES_DIR/agents"/*.md; do
    if [[ -f "$a" ]]; then
      aname="$(basename "$a")"
      if [[ ! -f "$REPO_ROOT/.agents/agents/$aname" ]]; then
        cp "$a" "$REPO_ROOT/.agents/agents/$aname"
        echo "✨ Added new agent: .agents/agents/$aname"
      fi
    fi
  done
else
  echo "ℹ️  Templates directory not found locally. To re-fetch scripts directly:"
  echo "   npx skills add https://github.com/LatkoNazar/agents-workflow --all -y"
fi

# 3. Re-run setup-hooks.sh to ensure all agent configs (Claude, Codex, Gemini, Cursor) are in sync
if [[ -x "$REPO_ROOT/.agents/scripts/setup-hooks.sh" ]]; then
  "$REPO_ROOT/.agents/scripts/setup-hooks.sh"
fi

echo "✅ agents-workflow successfully updated to latest version!"
