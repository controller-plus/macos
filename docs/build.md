# Build Controller+ for macOS

[Overview](../README.md) · [Platform reference](reference.md) · [License](../LICENSE.md)

After cloning, install Gitleaks and run `python3 scripts/setup_git.py` to turn on the repository’s Git hooks. All commands below run at the repository root.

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
