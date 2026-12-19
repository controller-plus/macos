# Surface transport tests

The unit/bridge suite runs with `node --test tests/surface-switch-typing.test.mjs`.
It uses task ports 49520 onward and never starts a native helper.

For the native app tests, start the recording fixture from this repository:

```sh
node tests/support/surface-recording-server.mjs --port 49513 --log /tmp/cp-surface-recording
```

This serves the real desktop runtime, TLS and browser controller. Its control endpoint is
`http://127.0.0.1:49515/`; `/?host=10.0.2.2` returns the Android emulator join link.
The helper is always the included Node recorder. The fixture records every frame in both
directions and never posts keyboard or mouse input. Ctrl-C closes it and removes its state.
The chosen log directory retains the wire and helper logs, including the test text and
its disposable local pairing frames.

The iOS `SurfaceSwitchTypingUITests` run with `SURFACE_SWITCH_PHASE=after` and
`SURFACE_DEVICE=iphone` or `ipad`. Android's `SurfaceSwitchTypingInstrumentation`
runs with `-e phase after`. Both use this control endpoint, perform actual touches and
check delivery at the recording helper. Android captures land in the debug app's files.
Disable app analytics and press sounds; boot Android without audio. Use fresh debug-app
data for each Android compatibility scenario so a ticket from an earlier recording
session cannot replace the QR join under test.

To compare with an unchanged desktop checkout, pass its runtime directory via `--runtime`
and start the fixture with `--port 49510`. Use phase `baseline` with unchanged clients or
phase `baseline` (iOS) / `legacy` (Android) with changed clients. Phase `legacy-new` runs
an unchanged client against the changed desktop on ports 49513–49515 and checks SEND.

For the failing-before check, run the `after` phase against a preserved unchanged app:
it receives the compatibility surface and reports zero immediate events instead of two.
Do not substitute the real desktop helper when running these tests.

## Holds and cancellation

The desktop class tables run in `desktop-input-classes.test.mjs` and
`desktop-surface-classes.test.mjs`. Use a temporary state directory and the reserved-port
import when running them. The tests use recording helpers; they never post native input.

Every utility key, including live and legacy Enter/Tab/Escape/Backspace/arrows and
Trackpad click pulses, honors the shared hold union. A pulse for a key or button
already held by this phone or another phone is suppressed. Queued utility commands
check that union when dispatched, since a hold may have arrived while they waited.
The helper independently guards a `tap` with its physical held-key set.

`edit` is the deliberate exception. It performs one synchronous replacement on the
helper actor, outside physical hold accounting. It may post the requested Backspace
presses even while another contribution holds Backspace: those downs are marked as
repeats, with no up or extra restoring down. It clears event modifier flags for the
replacement and borrows an unheld virtual code for paired Unicode packets. It must
never mutate the held-key set, lift held Backspace/A/modifiers, add a restoring
Backspace press, or expand the edit into separately queued native commands. Legacy
SEND text also uses an edit, with zero deletions. Exact application-specific Unicode
deletion and actual CoreGraphics delivery still require hardware validation.

Only one typing command may cross the helper pipe before acknowledgement. Boundary
cleanup discards pending commands for the affected phone, cancels a pending saved
switch, and clears its touch state and momentum. Helper reset/exit/replacement discard
the entire typing queue; stale acknowledgements cannot drain a new generation.
Backpressure from any helper write blocks further typing dispatch until drain.
Drain, error and acknowledgement callbacks from a retired helper cannot affect its
replacement.
A phone's cancellation preserves other phones' pending commands and sustained holds.

An already dispatched edit cannot be recalled. It may finish once after a boundary;
its acknowledgement must not release cancelled commands or replay the edit. Because
an edit is synchronous, a helper reset cannot interrupt half a replacement. Tests
keep this one-command limit explicit instead of claiming that pipe writes are
cancellable. Utility repeats waiting in the bridge remain cancellable.

A saved switch checks its cancellation token before and after the disk write. If it
retires during that write, the serialized store restores the previous saved state
before processing the next change. Input received during the switch has no effect.
Feature claims only select supported surface fields; they never approve a seat or
grant plain/remote connections system input. Malformed feature lists are rejected,
unknown names are filtered, and a resumed connection negotiates its own feature set.
