# Keep secrets out of Git

Never commit credentials, production environment files, signing keys, store keys, provisioning profiles, user data, database exports, private server code or private website code to a public-intended repository. Public SDK server adapters are allowed; our hosted service implementation is not.

Store secrets in the OS keychain, a secret manager, CI secret storage or ignored local files. Examples must use obvious placeholders. Public API addresses and public verification keys can be source code; secret signing keys cannot.

Run `python3 scripts/setup_git.py` after cloning. Commit hooks inspect staged filenames and run Gitleaks. Push hooks scan every reachable branch and tag. Missing tools or scanner errors block the operation. Scanner output redacts detected values. Do not use `--no-verify`, disable hooks, add baselines, add `gitleaks:allow` bypasses, or weaken the scanner to make a check pass. Resolve the finding instead; any genuine exception needs explicit review.

The GitHub workflow repeats a history scan using a pinned, checksum-verified Gitleaks release. When repositories are hosted, require that check, protect the default branch, enable GitHub secret scanning/push protection where available, and assign owners to security configuration. A workflow file alone does not enable branch protection.

Hooks are bypassable, Git does not install hooks automatically on clone, and no detector recognizes every possible secret. These controls reduce risk; they cannot guarantee that arbitrary committed data contains no secret. Review every public diff. If a real secret reaches Git, revoke or rotate it first, then remove it from history and check other copies. Deleting the latest file is not enough.

Do not post real credentials or player data in issues, pull requests or scan reports.

Report a security problem to hello@controller.plus with "Security" in the subject. Say what you found and how to reproduce it; please give us a reasonable time to fix it before you publish it. The same address is in https://controller.plus/.well-known/security.txt.
