#!/usr/bin/env python3
"""Build the WebRTC peer-link addon for this desktop app from source.

The addon is node-datachannel's N-API wrapper (src/cpp) over libdatachannel, with Mbed TLS for
DTLS. Every input is a pinned source archive checked against its published digest before use;
no prebuilt binary is downloaded and node-datachannel's install script never runs. Media and
WebSocket support are compiled out: the desktop only needs data channels.

Output: build/peer/<target>/peer.node (ad-hoc signed) and build/peer/<target>/peer.json.
Usage: python3 scripts/build_peer.py [--target darwin-arm64|darwin-x64] [--no-download] [--smoke]
Requires Xcode command line tools, CMake and Ninja.
"""
from pathlib import Path
import argparse, base64, hashlib, json, os, platform, shutil, subprocess, tarfile, urllib.request

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "build" / "peer"
DOWNLOADS = WORK / "downloads"
SRC = WORK / "src"
NODE_VERSION = "22.23.4"
MACOS_TARGET = "11.0"

# Checked 2026-11-04. node-datachannel 0.33.6 pins libdatachannel v0.24.6; the dependency
# commits are the gitlinks in that tag (the same archives the iOS app builds from).
SOURCES = {
    "node-datachannel": ("https://registry.npmjs.org/node-datachannel/-/node-datachannel-0.33.6.tgz",
                         "sha512-n7RzImzysrOVFx/lXfkQQ4fL0wsuPXBFc8KM69V29iyIor/UX7Ej+edzNGWJm+3mApZG9nkLi7FsGAZhQCDA4w==", "node-datachannel-0.33.6.tgz"),
    "node-addon-api": ("https://registry.npmjs.org/node-addon-api/-/node-addon-api-7.1.1.tgz",
                       "sha512-5m3bsyrjFWE1xf7nz7YXdN4udnVtXK6/Yfgn5qnahL6bCkf2yKt4k3nuTKAtT4r3IG8JNR2ncsIMdZuAzJjHQQ==", "node-addon-api-7.1.1.tgz"),
    "libdatachannel": ("https://codeload.github.com/paullouisageneau/libdatachannel/tar.gz/refs/tags/v0.24.6",
                       "22a66aebebd8dae561d8e5181da96f2fcc203e067c5b2186c07b39af913464c0", "libdatachannel-v0.24.6.tar.gz"),
    "libjuice": ("https://codeload.github.com/paullouisageneau/libjuice/tar.gz/b89c792e3612faf2f12cf35bcc56857313a06be3",
                 "713b22174e8cb2e06538fa9bac2650bda21b83c86f5128813ab4dcf8f5bea9ed", "libjuice-b89c792e.tar.gz"),
    "usrsctp": ("https://codeload.github.com/paullouisageneau/usrsctp/tar.gz/fec583d54493f879d2ae44a743423bf8a04371ab",
                "e5c114afe73c9a0ec419fab5f5b3f63f3ce57b09b90d06ea85e63dca8aed3e7c", "usrsctp-fec583d5.tar.gz"),
    "plog": ("https://codeload.github.com/SergiusTheBest/plog/tar.gz/94899e0b926ac1b0f4750bfbd495167b4a6ae9ef",
             "92a08bce559b5f28aa88d3fd9071567414b9f43a83fe2a05a6dd14f1da536072", "plog-94899e0b.tar.gz"),
    "mbedtls": ("https://github.com/Mbed-TLS/mbedtls/releases/download/mbedtls-3.6.7/mbedtls-3.6.7.tar.bz2",
                "a7e8bcbec0e6f761b4af24f25677626b35f762f68eef79c08677a363212d11f6", "mbedtls-3.6.7.tar.bz2"),
    "node-headers": (f"https://nodejs.org/dist/v{NODE_VERSION}/node-v{NODE_VERSION}-headers.tar.gz",
                     "dc4028dc105e27e5295119dd9da076fca71d5216113e097813f0fb30f59241a5", f"node-v{NODE_VERSION}-headers.tar.gz"),
}
TARGETS = {"darwin-arm64": "arm64", "darwin-x64": "x86_64"}

parser = argparse.ArgumentParser()
parser.add_argument("--target", choices=TARGETS)
parser.add_argument("--no-download", action="store_true")
parser.add_argument("--smoke", action="store_true", help="load the addon and open a local peer link (host arch only)")
args = parser.parse_args()
host = "darwin-" + ("arm64" if platform.machine().lower() in ("arm64", "aarch64") else "x64")
target = args.target or host
if platform.system() != "Darwin":
    raise SystemExit("This script builds the macOS addon; run it on a Mac.")
for tool in ("cmake", "ninja", "xcrun", "codesign"):
    if not shutil.which(tool):
        raise SystemExit("Missing prerequisite: " + tool)


def digest_ok(path: Path, expected: str) -> bool:
    data = path.read_bytes()
    if expected.startswith("sha512-"):
        return "sha512-" + base64.b64encode(hashlib.sha512(data).digest()).decode() == expected
    return hashlib.sha256(data).hexdigest() == expected


def fetch(name: str) -> Path:
    url, expected, filename = SOURCES[name]
    archive = DOWNLOADS / filename
    if not archive.exists():
        if args.no_download:
            raise SystemExit("Missing source archive (downloads disabled): " + filename)
        DOWNLOADS.mkdir(parents=True, exist_ok=True)
        part = archive.with_suffix(archive.suffix + ".part")
        request = urllib.request.Request(url, headers={"User-Agent": "controller-plus-local-builder/0.1"})
        with urllib.request.urlopen(request, timeout=120) as response, part.open("wb") as out:
            shutil.copyfileobj(response, out)
        if not digest_ok(part, expected):
            part.unlink()
            raise SystemExit("Digest mismatch for " + filename)
        part.replace(archive)
    if not digest_ok(archive, expected):
        raise SystemExit("Digest mismatch for " + filename + " (delete it to download again)")
    return archive


def extract(name: str, destination: Path, strip: int = 1) -> Path:
    archive = fetch(name)
    expected = SOURCES[name][1]
    stamp = destination / ".source-digest"
    if stamp.exists() and stamp.read_text().strip() == expected:
        return destination
    shutil.rmtree(destination, ignore_errors=True)
    tmp = destination.with_name(destination.name + ".extracting")
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    with tarfile.open(archive) as tar:
        for member in tar.getmembers():
            parts = Path(member.name).parts[strip:]
            if not parts or member.issym() or member.islnk() or ".." in parts or Path(member.name).is_absolute():
                continue
            member.name = str(Path(*parts))
            tar.extract(member, tmp, filter="data")
    (tmp / ".source-digest").write_text(expected + "\n")
    tmp.rename(destination)
    return destination


def run(command, log: Path):
    log.parent.mkdir(parents=True, exist_ok=True)
    with log.open("w") as out:
        result = subprocess.run([str(c) for c in command], stdout=out, stderr=subprocess.STDOUT)
    if result.returncode:
        tail = log.read_text().splitlines()[-30:]
        raise SystemExit("Step failed, see " + str(log) + "\n" + "\n".join(tail))


# Sources: node-datachannel with its headers dependency, libdatachannel with its dependency
# gitlinks filled in, Mbed TLS and the Node headers.
addon = extract("node-datachannel", SRC / "node-datachannel")
extract("node-addon-api", addon / "node_modules" / "node-addon-api")
datachannel = extract("libdatachannel", SRC / "libdatachannel")
extract("libjuice", datachannel / "deps" / "libjuice")
extract("usrsctp", datachannel / "deps" / "usrsctp")
extract("plog", datachannel / "deps" / "plog")
mbedtls = extract("mbedtls", SRC / "mbedtls")
headers = extract("node-headers", SRC / "node-headers")

# node-datachannel always looks for OpenSSL; with Mbed TLS it is never used, so only look for
# it when Mbed TLS is off. This is the one change made to the upstream sources.
cmake_lists = addon / "CMakeLists.txt"
text = cmake_lists.read_text()
original = "find_package(OpenSSL REQUIRED)"
patched = "if(NOT USE_MBEDTLS)\n    find_package(OpenSSL REQUIRED)\nendif()"
if original in text and patched not in text:
    cmake_lists.write_text(text.replace(original, patched, 1))
elif patched not in text:
    raise SystemExit("Unexpected node-datachannel CMakeLists.txt; review the OpenSSL patch.")

arch = TARGETS[target]
out = WORK / target
flags = "-DMBEDTLS_THREADING_C -DMBEDTLS_THREADING_PTHREAD -DMBEDTLS_SSL_DTLS_SRTP"
common = [
    "-G", "Ninja", "-DCMAKE_BUILD_TYPE=Release",
    "-DCMAKE_OSX_ARCHITECTURES=" + arch, "-DCMAKE_OSX_DEPLOYMENT_TARGET=" + MACOS_TARGET,
    "-DCMAKE_C_COMPILER=" + subprocess.check_output(["xcrun", "--find", "clang"], text=True).strip(),
    "-DCMAKE_CXX_COMPILER=" + subprocess.check_output(["xcrun", "--find", "clang++"], text=True).strip(),
    "-DCMAKE_C_FLAGS=" + flags, "-DCMAKE_CXX_FLAGS=" + flags,
    "-DCMAKE_POSITION_INDEPENDENT_CODE=ON", "-DBUILD_SHARED_LIBS=OFF",
]
logs = out / "logs"
run(["cmake", "-S", mbedtls, "-B", out / "mbedtls", *common,
     "-DENABLE_PROGRAMS=OFF", "-DENABLE_TESTING=OFF", "-DGEN_FILES=OFF",
     "-DUSE_STATIC_MBEDTLS_LIBRARY=ON", "-DUSE_SHARED_MBEDTLS_LIBRARY=OFF"], logs / "mbedtls-configure.log")
run(["cmake", "--build", out / "mbedtls", "--parallel"], logs / "mbedtls-build.log")
lib = out / "mbedtls" / "library"
run(["cmake", "-S", addon, "-B", out / "addon", *common,
     "-DCMAKE_JS_INC=" + str(headers / "include" / "node"),
     "-DCMAKE_SHARED_LINKER_FLAGS=-undefined dynamic_lookup",
     "-DFETCHCONTENT_SOURCE_DIR_LIBDATACHANNEL=" + str(datachannel),
     "-DFETCHCONTENT_FULLY_DISCONNECTED=ON",
     "-DNO_MEDIA=ON", "-DNO_WEBSOCKET=ON", "-DNO_EXAMPLES=ON", "-DNO_TESTS=ON",
     "-DUSE_MBEDTLS=ON", "-DUSE_GNUTLS=OFF", "-DUSE_NICE=OFF", "-DUSE_NETTLE=OFF",
     "-DBUILD_SHARED_DEPS_LIBS=OFF", "-DPREFER_SYSTEM_LIB=OFF",
     "-DUSE_SYSTEM_JUICE=OFF", "-DUSE_SYSTEM_USRSCTP=OFF", "-DUSE_SYSTEM_PLOG=OFF",
     "-Dsctp_build_shared_lib=OFF", "-Dsctp_build_programs=OFF", "-Dsctp_debug=OFF",
     "-Dsctp_inet=OFF", "-Dsctp_inet6=OFF", "-Dsctp_werror=OFF",
     "-DCMAKE_DISABLE_FIND_PACKAGE_PkgConfig=ON",
     "-DMbedTLS_INCLUDE_DIR=" + str(mbedtls / "include"),
     "-DMbedTLS_LIBRARY=" + str(lib / "libmbedtls.a"),
     "-DMbedX509_LIBRARY=" + str(lib / "libmbedx509.a"),
     "-DMbedCrypto_LIBRARY=" + str(lib / "libmbedcrypto.a")], logs / "addon-configure.log")
run(["cmake", "--build", out / "addon", "--target", "node_datachannel", "--parallel"], logs / "addon-build.log")
built = next((out / "addon").rglob("node_datachannel.node"))
result = out / "peer.node"
shutil.copy2(built, result)
subprocess.run(["codesign", "--force", "--sign", "-", str(result)], check=True, stdout=subprocess.DEVNULL)
linked = subprocess.check_output(["otool", "-L", str(result)], text=True)
own = subprocess.check_output(["otool", "-D", str(result)], text=True).splitlines()[1:]
unexpected = [line.strip() for line in linked.splitlines()[1:]
              if line.strip() and line.strip().split(" (")[0] not in own
              and not line.strip().startswith(("/usr/lib/", "/System/Library/"))]
if unexpected:
    raise SystemExit("The addon links outside the system libraries: " + "; ".join(unexpected))
report = {
    "target": target,
    "file": "peer.node",
    "sha256": hashlib.sha256(result.read_bytes()).hexdigest(),
    "bytes": result.stat().st_size,
    "napi": 8,
    "sources": {name: SOURCES[name][2] for name in SOURCES},
    "tls": "Mbed TLS 3.6.7",
    "features": "data channels only (media and WebSocket compiled out)",
}
(out / "peer.json").write_text(json.dumps(report, indent=2) + "\n")
licenses = ROOT / "third-party" / "peer"
licenses.mkdir(parents=True, exist_ok=True)
for name, source in (("node-datachannel-LICENSE.txt", addon / "LICENSE"),
                     ("libdatachannel-LICENSE.txt", datachannel / "LICENSE"),
                     ("libjuice-LICENSE.txt", datachannel / "deps" / "libjuice" / "LICENSE"),
                     ("usrsctp-LICENSE.md", datachannel / "deps" / "usrsctp" / "LICENSE.md"),
                     ("plog-LICENSE.txt", datachannel / "deps" / "plog" / "LICENSE"),
                     ("mbedtls-LICENSE.txt", mbedtls / "LICENSE"),
                     ("node-addon-api-LICENSE.md", addon / "node_modules" / "node-addon-api" / "LICENSE.md")):
    if source.exists():
        shutil.copy2(source, licenses / name)
print(json.dumps(report), flush=True)

if args.smoke:
    if target != host:
        raise SystemExit("--smoke runs the addon, so it needs the host architecture.")
    subprocess.run(["node", str(ROOT / "tests" / "peer-smoke.mjs"), str(result)], check=True)
