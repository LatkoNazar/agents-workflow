---
name: aw-doctor
description: "Check project agents, CLI dependencies, routing and hooks without changing files."
disable-model-invocation: true
---

# Diagnose Agents Workflow

Run `bash .agents/scripts/update-agents.sh --doctor` from the project root. Report the clients, revision, local customizations, failed checks and remediation. For an older installation without this runner, use the migration steps in `aw-update-agents`. A missing CLI may be intentional on a teammate's machine. Do not launch paid sessions or change configuration during diagnosis.
