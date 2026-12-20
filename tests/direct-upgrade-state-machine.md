# Connection ownership

This is the desktop input contract. Each phone app documents its transitions in its own CONNECTION.md. See [the Mac companion reference](../docs/reference.md) for setup and supported input.

| State | Event | Result |
| --- | --- | --- |
| Disconnected | Remote join | Keep the seat and pairing. Cancel its previous candidate before installing the new socket. Clear old input, epoch, sequences and activity. |
| Remote | Valid offer | Validate the whole signal with the shared validator and extension checks before the SDK replaces the peer or the adapter installs an epoch. A rejected offer changes nothing. |
| Offered | Legacy input | Deliver checked full snapshots until the ordered socket activates the epoch. |
| Offered | Empty revision-zero begin on the socket | Activate ordered buttons. Unordered snapshots now own analog values only. |
| Ordered | Button batch | Validate the entire batch and contiguous suffix. Apply missing revisions once. Duplicate records neither repeat effects nor refresh activity. |
| Remote | Snapshot or valid identical repeat | Refresh only its owning connection. Shared JSON `inputEpoch`/`inputSeq` and binary sequence identify the same packet. JSON's independent `seq` is never compared with the binary sequence. |
| Remote | Legacy JSON fallback | Accept JSON only while the peer is unavailable, then retire that unorderable peer. Old packets cannot revive when ICE reopens. A fresh peer link can promote; reject legacy JSON then. |
| Remote | Authenticated direct hello | Capture the candidate socket, retained socket, peer, epoch, token and deadlines. The retained connection still owns input. A second candidate cannot replace it. |
| Candidate | Direct input before fence | Validate and queue. Change no delivered input or authoritative freshness. |
| Candidate | Matching proven fence | Apply missing ordered transitions once. Commit only after candidate input also exists. |
| Candidate | Commit | Consume ownership before closing the retained route, replay checked direct snapshots and acknowledge handoff. |
| Candidate | Failure or deadline | Cancel the captured candidate, restore the retained route when live, and remove its boundary and deadlines. |
| Remote or candidate | Socket incarnation changes | Resolve the previous candidate before installing a successor, whether lookup used remote ID or pairing. Close old peer resources and clear input history. |
| Any live input | Authoritative activity exceeds its window | Release every output. Retain ordered history; a checked current refresh can recover it. |
| Fresh input | Watchdog tick | Refresh the checked current native snapshot. Reconciliation keeps key effects unchanged and button revisions are untouched. The helper's own watchdog remains active. |
| Any state | Removal or stop | Dispose candidate and retained transports without acknowledging success; release input and cancel owned work. |

`inputActivity` selects the retained connection during a candidate attempt and
the current connection otherwise. Its window is 1,200 ms for remote input and
1,000 ms for direct input, checked every 250 ms. Candidate traffic cannot extend
either deadline. Native refresh stops with authoritative activity; a bridge or
phone failure still releases through the native helper's one-second watchdog.

`settleHandoff` is the only candidate exit: commit, cancel or dispose. It closes
the captured candidate, never whichever socket happens to be installed later.
The SDK copy is unchanged. Its matching validation fix is supplied separately
to the SDK owner.

The normal suite runs 3,000 seeded model runs. Set `UPGRADE_SEED` to replay one.
The model drives the real adapter, SDK and bridge with recorded transports and
counts timers through cleanup. It checks seat and simulated native output after
every step. Ordered socket roster updates remain ordered; peer input can arrive
late, out of order or after its peer has departed.
