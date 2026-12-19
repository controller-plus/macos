# Bumper Circuit in the studio

`racer.mjs`, `common.mjs`, `connections.mjs` and `remote-center.mjs` are copied from the public
Controller+ SDK, commit `85e91a9`. Only their relative imports changed.
`runtime/web/bumper-circuit-render.mjs` is a copy of the shared SDK renderer
already shipped by this desktop. Its race hint accepts the studio's stick/A controls.
The SDK tree is unchanged.

`runtime/play-now.mjs` adapts the game to approved desktop seats: automatic gas,
left stick or D-pad steering, A to boost, two CPU rivals for solo play, and mid-race
joining. It preserves the original physics, collisions, laps, results and CPU driving.
No network service or additional pairing is used. Back to setup restores each
phone's saved view. Desktop key/mouse output is suspended during the race;
native gamepad output remains available.

The original SDK Integration License is included here and in
`third-party/bumper-circuit-LICENSE.md`, which the packager includes in its notices.
The renderer uses drawn shapes and bundled fonts; no game images or remote assets
are required. The surrounding desktop app retains its own license.
