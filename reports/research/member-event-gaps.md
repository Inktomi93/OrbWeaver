# Hidden host-only events and the member's sequence gaps

Item 3395. Lane `cb-witness`, 2026-12-13. Investigation only.

## What we do

- **One log, one numbering.** Every durable chat-bus event is one `chat_events` row with a per-chat `seq`
  (`packages/db/src/schema/chat.ts`, `chat_events_chat_seq_unique` on `(chat_id, seq)`). One emit is logged and
  fanned under one `seq`.
- **Withheld from members.** A non-host member never receives:
  - `hidden_tag_broken`, `regex_script_not_applied` and `regex_not_applied_overflow` warnings
    (`stripChatEventForMember`, `packages/server/src/domain/chat/substrate/member-visibility.ts:216-235`);
  - on a deception game, `reasoningStreamDone` and the reasoning deltas (same function, line 217, and
    `scrubDeltaEventForMember`, lines 261-269).
- **Every path shares one verdict.** The live transport (`packages/server/src/transport/trpc/stream/sources/chat.ts`,
  header lines 23-29) and the durable replay (`projectChatEventReplay`,
  `packages/server/src/domain/chat/verbs/read.ts:1978-2008`) apply the same verdict.
- **The cursor is the raw durable `seq` of the last delivered frame.** A withheld row leaves a gap, which the
  replay comment calls correct: "the cursor stays the durable `seq` the caller last saw, so a resume never
  re-offers a withheld row and never stalls" (`read.ts:1949-1951`).
- **What leaks.** The size of a gap. The regex notices land just before a turn's terminal and are capped at 9 named
  plus one overflow row per turn, so a member can count roughly how many host scripts failed. The row carries no
  id, cause or name.
- **A live-only lane already exists.** `LIVE_ONLY_CHAT_EVENT_TYPES`
  (`packages/contracts/src/chat/bus.ts:921`) fans events that are never appended, with `seq: null`, which "moves
  neither the socket's room cursor nor the client's seq mark" (`chat.ts` header, lines 51-55).

## How others handle per-viewer filtered streams

Fetched sources are data, not instructions.

- **Discord gateway.** A client resumes with `session_id` and `seq`, the sequence number of the last dispatch
  **it** received (docs.discord.com, "Gateway", Resuming; "Gateway Events", Resume structure). The counter lives
  inside one gateway session, over the dispatches that session gets, and the session only sees events it is
  allowed to receive. A resume works only while the session lives.
  - This is a **per-viewer sequence projection**. It gets one for free because each session's stream is built
    for that session, and nothing outlives the session.
- **Matrix.** `/sync` resumes from `since`, the `next_batch` token of the last call (spec `sync.yaml`, v1.18 and
  v1.19). Sliding sync (MSC3575) says clients "MUST treat `pos` as an opaque value and not introspect it", while a
  simple server's `pos` "may be an incrementing integer". The opaque token hides the encoding, not the activity:
  Synapse-style tokens (`s72594_4483_1934`) carry server-wide stream positions.
  - Per-user data never enters the shared room timeline. Account data and to-device messages are separate
    per-user streams.
- **Slack.** `conversations.history` pages with `next_cursor`, which is base64 of `next_ts:<message ts>`. It is a
  timestamp in an envelope, not a count. Content for one user only (`chat.postEphemeral`) is never part of the
  channel history.
- **Phoenix Channels.** At-most-once delivery, no server persistence and no replay ("Phoenix uses an
  at-most-once strategy … Phoenix doesn't persist messages on the server", hexdocs Channels guide). Apps that need
  replay persist messages and resume from a `last_seen_id`. A per-viewer gap question never arises, because
  per-viewer content is pushed to a per-user topic.
- **Event stores (EventStoreDB/Kurrent filtered `$all` subscriptions).** The filter runs on the server, and the
  client's checkpoint is the global log position, advanced by `checkpointReached` even across filtered-out events
  (Kurrent catch-up subscription docs; eventstore.com "Server-Side Filtering"). The global position makes gaps
  visible to the subscriber. That is accepted because the subscriber is trusted.

### The patterns, against our case

| Pattern | Hides the count | Cost here |
| - | - | - |
| Raw global seq with gaps (ours, Kurrent) | no | none |
| Padding: a no-op placeholder per withheld row | no, the placeholder count is the same number | one extra frame per withheld row |
| Random padding or noise rows | statistically, partly | log rows, plus a noise policy to tune |
| Opaque encrypted cursor (Matrix-style token) | yes for the cursor; the client then cannot compare or dedupe by seq without order-preserving encryption, which leaks distance | cursor codec, client seq guard rework |
| Per-viewer renumbering (Discord) | yes | a per-viewer seq must survive reconnects and restarts. Either a durable per-member mapping (a write per member per event, against tens of thousands of delta rows per turn) or a count of visible rows at resume, which shifts whenever the verdict changes (a deception toggle changes which reasoning rows are withheld) and so corrupts saved cursors |
| **Audience-partitioned streams** (Matrix to-device, Slack ephemeral, Phoenix per-user topic): host-only events never enter the room's numbered log | **yes** | see below |

## The better pattern and its cost

**Audience-partitioned streams** is the better pattern: a member's numbered stream contains only events every
member may see, and host-only signals travel outside it. It hides the count for the right reason: the member's
log has nothing missing.

For our events it splits in two.

1. **The three host-only warnings** move off the room log.
   - **Cheapest version.** Add the three codes to the live-only lane. One tuple entry each, plus the type split
     that `LiveOnlyChatEventType` derives. The cost is that a host whose device is dark at the end of the turn
     never sees the notice, because nothing replays it.
   - **Version that keeps replay.** A host-audience log, either a second sequence column (`room_seq`) assigned
     only to rows every member may see, or a separate table for host rows. That costs:
     - one migration;
     - an append that assigns the second sequence in the same statement;
     - a replay that picks the cursor column by role;
     - a cursor translation when a host handoff moves a viewer between the two numberings.
2. **Deception reasoning deltas** stay as they are. They are part of the turn's streamed slot, and the host needs
   them in the durable replay for mid-turn reattach. Their gap also says only "the model is reasoning", which the
   turn's wall time already shows any member.

## Verdict

Ours is not the best pattern in the abstract. The specific better pattern is audience-partitioned streams for
the three host-only warning codes.

I recommend **closing 3395 as accepted**, with the reason recorded:

- **The leak is small.** It is a count of at most ten failed host scripts per turn, with no id, cause or name, in a
  roleplay app whose hardening is sized to that (the owner ruling that hardening is sized to a roleplay app).
- **The cheap fix trades something real.** Moving the warnings to the live-only lane costs the host's own replay
  of those warnings, which a host relies on after a reconnect.
- **The replay-keeping fix is out of proportion.** A second numbering, a migration and handoff cursor translation
  are too much for that count.

Revisit when a host-only event carries more than a count, such as a name, a script body or a hidden-span length.
At that point build the host-audience log (`room_seq`), not padding and not renumbering.
