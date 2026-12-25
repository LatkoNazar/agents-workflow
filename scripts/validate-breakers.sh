#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
fixture="$(mktemp -d)"
trap 'rm -rf "$fixture"' EXIT
cd "$fixture"
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
export HOME="$fixture"
mkdir -p bin .agents/{tickets,runtime}
ln -s /bin/true bin/npx
export PATH="$fixture/bin:$PATH"
git init -q
bash "$root/skills/basic/aw-update-agents/scripts/update-agents.sh" --source "$root" --only codex >/dev/null
printf '%s\n' --- 'id: sample' 'status: in-progress' --- > .agents/tickets/sample.md
for role in input-breaker flow-breaker concurrency-breaker recovery-breaker migration-breaker environment-breaker; do
  printf '{"from_agent":"verify-gate","to_agent":"%s","verdict":"HANDOFF"}\n' "$role"
  printf '{"from_agent":"%s","to_agent":"implementer","verdict":"FAILED"}\n' "$role"
done > .agents/runtime/sample.events.jsonl
"${1:-node}" .agents/scripts/dashboard.mjs --once > dashboard.json
"${1:-node}" --input-type=commonjs <<'JS'
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const graph = require('./dashboard.json').nodes[0].agentGraph;
for (const view of [graph, graph.detailed]) {
  for (const id of ['input-breaker', 'flow-breaker', 'concurrency-breaker', 'recovery-breaker', 'migration-breaker', 'environment-breaker']) {
    assert(view.nodes.some(node => node.id === id));
    assert(view.edges.some(edge => edge.from === id && edge.to === 'implementer' && edge.count === 1));
  }
}
const { roles } = JSON.parse(readFileSync('.agents/workflow.json')).orchestration;
for (const type of ['input', 'flow', 'concurrency', 'recovery', 'migration', 'environment']) {
  const role = roles[type + 'Breaker'];
  assert.equal(role.enabled, true);
  assert.equal(role.agentFile, '.agents/agents/' + type + '-breaker.md');
  const prompt = readFileSync(role.agentFile, 'utf8');
  assert.match(prompt, new RegExp('^name: ' + type + '-breaker$', 'm'));
  for (const verdict of ['PASSED', 'FAILED']) {
    assert(prompt.includes(type.toUpperCase() + '_VERDICT: ' + verdict));
  }
}
JS

ln -s "$(command -v git)" bin/git
printf '%s\n' '{"orchestration":{"roles":{"inputBreaker":{"enabled":false}}}}' > .agents/workflow.json
if PATH="$fixture/bin" "$BASH" .agents/scripts/afk-loop.sh sample > launch.log 2>&1; then
  exit 1
fi
grep -q 'jq is required' launch.log
if command -v jq >/dev/null; then
  printf '%s\n' '{"orchestration":{"roles":{"flowBreaker":{"enabled":"false"}}}}' > .agents/workflow.json
  if bash .agents/scripts/afk-loop.sh sample > launch.log 2>&1; then
    exit 1
  fi
  grep -q 'Invalid workflow configuration' launch.log
fi
