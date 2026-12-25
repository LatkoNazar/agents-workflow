#!/usr/bin/env python3
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

MANIFEST = ".agents/installation.json"
WORKFLOW = ".agents/workflow.json"
HOOKS = {
    "claude": ".claude/settings.json",
    "codex": ".codex/hooks.json",
    "gemini": ".gemini/settings.json",
    "cursor": ".cursor/hooks.json",
    "devin": ".devin/hooks.v1.json",
}
REMOTE = "https://github.com/LatkoNazar/agents-workflow.git"


def encode(value):
    return (json.dumps(value, indent=2, ensure_ascii=False) + "\n").encode()


def digest(data):
    return hashlib.sha256(data).hexdigest() if data is not None else None


def path(name):
    target = Path(name)
    if target.is_absolute() or ".." in target.parts or ".git" in target.parts:
        raise ValueError(f"Unsafe path {name}")
    if target.resolve() != Path.cwd() / target:
        raise ValueError(f"Refusing symbolic link {name}")
    return target


def read(name):
    target = path(name)
    return target.read_bytes() if target.exists() else None


def document(name):
    raw = read(name)
    data = json.loads(raw) if raw is not None else {}
    if not isinstance(data, dict):
        raise ValueError(f"Invalid object in {name}")
    return data


def atomic(target, data, mode):
    if data is None:
        target.unlink(missing_ok=True)
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as tmp:
        tmp.write(data)
    try:
        os.chmod(tmp.name, mode)
        os.replace(tmp.name, target)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


def backup_file():
    return Path(subprocess.check_output(
        ["git", "rev-parse", "--git-path", "aw-rollback.json"], text=True).strip())


def apply(changes, rollback=False):
    previous = {}
    for name, (data, mode) in changes.items():
        old = read(name)
        previous[name] = {
            "before": base64.b64encode(old).decode() if old is not None else None,
            "mode": path(name).stat().st_mode & 0o777 if old is not None else None,
            "after": digest(data),
        }
    backup = backup_file()
    finished = []
    try:
        for name, (data, mode) in changes.items():
            atomic(path(name), data, mode)
            finished.append(name)
        if rollback:
            backup.unlink()
        else:
            atomic(backup, encode(previous), 0o600)
    except BaseException:
        for name in reversed(finished):
            atomic(path(name), *restore(previous[name]))
        raise


def restore(record):
    old = record["before"]
    return (base64.b64decode(old) if old is not None else None, record["mode"])


def undo():
    records = json.loads(backup_file().read_bytes())
    for name, record in records.items():
        if digest(read(name)) != record["after"]:
            raise ValueError(f"Rollback would overwrite later changes in {name}")
    apply({name: restore(record) for name, record in records.items()}, rollback=True)
    for name in records:
        print("Restored", name)


def select(args, state):
    targets = state.get("targets")
    if args.all:
        targets = list(HOOKS)
    elif args.only is not None or not targets:
        value = args.only
        if value is None:
            found = [client for client, file in HOOKS.items() if Path(file).exists()]
            print("Detected:", ", ".join(found) or "none")
            if not sys.stdin.isatty() or args.doctor:
                raise ValueError("Choose --only codex,gemini or --all to initialize this project")
            value = input(f"Select clients ({','.join(HOOKS)}), comma separated: ")
        targets = list(dict.fromkeys("codex" if x == "gpt" else x
                                     for x in value.lower().replace(" ", "").split(",")))
    if not isinstance(targets, list) or not targets or set(targets) - HOOKS.keys():
        raise ValueError("Expected --only " + ",".join(HOOKS))
    print("Clients:", ", ".join(targets))
    return targets


def merged_hooks(client, payload, tracked, conflicts):
    name = HOOKS[client]
    settings = document(name)
    original = encode(settings)
    model = payload.get(client, payload["standard"])
    events = settings if client == "devin" else settings.setdefault("hooks", {})
    for event, entries in model.get("hooks", model).items():
        groups = events.setdefault(event, [])
        for entry in entries:
            command = entry["hooks"][0]["command"]
            key = f"{client}/{event}/{command}"
            matches = [group for group in groups if any(
                item.get("command") == command for item in group.get("hooks", []))]
            legacy = dict(entry, matcher=entry.get("matcher", "").removesuffix("|apply_patch"))
            if not matches:
                groups.append(entry)
            elif len(matches) == 1 and matches[0] == entry:
                pass
            elif len(matches) == 1 and (
                    tracked.get(key) == digest(encode(matches[0])) or
                    (command.endswith("hook-pre-edit.sh") and matches[0] == legacy)):
                groups[groups.index(matches[0])] = entry
            else:
                conflicts.append(f"{name} (custom hook {command})")
                continue
            tracked[key] = digest(encode(entry))
    return read(name) if original == encode(settings) else encode(settings)


def local_branch(name):
    return bool(name) and subprocess.run(
        ["git", "show-ref", "--verify", "--quiet", "refs/heads/" + name]).returncode == 0


def default_branch():
    origin = subprocess.run(["git", "symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"],
                            capture_output=True, text=True).stdout.strip().removeprefix("origin/")
    for name in (origin, "main", "master"):
        if local_branch(name):
            return name
    return subprocess.check_output(["git", "branch", "--show-current"], text=True).strip() or "main"


def doctor(targets, state):
    errors = []
    print("Revision:", state.get("revision", "unknown"))
    config = document(WORKFLOW)
    branch = config.get("project", {}).get("defaultBranch", "main")
    if not local_branch(branch):
        errors.append("Missing local default branch " + branch)
    roles = config.get("orchestration", {}).get("roles", {})
    if not roles:
        errors.append("Missing workflow roles")
    for tool in ["git", "jq", "node", *targets]:
        if not shutil.which(tool):
            errors.append("Missing executable " + tool)
    for role, routing in roles.items():
        if routing.get("enabled") is False:
            continue
        if routing.get("provider", targets[0]) not in targets:
            errors.append("Check provider for " + role)
        if routing.get("agentFile") and not path(routing["agentFile"]).is_file():
            errors.append("Missing persona for " + role)
    for name, expected in state.get("files", {}).items():
        if any(name.startswith(f".{c}/") for c in HOOKS if c not in targets):
            continue
        data = read(name)
        if data is None:
            errors.append("Missing " + name)
        elif digest(data) != expected:
            print("Customized", name)
    for script in ("verify.sh", "worktree-up.sh", "worktree-down.sh", "afk-loop.sh"):
        if not os.access(path(".agents/scripts/" + script), os.X_OK):
            errors.append("Missing or non-executable " + script)
    for client in targets:
        if merged_hooks(client, document(".agents/scripts/hooks.json"), dict(state.get("hooks", {})), errors) != read(HOOKS[client]):
            errors.append("Incomplete hooks for " + client)
    for error in errors:
        print("Issue:", error)
    print(f"Doctor: {len(errors)} issue(s)")
    return int(bool(errors))


def defaults(template, provider):
    config = json.loads(re.sub(r"\{\{\w+\}\}", "", template.read_text()))
    config["project"].update(name=Path.cwd().name, stack=["unknown"], defaultBranch=default_branch())
    clone = config["sandbox"]["cloneState"]
    clone["postgres"]["enabled"] = False
    clone["dockerVolumes"] = []
    clone["copyPaths"] = []
    if provider != "claude":
        model = {"codex": "gpt-5", "gemini": "auto"}.get(provider, "default")
        for role in config["orchestration"]["roles"].values():
            if "provider" in role:
                role.update(provider=provider, model=model)
    return encode(config)


def distribution(source, targets):
    basic = source / "skills/basic"
    templates = basic / "aw-init-agents/templates"
    for required in ["aw-update-agents/scripts/installation.py", "aw-implement/scripts/afk-loop.sh",
                     "aw-doctor/SKILL.md", "orchestrate-work/SKILL.md"]:
        if not (basic / required).is_file():
            raise ValueError(f"Incomplete source: {required}")
    roots = {".agents/skills"} | {f".{c}/skills" for c in targets if c != "codex"}
    for skill in sorted((source / "skills").glob("*/*/SKILL.md")):
        for file in sorted(skill.parent.rglob("*")):
            if not file.is_file() or "__pycache__" in file.parts or file.suffix == ".pyc":
                continue
            if not file.resolve().is_relative_to(source):
                raise ValueError(f"External template {file}")
            data = file.read_bytes()
            for root in sorted(roots):
                yield f"{root}/{file.relative_to(skill.parent.parent)}", data
            if file.parent == skill.parent / "scripts" or file.parent == templates / "hooks":
                yield f".agents/scripts/{file.name}", data
            if file.parent in (templates / "rules", templates / "agents"):
                yield f".agents/{file.relative_to(templates)}", data
                if "claude" in targets and file.parent.name == "agents":
                    yield f".claude/agents/{file.name}", data
    yield WORKFLOW, defaults(templates / "workflow.json.tpl", targets[0])
    instructions = (templates / "AGENTS.md.tpl").read_text()
    for key, value in {"PROJECT_NAME": Path.cwd().name, "VERTICAL_ROOTS": "project modules",
                       "SPECS_DIR": ".agents/specs", "TICKETS_DIR": ".agents/tickets"}.items():
        instructions = instructions.replace("{{" + key + "}}", value)
    for name in sorted({"AGENTS.md" if c not in ("gemini", "claude") else c.upper() + ".md"
                        for c in targets}):
        yield name, instructions.encode()


def legacy_hashes():
    hashes = {}
    for key, values in json.loads(Path(__file__).with_name("legacy.json").read_bytes()).items():
        for root in (".agents", ".claude", ".gemini", ".cursor", ".devin"):
            hashes[f"{root}/skills/{key}"] = values
        file = Path(key)
        if file.parent.name in ("hooks", "scripts"):
            hashes[f".agents/scripts/{file.name}"] = values
        if file.parent.name == "agents":
            for root in (".agents", ".claude"):
                hashes[f"{root}/agents/{file.name}"] = values
    return hashes


def install(args, targets, state, source):
    legacy = legacy_hashes() if not state and not args.hooks else {}
    changes = {}
    hashes = dict(state.get("files", {}))
    report = {"Added": [], "Updated": [], "Preserved": [], "Skipped": [], "Unchanged": []}
    protected = {WORKFLOW, "AGENTS.md", "GEMINI.md", "CLAUDE.md",
                 *(".agents/scripts/" + s for s in ("verify.sh", "worktree-up.sh", "worktree-down.sh"))}

    def plan(name, data, managed=False):
        if managed and Path(name).resolve() != Path.cwd() / name:
            report["Skipped"].append(name + " (symbolic link)")
            return
        old = read(name)
        if managed:
            if old is not None and name in protected:
                report["Preserved"].append(name)
                return
            if old is not None and old != data and digest(old) not in (hashes.get(name), *legacy.get(name, ())):
                report["Skipped"].append(name + " (local or untracked changes)")
                return
            if name not in protected:
                hashes[name] = digest(data)
        mode = path(name).stat().st_mode & 0o777 if old is not None else 0o644
        desired = mode | 0o111 if name.endswith((".sh", ".py", ".mjs")) else mode
        if data == old and mode == desired:
            report["Unchanged"].append(name)
            return
        report["Added" if old is None else "Updated"].append(name)
        changes[name] = data, desired

    document(WORKFLOW)
    if args.hooks:
        payload = document(".agents/scripts/hooks.json")
    else:
        items = dict(distribution(source, targets))
        payload = json.loads(items[".agents/scripts/hooks.json"])
        for name, data in items.items():
            plan(name, data, managed=True)
        revision = digest(encode({key: digest(data) for key, data in items.items() if key not in protected}))
        print("Source revision:", revision)
    tracked = dict(state.get("hooks", {}))
    for client in targets:
        plan(HOOKS[client], merged_hooks(client, payload, tracked, report["Skipped"]))
    if not args.hooks:
        plan(MANIFEST, encode(dict(targets=targets, revision=revision, files=hashes, hooks=tracked)))
    if args.dry_run:
        print("Preview only")
    elif changes:
        apply(changes)
    for kind, prefix, suffix in (("skills", ".agents/skills/", "/SKILL.md"),
                                  ("agents", ".agents/agents/", ".md")):
        for action in ("Added", "Updated"):
            names = sorted({name[len(prefix):].split("/")[0].removesuffix(".md")
                            for name in report[action] if name.startswith(prefix)
                            and (action == "Updated" or name.endswith(suffix))})
            if names:
                print(f"{action} {kind}:", ", ".join(names))
    for category, files in report.items():
        print(f"{category}: {len(files)}")
        if category != "Unchanged":
            for name in files:
                print(" ", name)


def main():
    cli = argparse.ArgumentParser()
    selection = cli.add_mutually_exclusive_group()
    selection.add_argument("--only")
    selection.add_argument("--all", action="store_true")
    cli.add_argument("--source", type=Path)
    actions = cli.add_mutually_exclusive_group()
    for action in ("rollback", "doctor", "dry-run", "hooks"):
        actions.add_argument("--" + action, action="store_true")
    args = cli.parse_args()
    if args.rollback:
        return undo()
    state = document(MANIFEST)
    targets = select(args, state)
    if args.doctor:
        return doctor(targets, state)
    if args.hooks or args.source:
        return install(args, targets, state, args.source.resolve() if args.source else None)
    with tempfile.TemporaryDirectory() as temp:
        subprocess.run(["git", "clone", "--quiet", "--depth=1", "--branch", "main", REMOTE, temp],
                       check=True, stdin=subprocess.DEVNULL)
        return install(args, targets, state, Path(temp).resolve())


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, TypeError, AttributeError, subprocess.CalledProcessError) as error:
        sys.exit(f"Installation error: {error}")
