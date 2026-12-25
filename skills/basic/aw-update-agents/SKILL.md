---
name: aw-update-agents
description: "Update managed project skills, agents, scripts and hooks, preview changes or undo the last update."
argument-hint: "[--only codex,gemini | --all] [--source DIR] [--dry-run | --rollback | --doctor]"
disable-model-invocation: true
---

# Update Project Agents

Run from the project Git root with Python 3.9+. Use a current copy of this skill's `scripts/update-agents.sh` or the installed `.agents/scripts/update-agents.sh` if its sibling `installation.py` exists. Never run an old all-client updater to bootstrap a migration.

```bash
bash .agents/scripts/update-agents.sh --dry-run
bash .agents/scripts/update-agents.sh
```

The source defaults to a temporary shallow clone of upstream main. For a reproducible offline update pass `--source /absolute/path/to/agents-workflow` pointing at a trusted checkout on both runs. For old projects, obtain a fresh checkout and run its updater directly, for example:

```bash
bash /path/to/agents-workflow/skills/basic/aw-update-agents/scripts/update-agents.sh --source /path/to/agents-workflow --only codex,gemini
```

On first use ask which clients to enable. Offer detected installations and let the user select any combination of claude, codex (gpt), gemini, cursor and devin, or explicitly `--all`. Save the selection in `.agents/installation.json` alongside a content revision and managed file hashes. Reuse it unless the user requests a different set. Unselected client directories stay untouched. Shared assets remain under `.agents/`.

Report the actual command result with clients, revision, counts, newly available roles and skills, changed files, preserved customizations, skipped conflicts and errors. A preview makes no project changes. A nonzero exit means failure. Compare skipped files with the corresponding upstream templates and offer a manual merge. Never discard customizations. Identical files are adopted. Existing instructions, workflow, verify and worktree scripts remain project-owned. New hook commands are added only if missing.

`--rollback` restores files changed by the last nonempty operation using a private snapshot in the local Git directory. Later content edits block restoration. Empty directories may remain. Use `--doctor` to diagnose local prerequisites without network access.
