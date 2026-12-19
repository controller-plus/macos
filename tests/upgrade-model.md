# Input ownership

The adapter keeps one input contract per retained socket incarnation. Peer
replacement and button negotiation do not create a new socket incarnation.

| State | Input route | Transition |
| --- | --- | --- |
| `socket` | Retained socket | A valid socket wire packet or JSON with `inputEpoch` and `inputSeq` proves the common packet order. Begin alone waits for that proof. |
| `legacy` | Socket or peer, with one packet sequence | Wire snapshots can use the peer without numbered buttons. |
| `offered` | Retained socket | A valid socket begin activates numbered buttons after packet identity is known. |
| `ordered` | Socket or peer | Shared packet identities order analog snapshots; contiguous revisions order buttons. |
| `socket-only` | Retained socket | Accepted JSON without a shared identity pins this incarnation to the socket. Begins, receipts, replacement peers and changed epochs cannot promote it. A new socket incarnation clears the pin. |

Do not compare independent JSON and peer counters. The phone may send another
JSON packet after begin while the activation receipt is in flight. An unidentified
peer cannot take over before that packet arrives. Numbered button records can
still drain over the retained socket after a peer closes.

The 3,000-seed desktop model schedules that last JSON after faster peer traffic,
with and without shared identity and with snapshot-only and numbered contracts.
It also checks every distinct native button vector in each generated batch,
invalid/gapped records, same-link contracts, expiry and failed-peer disposal.
Fence replay checks every intermediate native button vector, including the
queued direct snapshots. Generated boundaries also reject an orphan `inputSeq`,
replacement-peer consumption of an older candidate, a begin on the reliable
peer, and non-numeric snapshot axes.
Phone models serialize JSON before activation and deliver it after a newer peer
packet, check epochs and future receipts, and inspect actual wire/record output.
The iOS model disables the automatic heartbeat and explicitly ticks fresh
connections with the same simulated clock used by its pacer and watchdog.
See `mutations/README.md` for the retained mutation runner and hosted-test limits.
