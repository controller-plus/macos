#!/usr/bin/env python3
"""Fail-closed filename and Gitleaks checks; never print secret values."""
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path, PurePosixPath


def git(*args):
    return subprocess.check_output(["git", *args])


def forbidden(path, public):
    p = PurePosixPath(path)
    name = p.name.lower()
    parts = {part.lower() for part in p.parts}
    if name.startswith(".env") and name != ".env.example":
        return "environment file"
    if parts & {".local", ".secrets", "secrets", "credentials", ".codex", ".claude", ".agy"}:
        return "private or machine-local directory"
    if name in {"auth.json", "credentials.json", "google-services.json", "googleservice-info.plist", ".gitleaksignore"}:
        return "credential/configuration file or scanner bypass"
    if re.match(r"(?:service[-_]account|credentials)[^/]*\.json$", name):
        return "credential file"
    if re.search(r"\.(?:pem|key|p12|pfx|p8|jks|keystore|mobileprovision|provisionprofile|sqlite\d*|db|dump|har)$", name):
        return "signing material, database or traffic capture"
    if ".tfstate" in name:
        return "infrastructure state"
    if public and (parts & {"private", "production", "hosted-server", "website"} or path.startswith("docs/research/")):
        return "private project material in a public-intended repository"
    if not public and path.startswith("opensource/"):
        return "independent repository must stay outside the root history"
    return None


def main():
    mode = sys.argv[1] if len(sys.argv) == 2 else ""
    if mode not in {"staged", "history"}:
        raise SystemExit("Usage: python3 scripts/check_secrets.py staged|history")
    root = Path(git("rev-parse", "--show-toplevel").decode().strip())
    policy = json.loads((root / ".repo-policy.json").read_text())
    scanner = shutil.which("gitleaks")
    if not scanner:
        raise SystemExit("Blocked: Gitleaks is missing. Install it, then retry. Do not bypass the hook.")
    if mode == "staged":
        names = git("diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z").decode().split("\0")
    else:
        names = []
        for line in git("rev-list", "--objects", "--all").decode().splitlines():
            if " " in line:
                names.append(line.split(" ", 1)[1])
    problems = [(name, forbidden(name, policy["public_intended"])) for name in names if name]
    problems = sorted(set((n, reason) for n, reason in problems if reason))
    # Never permit gitlinks or external-file symlinks to evade the content scan.
    for entry in git("ls-files", "--stage", "-z").decode().split("\0"):
        if not entry:
            continue
        info, name = entry.split("\t", 1)
        file_mode = info.split()[0]
        if file_mode == "160000":
            problems.append((name, "nested Git link; manage independent repos separately"))
        elif file_mode == "120000":
            target = git("show", ":" + name).decode().strip()
            try:
                (root / name).parent.joinpath(target).resolve().relative_to(root)
            except ValueError:
                problems.append((name, "symlink leaves this repository"))
    if problems:
        for name, reason in problems:
            print(f"Blocked path: {name} ({reason})", file=sys.stderr)
        raise SystemExit(1)
    if mode == "history" and not git("rev-list", "--all").strip():
        print("No committed history yet; run the staged check before committing.")
        return
    # A fresh empty ignore file prevents environment/local fingerprint baselines.
    with tempfile.TemporaryDirectory(prefix="controller-secret-check-") as temp:
        ignore = Path(temp) / "empty-ignore"
        ignore.write_text("")
        args = [scanner, "git", "--redact=100", "--no-banner", "--no-color",
                "--ignore-gitleaks-allow", "--gitleaks-ignore-path", str(ignore),
                "--config", str(root / ".gitleaks.toml"), "--max-archive-depth", "2"]
        args += ["--pre-commit", "--staged"] if mode == "staged" else ["--log-opts=--all"]
        args.append(str(root))
        raise SystemExit(subprocess.run(args, cwd=root).returncode)


if __name__ == "__main__":
    main()
