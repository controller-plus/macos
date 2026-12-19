
## Admission and remembered phones

Pairings have no expiry and are never evicted when another phone joins. Only an
explicit Remove or Forget revokes one. The store holds up to 512 pairings; at
capacity it refuses a new pairing with a clear message and preserves the old ones.
A repeated device ID never replaces another credential. A controller choice is saved independently
of the route: when local controls are unavailable, the phone gets a working
Gamepad and an explanation. Switching back releases the temporary controls.

A phone can send `pairingUpdates: 1` in its hello. Let in then sends `paired` on
that same pinned connection, with the pairing credentials, computer metadata and
key pin. Older phones reconnect after the intentional `1012 / Let in` close.
Approved welcomes have `pending: false` and omit the approval code.

Unknown extension frames, unknown events and controls for another screen are
ignored. A real refusal keeps its plain message and is sent once per cause per
socket. Settings that use an unsupported schema are ignored.

Interactive key/text bursts are not discarded at twenty per second. Expensive
commands retain their bounded pending queues. `eventRate: 100` in a direct
welcome lets updated clients bypass legacy action pacing.

Typing retains its separate 240-event / 12,288-work-unit rolling budget and its
bounded, acknowledged helper queue. Deck keys allow 100 actions per rolling second,
with at most 32 queued per phone and 64 globally. These limits are independent.
Only the current approved encrypted direct socket gets 1,024 frames per second;
ordinary, waiting, plain and remote sockets retain 150.
