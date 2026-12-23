import { openUsage, usageEndpoint, usageTestTiming, downloadVisitor, officialBuild } from "./usage.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import * as sea from "node:sea";
import { fileURLToPath } from "node:url";
import { updateSource } from "./update-network.mjs";
import brand from "./brand.json" with { type: "json" };
import { createUpdater } from "./updates.mjs";
import { localIdentity, stateDirectory } from "./identity.mjs";
import { openPairings } from "./pairings.mjs";
import { openDecks } from "./decks.mjs";
import { openPresets } from "./presets.mjs";
import { openProfiles } from "./profiles.mjs";
import { openGameLinks } from "./game-links.mjs";
import { ownAppIds } from "./apps.mjs";
import { createCompanion } from "./bridge.mjs";
import { createRemote, openRelayIdentity, openRelayChoice } from "./remote.mjs";
import { createJoinCode } from "./join-code.mjs";
import { nodePeerConnection } from "./sdk/adapters/node-peer.mjs";
import { findOjd, createOjdGamepads } from "./ojd.mjs";
import { XBOX_DRIVER_ASSET, XBOX_DRIVER_FILE } from "./windows-driver.mjs";
import { openLanguagePreference, preferredSystemLanguage, nativeMessages } from "./ui-language.mjs";
import { openPhoneSettings } from "./phone-settings.mjs";
import { createJoinAttention } from "./web/join-queue.mjs";
async function main() {
  const isSea = sea.isSea(),
    runtimeRoot = isSea ? null : path.dirname(fileURLToPath(import.meta.url));
  let directory;
  const manifest = isSea ? JSON.parse(sea.getAsset("manifest", "utf8")) : null;
  async function asset(key) {
    if (isSea) {
      if (!manifest.files[key])
        throw Object.assign(new Error("Missing asset"), { code: "ENOENT" });
      return Buffer.from(sea.getAsset(key));
    }
    if (process.platform === "win32" && key === XBOX_DRIVER_ASSET)
      return fs.readFile(path.resolve(runtimeRoot, "../third-party/vigembus", XBOX_DRIVER_FILE));
    const real = await fs.realpath(path.join(runtimeRoot, key));
    if (!real.startsWith(runtimeRoot + path.sep))
      throw new Error("Invalid path");
    return fs.readFile(real);
  }
  let helper;
  // A macOS app bundle names its own signed helper: the virtual-gamepad entitlement only applies
  // to code signed inside the bundle with its provisioning profile, never to an extracted copy.
  const namedHelper = process.env.CONTROLLER_PLUS_INPUT_HELPER,
    namedArgs = (process.env.CONTROLLER_PLUS_INPUT_HELPER_ARGS || "")
      .split(" ")
      .filter(Boolean);
  if (namedHelper && (await fs.stat(namedHelper).catch(() => null))?.isFile())
    helper = namedHelper;
  else if (isSea) {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), "controller-plus-"));
    await fs.chmod(directory, 0o700);
    const key = "native/helper" + (process.platform === "win32" ? ".exe" : "");
    const bytes = await asset(key),
      hash = crypto.createHash("sha256").update(bytes).digest("hex");
    if (hash !== manifest.files[key])
      throw new Error("Native helper integrity check failed.");
    helper = path.join(directory, path.basename(key));
    await fs.writeFile(helper, bytes, { mode: 0o700, flag: "wx" });
  } else
    helper = path.resolve(
        runtimeRoot,
        "../build/controller-input-helper" +
          (process.platform === "win32" ? ".exe" : ""),
      );
  if (process.argv.includes("--self-test")) {
    if (manifest)
      for (const [key, expected] of Object.entries(manifest.files)) {
        const bytes = await asset(key);
        if (
          crypto.createHash("sha256").update(bytes).digest("hex") !== expected
        )
          throw new Error("Packaged asset integrity check failed: " + key);
      }
    const result = JSON.parse(
      execFileSync(helper, [...namedArgs, "--self-test"], {
        encoding: "utf8",
      }).trim(),
    );
    if (!result.ok) throw new Error("Native helper self-test failed.");
    console.log(
      JSON.stringify({
        type: "self-test",
        ok: true,
        platform: process.platform,
        assets: manifest ? Object.keys(manifest.files).length : null,
      }),
    );
    if (directory) await fs.rm(directory, { recursive: true, force: true });
    return;
  }
  const helperArgs = [
    ...namedArgs,
    ...(process.env.CONTROLLER_PLUS_VJOY_DLL
      ? ["--vjoy-dll", process.env.CONTROLLER_PLUS_VJOY_DLL]
      : []),
  ];
  // Peer links (WebRTC) for phones on other networks. The addon is built from source with the app
  // (scripts/build_peer.py): next to the core in an app bundle, where it is signed with the app;
  // inside a standalone build, checked against the manifest and extracted like the helper; in a
  // source checkout, from build/peer. Without it, remote phones still connect through the relay.
  async function peerConnection() {
    let file = process.env.CONTROLLER_PLUS_PEER_ADDON || "";
    const bundled = path.join(path.dirname(process.execPath), "peer.node");
    if (!file && isSea && (await fs.stat(bundled).catch(() => null))?.isFile()) file = bundled;
    else if (!file && isSea && manifest.files["native/peer.node"]) {
      const bytes = await asset("native/peer.node");
      if (crypto.createHash("sha256").update(bytes).digest("hex") !== manifest.files["native/peer.node"])
        throw new Error("Peer addon integrity check failed.");
      if (!directory) {
        directory = await fs.mkdtemp(path.join(os.tmpdir(), "controller-plus-"));
        await fs.chmod(directory, 0o700);
      }
      file = path.join(directory, "peer.node");
      await fs.writeFile(file, bytes, { mode: 0o700, flag: "wx" });
    } else if (!file && !isSea) {
      const arch = process.arch === "arm64" ? "arm64" : "x64";
      file = path.resolve(runtimeRoot, `../build/peer/${process.platform}-${arch}/peer.node`);
    }
    if (!file || !(await fs.stat(file).catch(() => null))?.isFile()) return null;
    const addon = { exports: {} };
    process.dlopen(addon, file);
    return nodePeerConnection(addon.exports);
  }
  const remoteEnabled = !/^(0|off|false|no)$/i.test(process.env.CONTROLLER_PLUS_REMOTE || "");
  // The code under the QR that phones can type, kept at controller.plus (join-code.mjs). Off with
  // the relay, or with CONTROLLER_PLUS_JOIN_CODES=0; CONTROLLER_PLUS_JOIN_CODE_ORIGIN names a test server.
  const joinCodesEnabled = remoteEnabled && !/^(0|off|false|no)$/i.test(process.env.CONTROLLER_PLUS_JOIN_CODES || "");
  const joinCodeOrigin = (() => {
    try {
      const url = new URL(process.env.CONTROLLER_PLUS_JOIN_CODE_ORIGIN || brand.publicBaseURL);
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.origin : brand.publicBaseURL;
    } catch { return brand.publicBaseURL; }
  })();
  let RTCPeerConnectionImpl = null;
  if (remoteEnabled)
    try {
      RTCPeerConnectionImpl = await peerConnection();
    } catch (error) {
      console.error("Peer links are unavailable:", error.message);
    }
  // The address phones this computer remembers use to find it from other networks.
  const relayIdentity =
    remoteEnabled && !process.env.CONTROLLER_PLUS_NO_PAIRINGS
      ? await openRelayIdentity(stateDirectory()).catch(() => null)
      : null;
  // The nearest relay controller.plus lists, kept in the state folder; CONTROLLER_PLUS_RELAY
  // names one relay instead.
  const namedRelay = process.env.CONTROLLER_PLUS_RELAY || null;
  const relayChoice = remoteEnabled && !namedRelay ? openRelayChoice(stateDirectory()) : null;
  const port = Number(process.env.CONTROLLER_PLUS_PORT || 4320);
  const tls = await localIdentity();
  const updates = createUpdater({
    build: manifest && { version: manifest.version, target: manifest.target, channel: manifest.channel },
    stateDirectory: stateDirectory(),
    requestQuit: () => {
      if (process.platform === "darwin" && process.env.CONTROLLER_PLUS_APP_PID === String(process.ppid))
        console.log(JSON.stringify({ type: "update-quit" }));
      else void shutdown();
    },
  });
  // Usage data goes to the same first-party events API as the phone apps, and only from official
  // builds; source runs, tests and recording runs send nothing unless CONTROLLER_PLUS_USAGE_URL
  // names a server. The studio's Share usage data switch decides the rest (usage.mjs).
  const usage = await openUsage({
    directory: stateDirectory(),
    version: manifest?.version,
    // Only the downloads from controller.plus are built --official; a self-build never sends.
    endpoint: usageEndpoint({ official: officialBuild({ isSea, manifest }), base: brand.publicBaseURL }),
    visitor: () => downloadVisitor(),
    ...usageTestTiming(),
  });
  const localizedWindow = async language => {
    const messages = await nativeMessages(asset,language);
    return { title: messages.get("Controller+ · This computer") || "Controller+",
      join: messages.get("{0} wants to join") || "{0} wants to join",
      stopped: messages.get("The companion stopped. Reopen the app, or check whether another copy is already running.") };
  };
  const languagePreference = await openLanguagePreference(stateDirectory(), {
    system: preferredSystemLanguage(),
    onChange: async tag => {
      if (process.argv.includes("--json")) console.log(JSON.stringify({ type:"language", labels:await localizedWindow(tag) }));
    },
  });
  const service = createCompanion({
    usage,
    onJoinRequests: createJoinAttention(line => { if (process.argv.includes("--json")) process.stdout.write(line); }),
    updates,
    port,
    tls,
    renewIdentity: () => localIdentity(),
    tlsPort: Number(
      process.env.CONTROLLER_PLUS_TLS_PORT || (port === 0 ? 0 : port + 1),
    ),
    asset,
    helper,
    helperArgs,
    presets: await openPresets(stateDirectory()),
    profiles: await openProfiles(stateDirectory()),
    // Profiles that switch by game; Controller+'s own window in front does not end a game.
    gameLinks: await openGameLinks(stateDirectory()),
    ownApps: isSea ? await ownAppIds().catch(() => []) : [],
    // New phones wait in the studio until the owner lets them in (a setting there turns it off).
    languagePreference,
    phoneSettings: await openPhoneSettings(stateDirectory()),
    decks: await openDecks(stateDirectory()),
    deckDirectory: stateDirectory(),
    appIconCache: path.join(stateDirectory(), "icons"),
    pairings: await openPairings(process.env.CONTROLLER_PLUS_NO_PAIRINGS ? null : stateDirectory()),
    gamepadFallback: (() => {
      const executable = process.platform === "darwin" ? findOjd() : null;
      return executable ? (emit) => createOjdGamepads({ executable, emit }) : null;
    })(),
    allowedHostnames: (process.env.CONTROLLER_PLUS_ALLOWED_HOSTS || "")
      .split(",")
      .filter(Boolean),
    remote: remoteEnabled
      ? (handlers) =>
          createRemote({
            relay: namedRelay,
            relays: relayChoice,
            name: os.hostname().replace(/\.local$/i, "").slice(0, 48) || "Computer",
            identity: relayIdentity,
            RTCPeerConnectionImpl,
            handlers,
          })
      : null,
    joinCode: joinCodesEnabled ? (handlers) => createJoinCode({ origin: joinCodeOrigin, ...handlers }) : null,
  });
  const ready = await service.listen();
  await updates.start();
  // Test harness rendezvous: only a locally configured numeric loopback fixture can enable it.
  if (process.env.CONTROLLER_PLUS_UPDATE_TEST === "1" && updateSource(brand.publicBaseURL).test)
    await fs.writeFile(path.join(stateDirectory(), ".update-test-ready.json"), JSON.stringify({
      ownerURL: ready.ownerURL, version: manifest?.version, pid: process.pid, appPid: process.ppid,
    }), { mode: 0o600 });
  if (process.argv.includes("--json"))
    console.log(
      JSON.stringify({
        type: "ready",
        labels: await localizedWindow(languagePreference.effective),
        ownerURL: ready.ownerURL,
        port: ready.port,
      }),
    );
  else console.log("Controller+ desktop controls: " + ready.ownerURL);
  if (!process.argv.includes("--headless")) {
    const command =
      process.platform === "darwin"
        ? "open"
        : process.platform === "win32"
          ? "rundll32.exe"
          : "xdg-open";
    const args =
      process.platform === "win32"
        ? ["url.dll,FileProtocolHandler", ready.ownerURL]
        : [ready.ownerURL];
    spawn(command, args, {
      stdio: "ignore",
      detached: true,
      windowsHide: true,
    }).unref();
  }
  let closing = false;
  async function shutdown() {
    if (closing) return;
    closing = true;
    await updates.close();
    await service.close();
    await usage.close();
    RTCPeerConnectionImpl?.cleanup();
    if (directory) await fs.rm(directory, { recursive: true, force: true });
    process.exit(0);
  }
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
main().catch((error) => {
  console.error("Controller+ could not start:", error.message);
  process.exitCode = 1;
});
