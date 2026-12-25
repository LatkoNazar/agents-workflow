#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
fixture="$(mktemp -d)"
trap 'rm -rf "$fixture"' EXIT
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
mkdir "$fixture/source" "$fixture/project"
cp -R "$root/skills" "$fixture/source/"
cd "$fixture/project"
git init -q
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
