#!/usr/bin/env python3
"""Build a standalone companion from this repository. Downloads only official Node runtime archives."""
from pathlib import Path
import argparse,hashlib,json,os,platform,shutil,subprocess,tarfile,urllib.request,zipfile
ROOT=Path(__file__).resolve().parents[1]
VERSION=json.loads((ROOT/'package.json').read_text())['version']
FAMILY='darwin'
NODE_VERSION='22.23.4'
TARGETS={'darwin-arm64':('darwin','arm64'),'darwin-x64':('darwin','x64'),'linux-x64':('linux','x64'),'linux-arm64':('linux','arm64'),'win-x64':('win','x64')}
parser=argparse.ArgumentParser();parser.add_argument('--target',choices=TARGETS);parser.add_argument('--no-download',action='store_true');parser.add_argument('--channel',choices=['direct','steam'],default='direct');parser.add_argument('--official',action='store_true',help='The downloads from controller.plus: only these may send usage data (self-builds never do).');parser.add_argument('--output-dir',type=Path);parser.add_argument('--test-version');args=parser.parse_args()
if args.test_version:
 if os.environ.get('CONTROLLER_PLUS_UPDATE_TEST')!='1' or not args.output_dir:raise SystemExit('--test-version needs CONTROLLER_PLUS_UPDATE_TEST=1 and a separate --output-dir.')
 VERSION=args.test_version
host_os={'Darwin':'darwin','Linux':'linux','Windows':'win'}[platform.system()]
host_arch='arm64' if platform.machine().lower() in ['arm64','aarch64'] else 'x64'
target=args.target or FAMILY+'-'+host_arch
if target not in TARGETS or TARGETS[target][0]!=FAMILY:raise SystemExit('Choose a target for this repository: '+FAMILY)
build=ROOT/'build'/'package'/target;build.mkdir(parents=True,exist_ok=True)
cache=Path(os.environ.get('CONTROLLER_PLUS_NODE_CACHE_DIR',str(ROOT/'build'/'node-cache')));cache.mkdir(parents=True,exist_ok=True)
if shutil.disk_usage(ROOT).free<4*1024**3:raise SystemExit('Less than 4 GiB free; stop before packaging.')
def run(command,**kw):subprocess.run([str(x) for x in command],check=True,**kw)
def fetch(url,file):
 if args.no_download:raise RuntimeError('Missing cached runtime. Downloads disabled: '+file.name)
 request=urllib.request.Request(url,headers={'User-Agent':'controller-plus-local-builder/0.1'})
 with urllib.request.urlopen(request,timeout=60) as response,file.with_suffix(file.suffix+'.part').open('wb') as output:shutil.copyfileobj(response,output)
 file.with_suffix(file.suffix+'.part').replace(file)
checks=cache/('SHASUMS256-v'+NODE_VERSION+'.txt')
if not checks.exists():fetch('https://nodejs.org/dist/v'+NODE_VERSION+'/SHASUMS256.txt',checks)
hashes={line.split()[1]:line.split()[0] for line in checks.read_text().splitlines() if len(line.split())==2}
def node_runtime(kind):
 os_name,arch=TARGETS[kind];base='node-v'+NODE_VERSION+'-'+os_name+'-'+arch;filename=base+('.zip' if os_name=='win' else '.tar.gz' if os_name=='darwin' else '.tar.xz');archive=cache/filename
 if not archive.exists():print('Downloading official Node runtime:',filename,flush=True);fetch('https://nodejs.org/dist/v'+NODE_VERSION+'/'+filename,archive)
 digest=hashlib.file_digest(archive.open('rb'),'sha256').hexdigest()
 if hashes.get(filename)!=digest:raise RuntimeError('Node archive checksum mismatch: '+filename)
 output=cache/base;output.mkdir(exist_ok=True);node=output/('node.exe' if os_name=='win' else 'node')
 if not node.exists():
  if os_name=='win':
   with zipfile.ZipFile(archive) as z:
    node.write_bytes(z.read(base+'/node.exe'));(output/'LICENSE').write_bytes(z.read(base+'/LICENSE'))
  else:
   with tarfile.open(archive) as t:
    node.write_bytes(t.extractfile(base+'/bin/node').read());(output/'LICENSE').write_bytes(t.extractfile(base+'/LICENSE').read())
  node.chmod(0o755)
 return node,output/'LICENSE'
host_key=host_os+'-'+host_arch
host_node,_=node_runtime(host_key)
base_node,node_license=node_runtime(target)
version=subprocess.check_output([str(host_node),'--version'],text=True).strip()
if version!='v'+NODE_VERSION:raise RuntimeError('Wrong Node version for SEA preparation.')
esbuild=ROOT/'node_modules/esbuild/package.json';postject=ROOT/'node_modules/postject/dist/cli.js'
if not esbuild.exists() or not postject.exists():raise RuntimeError('Run npm install in this repository before building.')
helper=build/('controller-input-helper.exe' if FAMILY=='win' else 'controller-input-helper')
if FAMILY=='darwin':
 arch='arm64' if target.endswith('arm64') else 'x86_64';run(['xcrun','swiftc','-parse-as-library','-swift-version','6','-target',arch+'-apple-macos15.0','-O',ROOT/'Sources/InputHelper.swift','-o',helper])
elif FAMILY=='linux':
 arch='aarch64' if target.endswith('arm64') else 'x86_64';run(['zig','cc','-target',arch+'-linux-musl','-O2','-Wall','-Wextra',ROOT/'src/input_helper.c','-o',helper])
else:run(['zig','cc','-target','x86_64-windows-gnu','-O2','-Wall','-Wextra','-municode',ROOT/'src/input_helper.c','-luser32','-o',helper])
bundle=build/'main.cjs'
run([host_node,ROOT/'scripts/bundle-runtime.cjs',ROOT/'runtime/main.mjs',bundle])
assets={}
for folder in ['web','sdk/web','sdk/src','sdk/assets','sdk/vendor','sdk/examples/games']:
 for file in (ROOT/'runtime'/folder).rglob('*'):
  if file.is_file() and not any(part.startswith('.') for part in file.relative_to(ROOT/'runtime').parts):assets[str(file.relative_to(ROOT/'runtime')).replace(os.sep,'/')]=str(file)
assets['native/helper'+('.exe' if FAMILY=='win' else '')]=str(helper)
# Peer links for phones on other networks: the addon built from source by scripts/build_peer.py.
peer=ROOT/'build'/'peer'/target/'peer.node'
if peer.exists():assets['native/peer.node']=str(peer)
else:print('Note: no peer addon for '+target+' (scripts/build_peer.py); remote phones will use the relay only.',flush=True)
manifest={'version':VERSION,'platform':target,'target':target,'channel':args.channel,'official':bool(args.official),'files':{key:hashlib.sha256(Path(file).read_bytes()).hexdigest() for key,file in assets.items()}}
manifest_file=build/'manifest.json';manifest_file.write_text(json.dumps(manifest,separators=(',',':')));assets['manifest']=str(manifest_file)
config={'main':str(bundle),'output':str(build/'app.blob'),'disableExperimentalSEAWarning':True,'useSnapshot':False,'useCodeCache':False,'execArgvExtension':'none','assets':assets}
config_file=build/'sea-config.json';config_file.write_text(json.dumps(config,indent=2));run([host_node,'--experimental-sea-config',config_file])
dist=args.output_dir or ROOT/'dist'/target;dist.mkdir(parents=True,exist_ok=True);executable=dist/('controller-plus.exe' if FAMILY=='win' else 'controller-plus');shutil.copy2(base_node,executable)
if FAMILY=='darwin':run(['codesign','--remove-signature',executable])
if FAMILY=='win':
 import struct
 data=bytearray(executable.read_bytes());pe=struct.unpack_from('<I',data,0x3c)[0];optional=pe+24
 if data[pe:pe+4]!=b'PE\0\0' or struct.unpack_from('<H',data,optional)[0]!=0x20b:raise RuntimeError('Unexpected Windows runtime format.')
 certificate=optional+112+4*8;offset,size=struct.unpack_from('<II',data,certificate);struct.pack_into('<II',data,certificate,0,0)
 if offset and offset+size==len(data):data=data[:offset]
 executable.write_bytes(data)

command=[host_node,postject,executable,'NODE_SEA_BLOB',build/'app.blob','--sentinel-fuse','NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2']
if FAMILY=='darwin':command+=['--macho-segment-name','NODE_SEA']
run(command)
executable.chmod(0o755)
if FAMILY=='darwin':run(['codesign','--force','--sign','-',executable])
shutil.copy2(ROOT/'LICENSE.md',dist/'LICENSE.md');shutil.copy2(node_license,dist/'NODE-LICENSE.txt')
notices=[]
for package in (ROOT/'node_modules').glob('*'):
 candidates=list(package.glob('*')) if package.name.startswith('@') else [package]
 for candidate in candidates:
  if not candidate.is_dir():continue
  for name in ['LICENSE','LICENSE.md','LICENSE.txt','license','license.md']:
   file=candidate/name
   if file.is_file():notices.append(candidate.name+'\n'+file.read_text(errors='replace'));break
for folder in [ROOT/'runtime/sdk/vendor',ROOT/'runtime/sdk/assets',ROOT/'third-party']:
 if folder.exists():
  for file in folder.rglob('*'):
   if file.is_file() and file.suffix.lower() in ['.txt','.md'] and ('license' in file.name.lower() or 'ofl' in file.name.lower()):notices.append(str(file.relative_to(ROOT))+'\n'+file.read_text(errors='replace'))
sdk_license=ROOT/'runtime/sdk/LICENSE.md'
if sdk_license.exists():notices.append('Included Controller+ SDK terms\n'+sdk_license.read_text())
(dist/'THIRD-PARTY-NOTICES.txt').write_text('\n\n'.join(notices))
(dist/'README.txt').write_text('Controller+ local preview\n\nRun controller-plus to open the companion. No separately installed Node runtime is needed.\nNative gamepad availability depends on the platform backend and permissions.\nmacOS: gamepad mode needs an app signed with a provisioning profile that grants Apple\'s virtual HID entitlement (scripts/build_app.py).\nWindows: vJoy DirectInput or an optional legacy ViGEm client; driver is external and Windows runtime validation is still required.\nLinux: /dev/uinput permissions are required.\nThese builds are local previews, not store-approved or release-signed installers.\n\nUse --self-test for a packaged asset/helper check. Use --headless --json for local integration testing.\n')
report={'target':target,'version':VERSION,'channel':args.channel,'node':NODE_VERSION,'file':executable.name,'sha256':hashlib.file_digest(executable.open('rb'),'sha256').hexdigest(),'bytes':executable.stat().st_size,'signing':'ad-hoc local' if FAMILY=='darwin' else 'unsigned local','official':bool(args.official),'runtimeTest':'pending'}
(dist/'build.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(report),flush=True)
