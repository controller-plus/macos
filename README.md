# Controller+ for macOS

Use your phone as a controller for your computer. This standalone companion serves a pairing QR, receives phone controls and sends them to the platform input helper. Basic browser play and the native phone apps use the same protocol. No private website or vendor relay is required.

For technical help write to [hello@controller.plus](mailto:hello@controller.plus). The studio shows the installed version beside the Settings heading, and clicking that number copies it.

## Build

You need macOS 15 or later, Node 22 with npm, Python 3.11 or later and Xcode (or its Command Line Tools) for `swiftc` and `codesign`. Then run from a clean checkout:

```sh
npm ci
python3 scripts/build.py --target darwin-arm64
python3 scripts/build_app.py darwin-arm64
```

`npm ci` installs the pinned build tools from `package-lock.json`: esbuild bundles the runtime (through its JavaScript API in `scripts/bundle-runtime.cjs`, so it works when npm installs `bin/esbuild` as a native executable) and postject embeds it. `scripts/build.py` obtains checksum-verified official Node 22.23.4 archives and embeds the runtime, helper and controller assets in one executable under `dist/darwin-arm64/`. `--no-download` requires previously cached archives. Use `darwin-x64` for an Intel Mac. Peer links for phones on other networks are optional: build the addon first with `python3 scripts/build_peer.py`, and without it remote phones use the relay only.

`scripts/build_app.py` wraps the core in `Controller+.app`. With no signing settings the app is ad-hoc signed for your own Mac: keys, mouse and keyboard work, gamepad mode does not, and macOS treats every rebuild as a new app for its permissions. To sign with your own certificate, set `CONTROLLER_PLUS_MAC_IDENTITY` (and `CONTROLLER_PLUS_MAC_PROFILE` for gamepad mode, below). Self-builds are not notarized; the vendor's signing identity, profile and credentials are never needed.

The downloads from controller.plus are built with `python3 scripts/build.py --target darwin-arm64 --official`, then `scripts/build_app.py` with the vendor's Developer ID and profile. Only `--official` builds send usage data (see "Usage data").

### Gamepad mode on your own Mac

macOS creates virtual gamepads only for code signed with a provisioning profile that grants `com.apple.developer.hid.virtual.device`. An ad-hoc build offers game keys, mouse and keyboard, but not gamepad mode. With a paid Apple Developer account you can build gamepad mode for your own Macs:

1. In Certificates, Identifiers & Profiles, register an App ID you own (for example `desktop.yourname.example`) and enable **HID Virtual Device (development)** under Capabilities. No approval is needed for the development variant.
2. Register your Mac under Devices (its Provisioning UDID is in System Information > Hardware), and create a **macOS App Development** profile for that App ID with your Apple Development certificate and your Mac.
3. Build:

```sh
CONTROLLER_PLUS_MAC_BUNDLE_ID=desktop.yourname.example \
CONTROLLER_PLUS_MAC_IDENTITY="Apple Development: Your Name (TEAMMEMBER)" \
CONTROLLER_PLUS_MAC_PROFILE=~/Downloads/your_profile.provisionprofile \
python3 scripts/build_app.py darwin-arm64
```

The script embeds the profile and signs the app with the entitlements the profile grants. The app's own executable runs the input helper (`controller-plus --input-helper`), because macOS checks restricted entitlements for a bundle's main executable only. A development build runs only on the Macs listed in its profile. Distributing your own build to other Macs needs Apple to grant the distribution variant of the entitlement to your App ID and a Developer ID profile. The official Controller+ downloads (1.17.0 and later) carry it. Each phone in gamepad mode appears as a DualShock 4 wired controller ("Wireless Controller", 054C:09CC), the identity that Apple's GameController framework, SDL's gamepad API and Chrome's standard mapping already know; game rumble is passed back to the phone. Set `CONTROLLER_PLUS_MAC_PAD=generic` for a generic gamepad instead ("Controller+ Gamepad N"). `hidutil list` shows the devices.

## Run and pair

Open the executable or Controller+.app. Its owner page shows a QR. Scan with the phone app, or the phone's camera for browser controls. Check the input monitor before opening a game. Pairing confirms networking; it does not establish native driver readiness.

Run the packaged executable with `--self-test` to check embedded assets and native report packing. `--headless --json` supports local integration tests; its output contains an owner URL and must stay private. `npm test` runs focused protocol/permission checks where the test sources are included.

### Studio checks

Run `npm test` for the regression suite. Browser tests use one headless Chrome at a time; the Mac helper tests compile Swift and run it with `CONTROLLER_PLUS_HELPER_RECORD=1`, which records input instead of posting it. Test state goes in temporary folders, and local fixtures use ports 49700–49799. Chrome must be installed; set `CHROME_PATH` if it is outside its usual Mac location. `puppeteer-core` is a development dependency.

If another local run uses the first ports, `CONTROLLER_PLUS_TEST_PORT_BASE=49720 npm test` uses 49720–49799. The studio and first-minute checkers accept the same setting.

For pictures and layout checks, run:

```sh
node scripts/check-studio.mjs --out /tmp/controller-plus-studio-qa
```

The checker covers 1280×900, 1440×900 and 900×640, including Windows/Linux capability fixtures, and the browser phone controller in both orientations. It writes a contact sheet, an HTML gallery and `results.json`. Keep these files local: the pictures contain temporary pairing codes. The checker starts no native helper or installed app.

For first-open, first-press and built-in racing checks at 1024×700, 1280×900 and 1680×1050:

```sh
node scripts/check-first-minute.mjs --out /tmp/controller-plus-first-minute-qa
```

## The phone studio

Scan the always-visible QR code to add a phone. Click it (or press Enter on it) to show it large over the studio, for a phone further away or a weaker camera; a click anywhere, Escape or Close shuts it, and so does a phone joining. A code lasts twelve hours; then a new one replaces it on screen. Connected and remembered phones share one list; phones that are away appear under **Not here now**. Select a phone to open its page. Everything about that phone is on one scrolling page, in this order: its name and Remove; what it is (Controller, Trackpad, Keyboard or Button deck); the live picture of its controller with a tag on every control saying what it sends; Look, right under the picture; the control editor; and its settings as picture tiles. There is no Controls / Look switch and nothing is behind a tab or a menu. Anything that stops the phone working (access to allow, a gamepad this computer cannot make, a phone waiting to join) appears right under its name, and the page goes up to it when it first appears; the first-minute invitation sits there too. The picture stays in view while the page scrolls. Phone presses light the same picture. The rail shows what each phone is and its profile.

The first button press or stick movement confirms that the phone is working. **Play now** starts Bumper Circuit inside the studio: the left stick steers, A boosts, and the car accelerates automatically. Solo play includes CPU rivals; up to eight phones can join during the race with the existing QR. The game and its assets are bundled for offline play. **Back to setup** or Escape returns to the phone's page. **Set up for my own games** dismisses the invitation; Play now stays available beside the phone's name.

During the built-in race, the bridge cancels queued desktop actions and suppresses keyboard and mouse output from every phone. Controls set to a gamepad button keep sending native gamepad input to other apps. Leaving the race restores each phone's saved view and requires fresh input before mapped keys resume. Closing the last studio window also ends the race. This uses the existing seats and approvals, with no second pairing or device driver needed for the built-in game.

Profiles appear beside the page (under it in a window narrower than 1100 points). Click a cartridge to load it. Editing a starter makes a personal copy; edits save automatically. **Save this as a new profile** creates another copy; its name, **Reset to starter**, **Save to a file**, **Load from a file** and **Delete** are shown under the cartridges. **Give … to** loads the profile on another phone, all connected phones or phones that join later. Sharing a profile shares subsequent edits; the first shared edit asks whether to apply it to everyone. Each phone keeps its own input approvals.

### One table: what every control sends

A controller's profile is one table. Every button, D-pad direction, shoulder, trigger, stick tap, SELECT and START sends a gamepad button, a key (with Ctrl, Alt, Shift or Cmd held if you like), a mouse button or one step of the wheel, or nothing. Each stick is one of the gamepad's sticks, four keys, the pointer, scrolling, or nothing, with its tap and double tap. A profile may mix them: a gamepad with one button that presses Escape is fine. The starters are **Gamepad** (every control to its own gamepad button), **Arrows and Space**, **WASD and mouse** and **Retro**.

Click a control on the picture (or its row in the list under it). The editor reads "A button sends" and offers four tiles: **Gamepad button** (click the target on a small drawn gamepad), **Key** (a field that listens for any key; Esc stops listening, pressed again it is the Esc key itself; a key this computer cannot press is named, not ignored), **Mouse** and **Nothing**. The tag on the picture changes at once. All of it works from the keyboard.

The computer's gamepad for a phone exists only while one of that phone's controls sends a gamepad signal, so a profile of keys alone leaves no gamepad for games to find. Where this computer cannot create a gamepad (a build without Apple's virtual HID entitlement, a Windows PC before its driver is set up), gamepad targets are shown as off with one sentence and the way out, keys and the mouse keep working, and a phone nobody has chosen a profile for starts with Arrows and Space.

**What games see** (Xbox, PlayStation, Nintendo) sets the letters or shapes on the buttons to match the game's prompts; it does not change the device this Mac's helper presents. PlayStation shapes are drawn on the picture, and on a phone whose Button letters offer them. A mouse assignment made here approves the mouse for the selected phone; giving the profile to another phone does not.

Profiles are saved in `profiles-2.json`. It is made on first start from the two files 1.12.0 wrote (`presets.json` and `profiles.json`), which are never written again: going back to 1.12.0 finds them exactly as it left them. Changes made in this version stay in the new file.

A controller's profile can be used for games (Pro on the phone). Under the profiles, **Use “…” for these games** lists the games that bring it; **+ Add a game** opens a chooser under the picture with this computer's Steam games and apps, and **Use for the game in front now** adds the game that was in front before Controller+ (or counts down while you switch to it). While one of those games is in front, every phone with Pro that is a Controller switches to that profile by itself, and goes back to its own profile when the game leaves; Controller+'s own window coming forward does not count as leaving. The phone's screen names the game and profile for a moment, and the studio says so under the phone's name, with **Use “…” instead** to go back by hand: a profile chosen for a phone while the game is in front stays until the game leaves. Switching lets go of every key, mouse button and gamepad button the old profile held, the way any change of a phone's profile does. A free phone shows the option with **Open Pro** on that phone; one phone's Pro never switches another. A game links to one profile for each kind of phone; editing a built-in profile while its game is in front moves the game to the new copy, and deleting a profile takes its games with it. The links are the `games` section of `profiles-2.json`, which 1.12.0 never reads. On macOS a Steam game is known by the apps in its folder; Windows and Linux link games through **Use for the game in front now** until their readers name a Steam game's apps.

Keyboard and mouse output requires macOS Accessibility access. The studio shows a permission guide and the action needed to restore access. Gamepad availability also depends on the app’s signing and virtual-device permission.

### Look

Look keeps the controller in the same place. Choose a finish from its picture gallery, then adjust the settings the phone supports: layout, effects, sounds, vibration and colours. Free looks apply immediately. A paid look previews briefly on a phone without Pro; **Open Pro** directs a compatible phone to its own purchase page. Pro belongs to that phone. There is no desktop purchase.

### Button deck, trackpad and keyboard

The Mac starter decks are Browser, Media, Meetings and Desktop. Browser follows Chrome, Safari, Firefox and Edge; Media follows Music and Spotify; Meetings follows Zoom; Desktop follows Finder. A follow tag on the cartridge turns that behaviour off or on. The previous deck returns when the app leaves the front. These shortcuts use the apps’ standard key bindings; changed system or app shortcuts can require editing the deck. Meetings includes microphone and camera toggles for Zoom and omits leave-call shortcuts.

Click a dashed **+** slot to add a shortcut, an app/site/file to open, text or media control. Shortcuts name and style themselves after capture. Label, icon and colour remain editable. Drag buttons to reorder them; drag outside the deck or press Delete to remove one. Each free phone can use the starter decks and create one own deck. Pro adds more own decks, more pages, OBS, Streamer.bot, lights, sounds, timers, counters and several steps in a row. Previously saved actions continue to run. New Pro actions and pages stay available to their authoring phone; sharing them does not unlock them on another free phone. Existing Streaming and Steam decks remain available.

Trackpad offers pointer speed and uses this computer’s tracking curve and scroll direction. Keyboard profiles choose a language; capable phone apps type every press immediately. Older apps retain their supported typing path. Trackpad, keyboard and decks need the phone app on an encrypted direct connection. The owner chooses their assignments; phones send bounded events and saved action IDs, rather than supplying arbitrary commands.

On macOS, key presses and pointer movement use Accessibility, volume and microphone control use Core Audio, and the front app comes from NSWorkspace. Installed apps are offered in a picker. Streaming services and native device compatibility still need checks with the user’s own apps and hardware; headless fixtures and a recording helper do not establish that validation.

The streaming backend accepts tap, hold and double-tap actions. A multi-action has up to 16 steps, with a delay of up to 10 seconds before each step. Actions run in order and queued steps stop when the deck changes or the phone loses its assignment. Counter values and countdown deadlines persist in the deck library (`decks-3.json`).

The local owner API adds OBS Studio (obs-websocket 5), Streamer.bot, Elgato Key Light, sound uploads and Discord keybind presets. `POST /api/obs` and `POST /api/streamerbot` take `{host, port, password}`; an empty password clears the saved secret. Their `GET` routes return connection state and picker lists. OBS defaults to `127.0.0.1:4455`; Streamer.bot defaults to `127.0.0.1:8080`. Saved connections reconnect automatically. `GET /api/lights` discovers Key Lights where supported; `POST /api/lights` accepts `{host, port?, name?}` for a manual device. Passwords are stored separately from decks and are never sent to phones.

`POST /api/decks/streaming` with `{}` builds editable Go Live, Scenes, Audio and Counters pages from connected OBS. `POST /api/decks/discord` with `{op: "mute"}` or `{op: "deafen"}` returns an unused function key and setup instructions. `GET /api/decks/<id>/export` downloads portable JSON; `POST /api/decks/import` validates that JSON and assigns fresh IDs. Local sounds, images, app-follow rules and local app/file targets are removed from shared decks. Text and website actions remain in the export.

`POST /api/sounds` takes a raw audio body, its audio Content-Type and an `X-Filename` header. Uploads are limited to 10 MiB, checked for an audio container signature, and stored under generated IDs in `sounds/`. Sound actions choose play, toggle or loop, with volume from 0 to 1. Playback uses the computer's default output. Live key fields include `lit`, `selected` and `badge`; OBS statistics refresh every two seconds while a deck is shown. The streaming editor controls and badge drawing require the corresponding UI update.

Streaming credentials use Keychain through `security`, with a 0600 state file if Keychain is unavailable. Sound playback uses AVAudioPlayer, including per-sound volume, overlapping playback and loops (up to 16 voices). Discord presets use F13–F20; macOS has no public virtual keycodes for F21–F24. Key Lights are discovered with `dns-sd`. The helper compiles with Swift 6; streaming protocols are tested with loopback fixtures. Real streaming apps, Keychain storage, discovery, hotkeys and sound playback have not been exercised by these tests.

## Platform requirements

The CoreHID helper needs a provisioning profile that grants the virtual HID device entitlement (see "Gamepad mode on your own Mac"). Ad-hoc builds cannot create gamepads; with a development profile it was verified on an Apple Silicon Mac running macOS 26: GameController lists a DualShock 4 with an extended gamepad profile, SDL 2.32 reports a PS4 Controller with gamepad mapping, Chrome reports the standard mapping, and SDL rumble reaches the helper. Keyboard/mouse/media use Accessibility permission and explicit approval for the paired phone.

The owner must approve mouse/keyboard access separately for each native phone connection. The matching code appears on both devices. A resumed or disconnected phone loses that approval. Browser HTTP connections cannot receive system-control authority.

## Configuration

`CONTROLLER_PLUS_PORT` sets the local HTTP port (default 4320); `CONTROLLER_PLUS_TLS_PORT` sets the native TLS port (default 4321). `CONTROLLER_PLUS_STATE_DIR` chooses private identity storage. `CONTROLLER_PLUS_ALLOWED_HOSTS` adds explicit host aliases. Never expose the owner token to a game or controller. Local TLS keys are generated into private storage; the phone pins the exact certificate fingerprint in the QR.

`CONTROLLER_PLUS_USAGE=0` turns usage data off; `CONTROLLER_PLUS_USAGE_URL` names the server it goes to (see "Usage data").

Phones on other networks reach this computer through a relay. The list of relays comes from `https://controller.plus/api/relays`: a normal HTTPS GET with no cookies, device ID or pairing data, sent at launch when the saved list (`relay-list.json` in the state directory) is more than six hours old. The computer times each listed relay's `GET /relay/health` three times and opens its room on the fastest that answers, then keeps that relay (`relay-choice.json`) while it answers. It times the relays again after a relay fails, and every ten minutes while more than one is listed; a relay that was more than 60 ms faster three times in a row takes the room once nobody is in it. `CONTROLLER_PLUS_RELAY` names one relay instead (no list, no timing); `CONTROLLER_PLUS_REMOTE=0` turns the link to other networks off.

The code under the QR is one phones can type (**ENTER CODE** in the phone apps and the browser controller): six characters without 0/O, 1/I/L, S or Z, shown in the pixel font's regular weight. controller.plus keeps it: the computer sends `PUT https://controller.plus/api/join-codes/<code>` with the QR's join link (this computer's local address and ports, its certificate fingerprint and key pin, the join token and the relay room) and a random secret it keeps while it runs, when it starts, whenever that link changes and every 2 minutes. controller.plus forgets a code 10 minutes after its last renewal; **New code**, removing a phone and quitting delete it at once, and a phone that types it gets exactly the link the QR shows. A code is shown only while controller.plus holds it; until then (starting, a new code, controller.plus out of reach) the LCD under the QR, and in the large view, says SCAN THE QR, and the code appears as soon as it is registered. `CONTROLLER_PLUS_JOIN_CODES=0` (or `CONTROLLER_PLUS_REMOTE=0`) turns this off and the card shows the room code; `CONTROLLER_PLUS_JOIN_CODE_ORIGIN` names another server for it.

`CONTROLLER_PLUS_INPUT_HELPER` selects the helper executable (the app sets it to its own executable) and `CONTROLLER_PLUS_INPUT_HELPER_ARGS` adds its arguments (`--input-helper` in the app). Windows can explicitly select `CONTROLLER_PLUS_VJOY_DLL` or the legacy `CONTROLLER_PLUS_VIGEM_DLL`. Do not download arbitrary driver DLLs.

## Included source

`runtime/` contains the companion, owner interface and a licensed SDK/controller snapshot. `Sources/` contains the native helper. `scripts/build.py` packages the platform independently. JSON v1/control IDs remain stable. Sound/haptic support in the phone clients is described in `runtime/sdk/assets/feedback/README.txt`; OS-game rumble forwarding is a separate, unverified backend feature.

## Source terms and secrets

Personal builds and modifications are permitted under [PolyForm Noncommercial](LICENSE.md). Commercial app use or redistribution requires separate permission. The SDK copy in `runtime/sdk` keeps its own [license](runtime/sdk/LICENSE.md), which allows commercial game integration; it gives no commercial rights to this app. [CONTRIBUTING.md](CONTRIBUTING.md) holds the proposed contribution terms; no outside contribution is accepted until they are approved. This is source-available software, not an OSI open-source license.

Run `python3 scripts/setup_git.py` after cloning. Read [SECURITY.md](SECURITY.md). Keep keys, receipts, keystores, certificates and production configuration outside Git. Self-builds do not require vendor service credentials.

## App updates and privacy

Direct-download builds check for updates 15 seconds after launch and every six hours while running. **Check for updates** is beside the current version in the studio. A newer release shows **Update and restart** and a release-notes link. Installing is always your choice. The studio shows download progress and a download link if installation fails. Offline checks stay quiet.

The check sends a normal HTTPS GET to `https://controller.plus/downloads.json`, using the origin in `runtime/brand.json`. It sends no device ID, pairing information, owner token, current version, cookies or analytics. The server can see the connection's IP address and ordinary HTTP headers. Downloads use the same origin under `/downloads/`. Redirects are rejected and TLS certificate verification stays enabled. Manifest checks have a 10-second timeout and a 256 KiB limit; archives are limited to 400 MiB and checked against their exact size and SHA-256 before extraction. Extraction accepts only regular files and directories, with path and expanded-size limits.

Updates preserve the separate state directory: identities, remembered phones, presets, decks, connection settings and sounds. A custom `CONTROLLER_PLUS_STATE_DIR` inside the installation prevents in-place updating. Portable folders with unexpected files also require a manual download so an update cannot remove files you added. The updater never asks for administrator privileges. If its installation or parent folder is not writable, use **Download from controller.plus** instead.

Builds default to the `direct` channel. Steam packaging must build the core with `python3 scripts/build.py --channel steam` before packaging it. The channel is embedded in the executable and written to `build.json`; changing only the external JSON does not change the running channel. Steam builds make no update-check requests and leave updating to Steam. Source development runs without embedded build information also make no checks. On macOS, run `scripts/build_app.py` after building the core; it includes the matching build metadata in the signed bundle.

Local integration tests can set `CONTROLLER_PLUS_UPDATE_TEST=1` together with `CONTROLLER_PLUS_UPDATE_TEST_URL=http://127.0.0.1:47960/downloads.json`. Both are process environment settings, never owner-API or manifest settings. This override accepts only numeric loopback addresses and ports 47000–47999, excluding 47800–47830; it does not disable HTTPS verification for production. Always use a temporary app copy, isolated `CONTROLLER_PLUS_STATE_DIR`, and explicit HTTP/TLS ports. With this override, `.update-test-ready.json` in that state directory contains the local owner URL for the harness; keep it private and remove it after testing. `--test-version` additionally requires that test opt-in and a separate `--output-dir`; it creates fixture versions without changing package versions.

`npm test` covers version ordering, manifest and archive validation, download integrity, the off switches, owner authorization, studio states and all three helper plans. Native installation still needs validation on each target OS.

On macOS, the update must contain the same bundle identifier, the offered version and the correct architecture. `codesign --verify --deep --strict` must pass. If the running app has an Apple TeamIdentifier, the replacement must have the same team. Ad-hoc builds can update to another valid ad-hoc build. A detached helper waits for the native window and core to quit, renames the old bundle aside, moves the replacement into its place and opens it. Failed moves or launch requests restore the old bundle when possible. The test-only `--update-test-headless` wrapper flag (with the loopback environment above) runs this lifecycle without opening a window.

## Native gamepad on a Mac

The native game controller needs Apple's virtual HID device entitlement in the app's signature. The official downloads (1.17.0 and later) have it, and so does a self-build signed with a development profile that grants it ("Gamepad mode on your own Mac"); gamepad mode is on in both with no extra setting. On a Mac whose build cannot create a gamepad (ad-hoc or certificate-only signing), a phone nobody has chosen a profile for starts with Arrows and Space, and gamepad targets are shown as off.

## Usage data

Official builds count which features are used, so the parts that fail or go unused can be fixed. The counts go in the background to Controller+'s own events API (`/api/events` on the origin in `runtime/brand.json`), the same one the phone apps use. `runtime/usage.mjs` sends them; `runtime/web/usage-catalog.mjs` lists every word an event may contain.

- **Sent:** a random install ID made on first launch and kept in the state folder, a random ID for each launch, the app version and the platform word `desktop`. Events: the first launch (with the computer's family: mac, windows or linux, the build and release fields below, and the website visit the download came from when the system kept the download's address), each launch, studio features by area and action (for example `phones · let-in`, `profiles · edit-keys`, `deck · press-hotkey`, `support · report-copy`), what a phone was made (controller, trackpad, keyboard or deck), how a phone joined (route and app family) and the status codes that appeared.
- **Reliability:** launches also carry `device: computer`, the kind of build (`env`: `production` for official downloads, `test` for test runs and servers named with `CONTROLLER_PLUS_USAGE_URL`) and the macOS or Windows release number (`osMajor`, left out on Linux, where the kernel version is not a release). While sharing is on and the switch has been shown, a timer wakes once a second and notes how late it fired. Every ten minutes of the helper running, `perf_loop` reports the wakes counted, those more than 50 ms late (`slow`), those 700 ms or more late (`stalls`) and the latest one, and `perf_visit` reports those ten minutes as `activeMs`. That is how long the helper ran, not how long anyone used the studio. A pause of 10 seconds or more counts as the computer sleeping and is left out. A block that starts and ends between two wakes is not seen, so these counts are a lower bound. The last part of a run before quitting is not sent.
- **Fatal errors:** when a JavaScript exception would end the helper (Node's `uncaughtExceptionMonitor`, only when nothing else handles it), the helper writes `usage-exit.json` in the state folder with the cause (`uncaught`, or `promise` for an unhandled rejection), a count, the time, how long it had run, the app version and a random record ID, and Node then ends the process as usual. The next launch sends it as `perf_exit` and deletes the file once the server has answered. The record ID lets the server count a resent record once. Error messages, stacks and paths are never written or sent. Quitting, signals, force quit, a native crash in the input helper, running out of memory and a crash of the computer itself are not recorded. Turning sharing off deletes the file, and nothing is written while sharing is off or before the switch was shown.
- **Profiles made:** `profile_created` says a profile was added to this computer's library: its mode (`gamepad` for controller and key profiles, `trackpad`, `keyboard` or `deck`), how it was made (`copy` for an explicit copy, `import` for a profile file, `starter` when a built-in's first edit or rename made the owner's own profile, `new` for anything else, such as a blank deck or the streaming deck built from OBS), how many (several for one import of several) and a random record ID, with the computer's family and `env`. The profile stores report it only after the new profile was written to disk, once per profile, whichever studio page or phone asked. Edits in place, choosing or assigning a profile, built-in profiles, profiles read back on launch or moved from an older version's files, and saves that failed or were refused are not counted.
- **Never sent:** phone, profile, deck or page names, pairing data, join codes or links, keys, typed text, key bindings, paths, addresses or anything a phone sends.
- **When:** nothing is sent before the studio has shown the **Share usage data** switch. On the first launch the switch also appears in a notice in the left rail, and the first batch waits a minute after it was shown. Batches go every minute. A batch that cannot be delivered now (no connection, no answer in time, or the server busy or failing: HTTP 408, 429 or 5xx) is kept for the next try, ahead of newer events; the queue holds the newest 200 events. A batch the server refuses with any other answer (another 4xx) is dropped, because it would be refused again.
- **Off:** the switch is under **Settings › Share usage data**. Turning it off drops everything queued, cancels a request in flight and stops all sending, including the download lookup. The choice is kept in `usage.json` and, for off, also in `usage-off`, so a failed save never turns sharing back on. A choice that cannot be read counts as off and is not overwritten.
- **Self-builds and source runs send nothing.** Only an app packaged with `scripts/build.py --official` sends to controller.plus; being packaged is not enough. A self-build opts in only when `CONTROLLER_PLUS_USAGE_URL` names a server (for example your own), and `CONTROLLER_PLUS_USAGE=0` turns usage data off in any build. In official builds the **Share usage data** switch still decides.

## Connection details and Report a problem

The studio says what is happening with short codes, the same codes and meanings as the phone apps and the browser controller (`docs/status-codes.md` in the SDK); `runtime/diagnostics.mjs` words them from the computer's side. The status card and each phone's page show the current code. **Settings › Connection details** (also **Details** on the status card, or a code on a phone's page) shows this computer's input, gamepads, its link to controller.plus with the attempt and the kind of error, each phone's route, app, network, delay and codes, and the latest 200 steps. The steps stay in memory until Controller+ quits.

**Report a problem** fills in an editable report: questions first, then the details, with names, pairing data, join links and public addresses left out. **Email** opens a draft to hello@controller.plus in your mail app; **Copy report** copies it. Nothing is sent by itself.
