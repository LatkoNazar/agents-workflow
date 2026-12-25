#!/usr/bin/env bash
set -euo pipefail
src="$(cd "$(dirname "$0")/../skills/basic/aw-implement/scripts" && pwd)"
fixture="$(mktemp -d)"
trap 'rm -rf "$fixture"' EXIT
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
export HOME="$fixture" PATH="$fixture:$PATH"
git config --global user.name tester
git config --global user.email tester@example.org
cat > "$fixture/fake" <<'FAKE'
#!/usr/bin/env bash
set -eu
echo "$1" >> "$ROOT/prompts"
case "$1" in
  "You are the Implementer"*)
    if [[ ! -f change ]]; then
      echo 'retry' > change
      git add change
      git commit -qm candidate
    fi
    echo 'LAYERS_TOUCHED: ui' ;;
  "You are the Merger"*)
    case "$SCENARIO" in
      pr) [[ "$1" == *"Never merge"* ]] ;;
      noop) exit 0 ;;
      *) git merge --no-ff -qm integrate feat/a ;;
    esac ;;
  *)
    mkdir "$ROOT/active" || { touch "$ROOT/overlap"; exit 1; }
    trap 'rmdir "$ROOT/active"' EXIT
    case "$1" in
      "You are the Tester"*)
        echo TEST_VERDICT: PASSED
        if [[ "$SCENARIO" == retry && ! -e "$ROOT/once" ]]; then touch "$ROOT/once"; exit 1; fi ;;
      "You are the Independent"*)
        echo REVIEW_DECISION: APPROVED
        if [[ "$SCENARIO" == retry && ! -e "$ROOT/twice" ]]; then touch "$ROOT/twice"; echo REVIEW_DECISION: CHANGES_REQUESTED; fi ;;
      "You are the UI"*)
        echo POLISH_VERDICT: APPROVED
        if [[ "$SCENARIO" == retry && ! -e "$ROOT/thrice" ]]; then touch "$ROOT/thrice"; echo POLISH_VERDICT: APPROVED; fi ;;
      *recovery-breaker.md*) echo RECOVERY_VERDICT: PASSED ;;
      *input-breaker.md*) echo INPUT_VERDICT: PASSED ;;
      *) touch "$ROOT/unexpected"; exit 1 ;;
    esac ;;
esac
FAKE
cat > "$fixture/gh" <<'GH'
#!/usr/bin/env bash
jq -n --arg sha "$(git rev-parse feat/a)" '{state:"OPEN",baseRefName:"main",headRefOid:$sha,url:"https://example.org/pr/1"}'
GH
chmod +x "$fixture/fake" "$fixture/gh"
for SCENARIO in retry pr noop fullfail missing; do
  export SCENARIO ROOT="$fixture/$SCENARIO"
  git init -q -b main "$ROOT"
  cd "$ROOT"
  mkdir -p .agents/{scripts,tickets,agents}
  echo 'status: ready-for-agent' > .agents/tickets/a.md
  echo 'node_modules/' > .gitignore
  touch .agents/agents/{ui-polisher,input-breaker,flow-breaker,environment-breaker,recovery-breaker}.md
  cp "$src/select-breakers.sh" .agents/scripts/
  printf '%s\n' '#!/bin/bash' 'git worktree add -qb feat/a .worktrees/wt-a main' > .agents/scripts/worktree-up.sh
  printf '%s\n' '#!/bin/bash' 'touch "$ROOT/removed"' > .agents/scripts/worktree-down.sh
  if [[ "$SCENARIO" != missing ]]; then
    printf '%s\n' '#!/bin/bash' 'echo "$1" >> "$ROOT/verified"' '[[ "$1" != --full || "$SCENARIO" != fullfail ]]' > .agents/scripts/verify.sh
  fi
  chmod +x .agents/scripts/*
  jq -n '{orchestration:{maxParallelEvaluators:1,maxReviewIterations:2,
    mergeStrategy:(if env.SCENARIO=="pr" then "pr" else "auto-merge" end),
    roles:(({implementer:{},tester:{},reviewer:{},merger:{}}|map_values({provider:"fake"}))+{flowBreaker:{enabled:false}})}}' > .agents/workflow.json
  git add .
  git commit -qm start
  status=0
  bash "$src/afk-loop.sh" a > result 2>&1 || status=$?
  [[ ! -e overlap && ! -e unexpected ]] || { cat result; exit 1; }
  if [[ "$SCENARIO" == retry ]]; then
    [[ $status == 0 && -e removed ]] || { cat result; exit 1; }
    for key in TESTER REVIEWER 'UI POLISHER'; do grep -q "=== $key FEEDBACK" prompts; done
    [[ "$(grep -c 'read-only recovery-breaker' prompts)" == 2 ]]
    grep -q '^status: done' .agents/tickets/a.md
    grep -q -- --full verified
    git merge-base --is-ancestor feat/a "$(jq -r .commit_sha .agents/evidence/a/proof.json)"
    continue
  fi
  [[ ! -e removed && ! -e .agents/evidence/a/proof.json ]]
  if [[ "$SCENARIO" == pr ]]; then
    [[ $status == 0 ]] || { cat result; exit 1; }
    grep -q '^status: in-review' .agents/tickets/a.md
  else
    [[ $status != 0 ]]
    grep -q '^status: in-progress' .agents/tickets/a.md
    if [[ "$SCENARIO" == fullfail ]]; then grep -q -- --full verified; fi
    if [[ "$SCENARIO" == missing ]]; then grep -q 'Missing executable verify' result; fi
  fi
done
