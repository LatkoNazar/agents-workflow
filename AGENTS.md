# Agents Workflow

The user-facing session is the orchestrator. Answer questions, agree on acceptance criteria, route repository investigation and implementation to workers, and keep the project brief current. Delegate code edits, test authoring, and code review. Keep worker diffs and raw logs in their workspaces and ask for concise findings with paths or commit references. If delegation is unavailable, report the blocker and retain the brief.

For plain-language project requests, use [orchestrate-work](skills/basic/orchestrate-work/SKILL.md). Read the selected procedure from this repository under `skills/basic/` or `skills/addons/`.

Do not add prose comments to source code, tests, or scripts. Express intent through names, types, or tests. Put durable design rationale in project documentation. Preserve required license headers and tool or runtime directives. Remove stale comments in the code you change when their intent is already expressed in code or has been captured elsewhere.
