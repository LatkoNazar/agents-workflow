#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
fixture="$(mktemp -d)"
trap 'rm -rf "$fixture"' EXIT
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
mkdir "$fixture/source" "$fixture/project"
cp -R "$root/skills" "$fixture/source/"
cd "$fixture/project"
git init -q -b master
git -c user.email=test@example.com -c user.name=test commit --allow-empty -qm initial
install_agents() {
  bash "$root/skills/basic/aw-update-agents/scripts/update-agents.sh" --source "$fixture/source" "$@"
}
if install_agents </dev/null >/dev/null 2>&1; then exit 1; fi
install_agents --only gemini --dry-run >/dev/null
[[ ! -e .agents && ! -e .gemini ]]
install_agents --only gemini > "$fixture/install"
grep -q 'Added:' "$fixture/install"
[[ -e GEMINI.md && ! -e AGENTS.md && ! -e .codex && ! -e .claude ]]
grep -q '"provider": "gemini"' .agents/workflow.json
mkdir .codex
printf '%s\n' '{"hooks":{"Stop":[{"hooks":[{"command":"keep-me"}]}]}}' > .codex/hooks.json
install_agents --only gpt,gemini >/dev/null
grep -q 'keep-me' .codex/hooks.json
grep -q 'hook-stop-verify' .codex/hooks.json
install_agents > "$fixture/repeat"
grep -qx 'Updated: 0' "$fixture/repeat"
grep -qx 'Added: 0' "$fixture/repeat"
printf 'custom\n' > .agents/agents/reviewer.md
printf 'custom\n' > .agents/scripts/verify.sh
templates="$fixture/source/skills/basic/aw-init-agents/templates"
printf 'new\n' >> "$templates/agents/tester.md"
printf 'extra\n' > "$templates/agents/new-role.md"
install_agents > "$fixture/changes"
grep -q 'Skipped: 1' "$fixture/changes"
grep -q 'new-role.md' "$fixture/changes"
grep -qx custom .agents/agents/reviewer.md
grep -qx custom .agents/scripts/verify.sh
grep -qx new .agents/agents/tester.md
bash .agents/scripts/update-agents.sh --rollback >/dev/null
[[ ! -f .agents/agents/new-role.md ]]
cmp "$root/skills/basic/aw-init-agents/templates/agents/tester.md" .agents/agents/tester.md
mkdir "$fixture/bin"
for name in codex gemini jq node; do ln -s /bin/true "$fixture/bin/$name"; done
PATH="$fixture/bin:$PATH" bash .agents/scripts/update-agents.sh --doctor
grep -q '"defaultBranch": "master"' .agents/workflow.json
if command -v jq >/dev/null; then
  mkdir "$fixture/isolation"
  printf '%s\n' '#!/bin/sh' "touch '$fixture/docker-ran'" > "$fixture/isolation/docker"
  chmod +x "$fixture/isolation/docker"
  PATH="$fixture/isolation:$PATH" .agents/scripts/worktree-up.sh smoke >/dev/null
  PATH="$fixture/isolation:$PATH" .agents/scripts/worktree-down.sh smoke >/dev/null
  [[ ! -e "$fixture/docker-ran" ]]
fi
printf 'bad' > .gemini/settings.json
if install_agents >/dev/null 2>&1; then exit 1; fi
[[ ! -f .agents/agents/new-role.md ]]
mkdir "$fixture/legacy"
cd "$fixture/legacy"
git init -q
mkdir -p .agents/scripts
printf '{"project":{"name":"keep"}}\n' > .agents/workflow.json
printf 'local\n' > .agents/scripts/afk-loop.sh
install_agents --only codex > "$fixture/legacy-log"
grep -q keep .agents/workflow.json
grep -qx local .agents/scripts/afk-loop.sh
[[ -f .codex/hooks.json && ! -e .gemini ]]
sed -i 's/|apply_patch//g' .codex/hooks.json
python3 - <<'PYTHON'
import json
from pathlib import Path
path = Path(".codex/hooks.json")
data = json.loads(path.read_text())
data["hooks"]["PreToolUse"].append({"hooks": [{"command": "keep-me"}]})
path.write_text(json.dumps(data))
PYTHON
install_agents >/dev/null
grep -q apply_patch .codex/hooks.json
grep -q keep-me .codex/hooks.json
sed -i 's/|apply_patch/|custom/' .codex/hooks.json
install_agents > "$fixture/custom"
grep -q 'custom hook' "$fixture/custom"
grep -q '|custom' .codex/hooks.json
