#!/usr/bin/env python3
"""Refresh this checkout's licensed SDK snapshot from an explicit SDK checkout.
Uses the desktop runtime snapshot's source list; never changes package versions.
"""
from pathlib import Path
import argparse, re, shutil
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('sdk', type=Path)
args = parser.parse_args()
source = args.sdk.resolve()
target = Path(__file__).resolve().parents[1] / 'runtime/sdk'
if not (source / 'web/gamepad-paint.mjs').is_file():
    parser.error('Choose a Controller+ SDK checkout.')
for folder in ['src', 'web', 'assets', 'vendor']:
    shutil.copytree(source / folder, target / folder, dirs_exist_ok=True)
for file in ['examples/games/render.mjs', 'adapters/node-peer.mjs', 'testing/compatibility/look-settings-replay.mjs', 'testing/paint-feedback.mjs', 'testing/body-glow.mjs', 'LICENSE.md']:
    (target / file).parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source / file, target / file)
# The desktop-served controller page carries our support address; the stock SDK page has none.
page = target / 'web/controller.html'
html = page.read_text(encoding='utf-8')
html = re.sub(r'<meta\b[^>]*\bname\s*=\s*["\']?controller-plus-support["\']?[^>]*>', '', html, flags=re.I)
html, count = re.subn(r'</head\s*>', '<meta name="controller-plus-support" content="hello@controller.plus"></head>', html, count=1, flags=re.I)
if count != 1:
    parser.error('web/controller.html has no head element to add the support address to.')
page.write_text(html, encoding='utf-8')
print('SDK snapshot refreshed.')
