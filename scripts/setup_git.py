#!/usr/bin/env python3
"""Install this repository's tracked hooks after a fresh clone."""
import shutil
import subprocess
from pathlib import Path

root = Path(__file__).resolve().parents[1]
if not shutil.which("gitleaks"):
    raise SystemExit("Install Gitleaks first (macOS: brew install gitleaks).")
for name in ("pre-commit", "pre-push"):
    hook = root / ".githooks" / name
    hook.chmod(hook.stat().st_mode | 0o111)
subprocess.run(["git", "config", "--local", "core.hooksPath", ".githooks"], cwd=root, check=True)
print("Tracked commit and push hooks enabled for this repository.")
