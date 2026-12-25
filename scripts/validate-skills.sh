#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SKILLS_DIR="$ROOT_DIR/skills"
RULES_DIR="$ROOT_DIR/rules"
TEMPLATE_RULES_DIR="$ROOT_DIR/skills/basic/aw-init-agents/templates/rules"
HAS_ERRORS=false
SKILL_COUNT=0
RULE_COUNT=0
SH_COUNT=0
PY_COUNT=0
MJS_COUNT=0

while IFS= read -r -d '' file; do
  SKILL_COUNT=$((SKILL_COUNT + 1))
  rel="${file#"$ROOT_DIR"/}"
  if ! head -n1 "$file" | grep -q "^---$"; then
    echo "❌ Missing YAML frontmatter start in $rel" >&2
    HAS_ERRORS=true
    continue
  fi
  if ! awk '/^---$/{c++; next} c==1{print} c>=2{exit}' "$file" | grep -qE '^name:\s*\S+'; then
    echo "❌ Missing 'name:' in frontmatter of $rel" >&2
    HAS_ERRORS=true
    continue
  fi
  if ! awk '/^---$/{c++; next} c==1{print} c>=2{exit}' "$file" | grep -qE '^description:\s*.+'; then
    echo "❌ Missing 'description:' in frontmatter of $rel" >&2
    HAS_ERRORS=true
    continue
  fi
  echo "✅ Valid skill: $rel"
done < <(find "$SKILLS_DIR" -name "SKILL.md" -print0 | sort -z)

for rule_dir in "$RULES_DIR" "$TEMPLATE_RULES_DIR"; do
  [[ -d "$rule_dir" ]] || continue
  while IFS= read -r -d '' file; do
    RULE_COUNT=$((RULE_COUNT + 1))
    rel="${file#"$ROOT_DIR"/}"
    if [[ ! -s "$file" ]]; then
      echo "❌ Empty rule file: $rel" >&2
      HAS_ERRORS=true
      continue
    fi
    echo "✅ Valid rule: $rel"
  done < <(find "$rule_dir" -name "*.md" -print0 | sort -z)
done

while IFS= read -r -d '' script; do
  SH_COUNT=$((SH_COUNT + 1))
  rel="${script#"$ROOT_DIR"/}"
  bash -n "$script"
  echo "✅ Valid bash syntax: $rel"
done < <(find "$SKILLS_DIR" -type f -name '*.sh' -print0 | sort -z)

PYTHON_CMD="python3"
if ! command -v python3 >/dev/null 2>&1 || ! python3 -V >/dev/null 2>&1; then
  PYTHON_CMD="python"
fi

while IFS= read -r -d '' pyscript; do
  PY_COUNT=$((PY_COUNT + 1))
  rel="${pyscript#"$ROOT_DIR"/}"
  PYTHONDONTWRITEBYTECODE=1 "$PYTHON_CMD" -m py_compile "$pyscript"
  echo "✅ Valid python syntax: $rel"
done < <(find "$SKILLS_DIR" -type f -name '*.py' -print0 | sort -z)

NODE_BIN="$(command -v node 2>/dev/null || true)"
if [[ -z "$NODE_BIN" && -x "/home/nazar/.local/share/zed/node/node-v24.22.1-linux-x64/bin/node" ]]; then
  NODE_BIN="/home/nazar/.local/share/zed/node/node-v24.22.1-linux-x64/bin/node"
fi

while IFS= read -r -d '' mjsscript; do
  MJS_COUNT=$((MJS_COUNT + 1))
  rel="${mjsscript#"$ROOT_DIR"/}"
  if [[ -z "$NODE_BIN" ]]; then
    echo "❌ Node.js not found to validate $rel" >&2
    HAS_ERRORS=true
    continue
  fi
  "$NODE_BIN" --check "$mjsscript"
  echo "✅ Valid mjs syntax: $rel"
done < <(find "$SKILLS_DIR" -type f -name '*.mjs' -print0 | sort -z)

if [[ "$HAS_ERRORS" == "true" ]]; then
  exit 1
fi

echo ""
bash "$ROOT_DIR/scripts/validate-breakers.sh" "$NODE_BIN"
bash "$ROOT_DIR/scripts/validate-selector.sh"
bash "$ROOT_DIR/scripts/validate-installation.sh"
bash "$ROOT_DIR/scripts/validate-afk.sh"
echo "All $SKILL_COUNT skills, $RULE_COUNT rules, $SH_COUNT .sh, $PY_COUNT .py, and $MJS_COUNT .mjs scripts validated successfully!"
