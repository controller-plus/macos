![Controller+ for macOS with a phone controller](docs/images/cover.png)

# Controller+ for macOS

Play a Mac game with your phone. Scan the code on your Mac, then use the signed companion as a virtual gamepad or put keys and mouse clicks under your thumbs.

**[Download for Mac](https://controller.plus/downloads)** · [Phone controller](https://controller.plus/) · [Build your own](#build-your-own) · [Documentation](docs/README.md)

[Source-available under PolyForm Noncommercial 1.0.0](LICENSE.md). You can build and modify the app for personal, noncommercial use.

## Move with one thumb and aim with the other

The left stick sends W, A, S and D. The right stick moves the pointer. Click a control in the desktop app to change its assignment.

![WASD mapped to the left stick and the pointer mapped to the right stick in the Mac app](docs/images/studio-keys.png)

The QR codes in these pictures open the [downloads page](https://controller.plus/downloads). Scan the one in your own desktop app to connect.

## Connect and play

| Step | How it works |
| --- | --- |
| **Connect a phone** | Open Controller+ on your Mac. Scan the QR with your phone and allow the phone in the desktop app when asked. |
| **Use a virtual gamepad** | The official download includes Apple’s virtual HID entitlement. Choose a gamepad profile and test the sticks before opening the game. |
| **Use keys or the mouse** | Map controls in the desktop app and grant macOS Accessibility access for keyboard or mouse output. This route also works with a personal build. |

A phone browser can join without installing the mobile app. For desktop typing, a trackpad or a button deck, use the native phone app and approve the controls on the computer.

## Choose its look from the computer

Click a look and the phone changes with it. The first seven are free. Camo, Metal, Mixes and the rest come with Pro on the phone, and a phone without Pro tries each one for a few seconds.

![Mira’s iPhone in Cube Camo, chosen from the row of looks under its picture](docs/images/studio-looks.png)

## After the game

Use the phone app and approve desktop control on your computer. [See the setup screens](docs/reference.md).

| **A button deck for shortcuts** | **A trackpad for the sofa** |
| --- | --- |
| ![Media keys on a phone, including play, volume and mute](docs/images/deck-phone.webp) | ![Phone trackpad with separate click, right click, Escape and Enter keys](docs/images/trackpad-phone.webp) |
| Group the controls you use together on one page. | Move the pointer, click or press Enter from your seat. |

## Build your own

Use macOS 15 or newer, Xcode, Node.js 22 with npm, and Python 3.11 or newer. The following commands target Apple silicon.

```sh
npm ci
python3 scripts/build.py --target darwin-arm64
python3 scripts/build_app.py darwin-arm64
```

Open `dist/darwin-arm64/Controller+.app`. Use `darwin-x64` in both commands for Intel. The default build is signed locally. Virtual gamepad output requires a provisioning profile of your own with the [virtual HID entitlement](docs/build.md#gamepad-mode-on-your-own-mac).

Personal builds start with usage reporting off. [Full build instructions](docs/build.md) · [Platform reference](docs/reference.md)

## Explore

[Signing a personal build](docs/build.md#gamepad-mode-on-your-own-mac) · [Studio controls and layouts](docs/reference.md#the-phone-studio) · [Input helper source](Sources/InputHelper.swift) · [Usage data](docs/reference.md#usage-data)

## Contribute

We welcome bug reports and ideas. Include the app version, your device and what you expected to happen. By submitting a pull request, you agree to the [contributor license](CONTRIBUTING.md). You keep ownership and allow All Blue LLC to use and relicense your contribution commercially.

[Report a security issue privately](SECURITY.md) · [Email support](mailto:hello@controller.plus)

## License

**[PolyForm Noncommercial 1.0.0](LICENSE.md)** covers this app. Keep required notices with copies you share. Commercial use and commercial distribution of the app code require separate permission. Third-party components keep their own licenses.

Building a commercial game? The [Controller+ SDK](https://controller.plus/developers) has a separate license that permits commercial game integration.
