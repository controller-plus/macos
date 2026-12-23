#!/usr/bin/env python3
import json
from pathlib import Path
import subprocess,plistlib,shutil,sys,os
os.umask(0o022) # everyone on this Mac may read and run the app, whatever the building shell allows
root=Path(__file__).resolve().parents[1]
target=sys.argv[1] if len(sys.argv)>1 else 'darwin-arm64'
arch='arm64' if target.endswith('arm64') else 'x86_64'
dist=Path(sys.argv[2]).resolve() if len(sys.argv)>2 else root/'dist'/target
core=dist/'controller-plus'
if not core.exists():raise SystemExit('Build the standalone core first with scripts/build.py.')
app=dist/'Controller+.app';mac=app/'Contents/MacOS';resources=app/'Contents/Resources';mac.mkdir(parents=True,exist_ok=True);resources.mkdir(parents=True,exist_ok=True)
# One executable: the app window, and with --input-helper the input helper (see InputHelper.swift).
subprocess.run(['xcrun','swiftc','-parse-as-library','-swift-version','6','-D','APP_BUNDLE','-target',arch+'-apple-macos15.0','-O',str(root/'Sources/DesktopApp.swift'),str(root/'Sources/InputHelper.swift'),'-o',str(mac/'controller-plus')],check=True)
(mac/'controller-input-helper').unlink(missing_ok=True)
shutil.copy2(core,resources/'controller-plus-core')
shutil.copy2(dist/'build.json',resources/'build.json')
# The peer-link addon sits next to the core and is signed with the app, so the hardened runtime's
# library validation accepts it (see runtime/main.mjs).
peer=root/'build'/'peer'/target/'peer.node'
(resources/'peer.node').unlink(missing_ok=True)
if peer.exists():shutil.copy2(peer,resources/'peer.node')
# Self-builders signing with their own Apple team set CONTROLLER_PLUS_MAC_BUNDLE_ID to an App ID they own.
bundle_id=os.environ.get('CONTROLLER_PLUS_MAC_BUNDLE_ID','desktop.controller.plus')
info={'CFBundleIdentifier':bundle_id,'CFBundleName':'Controller+','CFBundleDisplayName':'Controller+','CFBundleExecutable':'controller-plus','CFBundlePackageType':'APPL','CFBundleShortVersionString':json.loads((resources/'build.json').read_text())['version'],'CFBundleVersion':json.loads((resources/'build.json').read_text())['version'],'LSMinimumSystemVersion':'15.0','NSHighResolutionCapable':True,'NSLocalNetworkUsageDescription':'Connect phones to this computer using the pairing QR.','NSAppTransportSecurity':{'NSAllowsLocalNetworking':True}}
icon=root/'Resources/AppIcon.icns'
if os.environ.get('CONTROLLER_PLUS_MAC_PREVIEW') == '1':
 info['ControllerPlusLocalPreview'] = True
 info['CFBundleDisplayName'] = 'Controller+ Preview'
if icon.exists():shutil.copy2(icon,resources/'AppIcon.icns');info['CFBundleIconFile']='AppIcon'
(app/'Contents/Info.plist').write_bytes(plistlib.dumps(info))
# Virtual gamepads need com.apple.developer.hid.virtual.device, which macOS only honours for code signed
# with a provisioning profile that grants it. Set both variables to build that way (a development profile
# works on the Macs it lists). With only CONTROLLER_PLUS_MAC_IDENTITY the build is signed with that
# certificate and offers game keys; with neither it is ad-hoc signed and offers game keys.
identity=os.environ.get('CONTROLLER_PLUS_MAC_IDENTITY');profile=os.environ.get('CONTROLLER_PLUS_MAC_PROFILE')
if identity and profile:
 granted=plistlib.loads(subprocess.check_output(['security','cms','-D','-i',profile]))['Entitlements']
 if str(granted.get('com.apple.application-identifier','')).split('.',1)[-1]!=bundle_id:raise SystemExit('The provisioning profile is not for '+bundle_id+'.')
 shutil.copy2(profile,app/'Contents/embedded.provisionprofile');(app/'Contents/embedded.provisionprofile').chmod(0o644)
 work=root/'build';work.mkdir(exist_ok=True)
 helper_ent={k:granted[k] for k in ('com.apple.application-identifier','com.apple.developer.team-identifier')}
 if granted.get('com.apple.developer.hid.virtual.device'):helper_ent['com.apple.developer.hid.virtual.device']=True
 (work/'helper.entitlements').write_bytes(plistlib.dumps(helper_ent))
 (work/'core.entitlements').write_bytes(plistlib.dumps({'com.apple.security.cs.allow-jit':True,'com.apple.security.cs.allow-unsigned-executable-memory':True}))
 sign=['codesign','--force','--options','runtime','--timestamp' if os.environ.get('CONTROLLER_PLUS_MAC_TIMESTAMP') else '--timestamp=none','--sign',identity]
 if (resources/'peer.node').exists():subprocess.run(sign+[str(resources/'peer.node')],check=True)
 subprocess.run(sign+['--entitlements',str(work/'core.entitlements'),str(resources/'controller-plus-core')],check=True)
 subprocess.run(sign+['--entitlements',str(work/'helper.entitlements'),str(app)],check=True)
elif identity:
 # A certificate without the profile: no virtual gamepads (game keys only), but a stable signature,
 # so macOS keeps the app's permissions and firewall approval across rebuilds and updates. An ad-hoc
 # build is a new app to macOS every time: another "Controller+" row in Privacy & Security.
 (app/'Contents/embedded.provisionprofile').unlink(missing_ok=True)
 work=root/'build';work.mkdir(exist_ok=True)
 (work/'core.entitlements').write_bytes(plistlib.dumps({'com.apple.security.cs.allow-jit':True,'com.apple.security.cs.allow-unsigned-executable-memory':True}))
 sign=['codesign','--force','--options','runtime','--timestamp' if os.environ.get('CONTROLLER_PLUS_MAC_TIMESTAMP') else '--timestamp=none','--sign',identity]
 if (resources/'peer.node').exists():subprocess.run(sign+[str(resources/'peer.node')],check=True)
 subprocess.run(sign+['--entitlements',str(work/'core.entitlements'),str(resources/'controller-plus-core')],check=True)
 subprocess.run(sign+[str(app)],check=True)
else:
 (app/'Contents/embedded.provisionprofile').unlink(missing_ok=True)
 subprocess.run(['codesign','--force','--sign','-',str(app)],check=True)
print(app)
