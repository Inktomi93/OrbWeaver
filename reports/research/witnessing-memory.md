# Witnessing memory: what we claim, what runs, and what to build

Items 3235 and 3033. Lane `cb-witness`, 2026-12-13. Investigation only; no product code changed.

## The short answer

The owner is right: our witnessing system does not work the way we say it does.

1. **Default rooms apply no witnessing at all.** Per-speaker witnessed recall runs only when the room's
   `cardScope` is `"scoped"`. The shipped default is `"merged"`. Every default group room recalls the shared
   bucket with no horizons, so a character seated late recalls every scene from before it arrived.
2. **Where witnessing does run, it only filters `{{memory}}`.** The late joiner's prompt still carries the
   verbatim history from before it joined, plus the room's compaction summary. Our own test says this in a
   comment.
3. **The predicate is overlap, not containment.** A block or a consolidation that starts before the join and
   ends after it passes whole, so pre-join scenes leak through it.
4. **The per-character buckets are copies, not perspectives.** Each one holds the same objective summary of
   the same blocks. In default rooms they are built and never read. In scoped rooms the speaker gets the same
   scene twice, once from each bucket.
5. **3235 is mis-framed, as the owner suspected.** Recall runs for the speaking character, never for a human.
   Memory reaches a member only through the model's replies, which are room-plane by D106, and through the
   memory view, which is already floored by containment.

A door that seats a character mid-story does exist and is live (see "How a character enters a room"). The
sibling lane's note said no such door exists. That was true only inside its 3033 handoff setup.

## What our law claims

- **D55** (`docs/adr/0055-memory-system-defaults-and-principles.md`, the Decision paragraph):
  - "Scoped per-character memory + the join/leave WITNESSING predicate (`joinSeq`/`leftSeq`, not
    `excludedFromPrompt`) + membership-gated cross-chat search are built in full."
  - "recall = shared bucket ∪ speaker's own bucket, witnessing-filtered".
  - "Build + recall run host-only (`runAsUserId`); members still get the recall via the shared prompt."
- **D106** (`docs/adr/0106-chat-read-visibility-uses-presence-interval-clamp.md`, Decision):
  - "the member floor and character witnessing share the ONE interval algebra `[joinSeq, leftSeq)`
    (join-INCLUSIVE …)".
  - "**The prompt is the room's; the transcript is the reader's**: turn assembly is deliberately unclamped — the
    floor is a transcript right, not a knowledge wall".
- **`docs/law/Knowledge-Cluster.md`**, the paragraph after the hub-score seam: "Recall semantics (the 5 modes,
  tiered bridge, witnessing, egocentric scoping, …) are carried in full by the `chat/memory` code headers".
- **`docs/law/Tier-1-DB.md`**, Esoteric item 3: the shared bucket row carries "the room-designated witnessing
  character's id (or the synthetic group-as-character …)".
- **`docs/law/Spine-Identity-and-Auth.md`**, the host's three options to limit: the D16 history floor is a
  per-member visibility value; the host is never clamped.
- **Public copy** (`/home/inktomi/Desktop/orbweaver-thread-revamp.md`, Memory): "each character keeps its own
  memory."
- **Code headers that restate it**:
  - `packages/server/src/domain/chat/memory/generate/substrate/witnessing.ts:4-5`: "A character genuinely cannot
    recall a scene it wasn't in".
  - `packages/server/src/domain/chat/memory/recall/recall.ts:6-8`: "witnessing-filtered by the speaker's join/leave
    horizons — a character can't recall a scene it wasn't in".
  - `packages/server/src/domain/chat/engine/engine.ts:2212-2213`: "a late joiner never recalls scenes before it
    arrived".

## What the code does

### Where horizons come from

- `chat_participants` holds one row per presence episode of a character: `joinSeq`, `leftSeq`
  (`packages/db/src/schema/chat.ts:710`). A re-add mints a new row (era-per-row), so a kick followed by a re-add
  yields two intervals.
- `loadWitnessHorizons` (`packages/server/src/domain/chat/memory/persistence/queries.ts:207-214`) returns those
  intervals for one `(chatId, characterId)`.
- `spanWitnessed` (`packages/server/src/domain/chat/memory/generate/substrate/witnessing.ts:15-21`) returns true when
  a span **overlaps** any interval: `joinSeq <= seqEnd && (leftSeq === null || leftSeq > seqStart)`.

### The build: digests written after a turn

`buildTurnMemory` (`packages/server/src/domain/chat/memory/generate/turn.ts:13-65`):

- In a room with more than one character, it builds the shared group bucket with **no horizons** (lines 32-44).
- It builds one scoped bucket for **every** seated character, each gated by that character's horizons
  (lines 49-64). This happens whatever the `cardScope`.
- `planDigests` (`packages/server/src/domain/chat/memory/generate/digests.ts:249-250`) cuts canon into fixed
  `blockSize` blocks (`sliceBlocks`, `packages/server/src/domain/chat/memory/generate/substrate/transcript.ts:101`).
  It keeps a block for a scoped bucket when the block's span **overlaps** the character's presence. A block that
  straddles a join is summarized whole, pre-join lines included.
- The summarizer prompt has no point of view. `digestUserPrompt`
  (`packages/server/src/domain/chat/memory/generate/substrate/prompts.ts:26-28`) sends the transcript. The system
  prompt is the room's `chat.memory.digestSystem` slot. So a character's bucket holds the same objective summary
  as the shared bucket, for a subset of blocks. Every block of a group room is summarized N+1 times.
- Consolidation per bucket (`digests.ts:621-693`) groups children by `floor(blockIdx / fanOut)` and writes a parent
  only over a complete group.

### Recall: building `{{memory}}` for a turn

1. **Round-level recall** (`gatherMemory`, `packages/server/src/domain/chat/assembly/gather.ts:200-263`). The key
   is the synthetic group character, or the first character when there is none (line 224). It calls
   `recallMemory` with **no `witnessing`** (lines 244-262).
2. **Per-speaker re-run** (`resolveSpeakerMemory`, `packages/server/src/domain/chat/engine/engine.ts:1869-1895`). It
   is gated at line 1872: `prep.shape?.cardScope !== "scoped"` returns the round-level memory unchanged. Only a
   scoped per-speaker turn loads the speaker's horizons (line 1878). It then recalls with
   `scopedCharacterId: speaker` and `groupCharacterId: shared` (lines 1879-1890).
3. **The default is merged.** `groupConfigSchema` defaults `cardScope` to `"merged"`
   (`packages/contracts/src/chat/metadata.ts:162`), and `DEFAULT_GROUP_CONFIG.cardScope` is `"merged"` (line 247).
   A narrator room maps to `"merged"` (`packages/server/src/domain/chat/engine/round.ts:82`). **Result: in every
   room that has not opted into scoped cards, no turn applies witnessing.**
4. **Inside `recallMemory`** (`packages/server/src/domain/chat/memory/recall/recall.ts:48-130`):
   - pool = shared bucket ∪ the speaker's bucket (lines 64-67);
   - drop struck digests (line 72);
   - `filterPool` (lines 249-301) resolves each digest's seq span through `loadSegmentSpans`
     (`queries.ts:223-241`). That reads `chat_segments`, a different table keyed per embed generation, so it
     folds every generation's segments (the 3033 defect).
   - It then applies `spanWitnessed`, which tests overlap (line 279). A tier-k consolidation that touches one
     witnessed message is admitted whole.
5. **Duplication in the scoped path.** `computeBridge` (`packages/kit/src/recall/index.ts:50-58`) bridges each
   bucket separately. `mixA` takes tier 0 from the whole union (`recall.ts:350-352`). Both put the shared bucket's
   digest and the speaker's digest of the same block into one prompt.

### The verbatim history

- A scoped turn folds other characters' rows into attributed user lines (`scopeHistoryToTarget`,
  `packages/server/src/domain/chat/assembly/shape.ts:186-205`, applied at lines 566-569). It never drops a row that
  falls outside the speaker's presence. A merged turn ships canon as it is.
- The witnessing test says so outright:
  `tests/server/domain/chat/memory/persistence/scoped-digest-horizon.int.test.ts:150`, "The whole history is in the
  prompt, so a digest with its span clears witnessing and stops at the live window."
- The pre-turn compaction overlay (`engine.ts:2217`) is room-wide. Its summary of the covered rows reaches every
  speaker.
- This is what D106 ordered ("turn assembly is deliberately unclamped"). That ruling was written about humans,
  but its words cover characters too.

## The gaps between law and code

| # | Law or copy says | Code does | Evidence |
| - | - | - | - |
| G1 | "each character keeps its own memory", "a late joiner never recalls scenes before it arrived" | Only `cardScope: "scoped"` turns filter recall; the default `merged` and narrator turns recall everything | `engine.ts:1872`; `metadata.ts:162,247`; `gather.ts:244-262` |
| G2 | "A character genuinely cannot recall a scene it wasn't in" | The verbatim history and the compaction summary carry pre-join scenes to the speaker in every mode | `shape.ts:186-205`; `scoped-digest-horizon.int.test.ts:150`; `engine.ts:2217` |
| G3 | Witnessing is a presence test | The overlap predicate admits a straddling block or consolidation whole, pre-join lines included | `witnessing.ts:15-21`; `digests.ts:250`; `recall.ts:279` |
| G4 | The member view and witnessing "share ONE interval algebra" | The member memory view uses containment (`strikes.ts` header: "containment, not overlap"); recall uses overlap | `packages/server/src/domain/chat/memory/strikes.ts:11-14,208`; `recall.ts:279` |
| G5 | "Scoped per-character memory … built in full" | The per-character bucket is the same perspective-free summary, built for every character and every block in every room; merged rooms never read it | `turn.ts:49-64`; `prompts.ts:26-28` |
| G6 | recall = shared ∪ own, a coherent pool | The scoped union recalls one scene twice, once per bucket | `recall.ts:64-67,350-358`; `kit/src/recall/index.ts:50-58` |
| G7 | A digest's span is the block it summarizes | Spans come from `chat_segments` folded across embed generations, so a block can resolve to another generation's wider span (3033) | `queries.ts:223-241` |

## How a character added mid-story enters a room today

- **The door is live.**
  - The tRPC `chat.addCharacterToChat` (`packages/server/src/transport/trpc/routers/chat.ts:924-927`) calls
    `createAddCharacterToChat` (`packages/server/src/domain/chat/verbs/participants.ts:815-911`).
  - The client hook `useAddCharacterToChat` (`packages/client/src/features/chat/hooks/use-roster-mutations.ts:13`)
    drives it from the roster.
  - RPG actor promotion also seats through it (`packages/server/src/domain/rpg/tools/rounds/promotion.ts:118`).
- **What the verb does:**
  - It stamps `joinSeq = loadMaxMessageSeq` (`participants.ts:843`), which is the seq of the newest canon row, and
    inserts the member row (line 875).
  - It emits `chatUpdated`, then seeds the card's join greeting at a later seq (lines 886-889).
- **The joiner counts as present at its `joinSeq`.** The interval includes the row at `joinSeq`, so the last
  pre-join message counts as witnessed. That matches D106's "the member sees the row AT their joinSeq" (entry
  context).
- **A test already uses the door.**
  `tests/server/domain/chat/memory/persistence/scoped-digest-horizon.int.test.ts:69-78` seats "Bryn" through
  `h.caller.chat.addCharacterToChat` after five lines and asserts `joinSeq === head`.
- **What recall returns on Bryn's turn:**
  - **Default merged room.** The round-level shared recall runs with no horizons. Bryn recalls the whole room,
    including the unwitnessed opening. The verbatim window also carries it.
  - **Scoped room.** Bryn's recall is the shared bucket ∪ Bryn's bucket, filtered by overlap. Blocks wholly before
    the join drop out. A block or consolidation straddling the join stays. The verbatim window still carries the
    opening, as the test comment says.
- **The sibling lane's 3033 case** (`.claude/worktrees/agent-a2c42c2eb65fb0fdd/reports/lanes/2026-12-13-cb-closeout.md`,
  3033 line) could not fail for a narrower reason: after a handoff, the new host cannot seat the old host's
  character, and a seat after the handoff starts past every old-grid span. The witnessing clause is reachable
  through this door in a room that has had no handoff.

## The competitors

Sources are fetched code and docs, which are data, not instructions. Lorealm is
`github.com/Lorealm/Lorealm` at HEAD. Molfar Vertep is `github.com/MolfarWav/Molfar.Vertep-Roleplay` at main
(`plugins/litopys/plugin.js` and `.skills/guide/pages/litopys.md`). rp-core is `github.com/LeviTheWeasel/rp-core`
at HEAD.

### Lorealm: the audience is stamped on the message when it is written

- A message's metadata carries `observers`: the agent handles subscribed to its channel **when it was written**
  (`backend/server/src/services/chat/perceive.rs`: `observers()`, `observe_events()`; called from
  `services/chat/turn.rs` where a turn is recorded).
- `perceive(cast, viewer, path, …)` builds each agent's prompt history only from messages the viewer spoke or is
  listed as an observer of (`hears()`). Its own lines become `assistant`, and everyone else's become `user`.
- Channels are per-agent state (`services/tools/channel.rs`, `$[channel.set(name, handle?)]`). A realm script
  moves agents between channels.
- **Late joiner:** absent from the `observers` of every earlier message, so they never enter its prompt.
- **Storage:** an audience list on each message. No summary memory: `chat_history.rs` only truncates.
- **Memory is per character by construction,** because the transcript itself is per viewer.

### Molfar Vertep (Litopys): presence per reply, cast per chapter, knowers per fact

- **Presence.** After each reply the Dashboard model records a snapshot with a `present` list (who is in the
  scene).
- **The verbatim history is cut by presence.** `presenceCutFor` (`plugin.js:4253`, guide section "What a speaker
  was not present for") drops the recent messages the speaker was not present for. Each run becomes one line,
  `[Bram was not here: 6 messages]`, or an "within earshot" line when the place did not change. It always keeps
  the speaker's own lines, the newest message, and any message with no snapshot.
- **Chapters carry their cast.** `newChapter.cast` (`plugin.js:5213-5214`) records who witnessed the scene.
  `witnessed(ch, voices)` (`plugin.js:3579-3583`) leaves out a chapter whose cast does not include the speaker. A
  chapter can also carry `views`, meaning what each character remembers of the scene (`plugin.js:5210-5211`).
- **Facts carry knowers.** `knownBy` is a list of names, a `group:` token, or `"all"`. `suspectedBy`,
  "Kept secret" and "Can prove it" extend it. `knownTo(item, knowers)` (`plugin.js:8616-8618`) filters facts and
  turning points into a reply. The chapter model adds a new knower when the story shows someone learning a fact.
- **Scope of the rule.** On by default for group replies, and selectable per chat. It does not apply to a
  narrator turn, a roster turn or a "write my line" turn. A narrator turn instead gets a short "who knows what"
  brief.
- **Late joiner:** absent from earlier snapshots, so the cut and the chapter-cast filter both exclude them. They
  learn an old fact only once the chapter model records them as a knower.
- **Storage:** presence on per-reply snapshots, `cast` and `views` on chapters, knowers on facts. One shared
  record per chat, filtered per speaker. This is in-fiction presence (who is in the scene), not roster
  membership.

### rp-core (Compendium)

Solo only: "solo chats only, no group chats yet" (`/home/inktomi/Desktop/rp-core-thread.md:25`). Compendium
entries record participants and a character's memories (`src/agents/compendium/entry-types.ts`, the `event` and
`character.*` shapes). No witnessing filter exists, and solo play needs none.

### What they agree on

Both apps that do this for real filter the **whole** speaker prompt: Lorealm the transcript, Molfar the
transcript, chapters and facts. Neither filters only the summary. Both keep **one** record per room and filter it
at read time per speaker; neither keeps duplicate per-character summaries. Molfar's in-fiction presence and
per-character views are a second level above roster presence.

## Recommended design

**Goal:** on a turn voiced by one seated character, everything the prompt carries about the room's past comes
from what that character witnessed.

### 1. Presence source: keep the roster intervals

- **The data is already there.** `chat_participants` character rows already give an exact presence interval per
  episode, durable and era-per-row. For roster presence this matches Lorealm's write-time `observers` stamp: the
  witnesses of seq `s` are exactly the characters with an interval covering `s`. No per-message column is needed.
- **Messages carry nothing new.**
- **In-fiction presence is a later step.** A seated character who stepped out of the scene is Molfar's second
  level. It needs a model-written presence record, so it is an idea item, not part of this build.

### 2. Digests: one room bucket, an exact span, blocks that never straddle a roster change

- **Exact span.** Each `chat_digests` row carries its own `seq_start` and `seq_end`: tier 0 its block's span,
  tier k the span of its children. Every reader uses the digest's own span: recall's witnessing and live-window
  tests, strikes, and the member view. Spans no longer come through `chat_segments`, which removes G7, the 3033
  cross-generation union, by construction.
- **Blocks cut at roster changes.**
  - `sliceBlocks` also cuts at every roster-change seq, meaning each character's `joinSeq` and `leftSeq` in the
    chat. Every tier-0 block then has one uniform witness set.
  - Joins and leaves land at the canon head, past every settled block (the cutoff is `maxSeq - verbatimWindow`),
    so a new cut only re-shapes blocks that are not yet digested.
  - Deleting or editing canon already re-shapes the grid, and the content-hash self-heal plus the shrink reclaim
    handle it.
- **Containment, everywhere.** A digest is in character `c`'s memory when `[seq_start, seq_end]` lies inside one
  of `c`'s presence intervals. This is the predicate the member view already uses (`strikes.ts:11-14`). It closes
  G3 and G4.
  - A consolidation spanning a join is invisible to the joiner. Because `filterPool` runs before `computeBridge`
    (`recall.ts:73` then 356), the bridge descends to the children that character did witness, so nothing it saw
    is lost.
- **One bucket.** Group rooms keep only the synthetic group bucket and stop building per-character buckets. Solo
  rooms keep the character's bucket. This removes G5 (N+1 summarize calls per block) and G6 (duplicate scenes).
  `scopedCharacterId` stays as the bucket key.
- **The witness set is derived, not stored.** It is a pure function of the stored span and the intervals.
  Storing it would only open a second copy that can disagree.

### 3. Recall: witnessed for every one-character turn

- **Drop the `cardScope` gate** at `engine.ts:1872`. Any turn voiced by one seated character runs the witnessed
  recall with that character's horizons, merged or scoped. Solo characters have `joinSeq` 0, so nothing changes
  for them.
- **Narrator and multi-voice turns stay room-plane.** One generation voices every present character, and
  filtering it would starve the others. This is the line Molfar draws too. An optional "who witnessed what" note
  for the narrator is a follow-up idea.
- **Agent seats** have no memory, as today.

### 4. The rest of the prompt: witnessed too, visibly

For a one-character turn:

- **History.** Assembly drops canon rows outside the speaker's intervals and replaces each run with one marker
  line from a new prose slot, Molfar's `[X was not here: N messages]` shape. The speaker's own rows and the
  newest row always stay.
- **Compaction.** The compaction summary is dropped when its covered span is not contained in the speaker's
  presence. Recall covers what the speaker did witness.
- **Lorebook scans** read the clamped window, so lore keyed on unwitnessed text does not fire.
- **What stays room-plane.** Game state (RPG planes) and the character's own card stay room-plane. They are
  present state, not witnessed history: D106's "present-state baseline" idea.
- **It is a setting, not hidden prompt magic.** The behaviour needs a room switch, "Characters remember only what
  they saw", default on, with Preview showing the marker lines as their own parts. This follows the
  no-hidden-prompt-magic ruling.

### 5. Members (humans) and the floor

- **Two separate axes:**
  - The D16 floor is a **viewer-plane** right: which bytes a human may read.
  - Character witnessing is a **room-plane, per-speaker** input rule: what the model is given while voicing one
    character.
  - They share `spanWitnessed`'s interval shape, and with this design the same containment test, but they never
    share a subject.
  - A from-join member reading a reply in which a founding character mentions a pre-join scene is correct under
    D106, and witnessing does not change that.
- **The one touch point is impersonate** ("write my line" for a member's persona). It is a model generation
  delivered to that member, so a from-join member's draft could draw on pre-floor history. D106 already accepts
  this ("not a knowledge wall"), and Molfar excludes "write my line" from its cut too. Keep D106 and record the
  case.
- **3235's answer:**
  - Memory never reaches a member as memory. Recall runs host-only for the speaking character (D55;
    `RecallMemoryArgs.hostUserId`, `packages/server/src/domain/chat/contract/memory.ts:344-345`).
  - The model's replies are canon the member reads under D106.
  - The memory **view** is the only memory surface toward a member, and it is already floored by containment
    (`strikes.ts:11-14,208`), covered by `tests/server/domain/chat/memory/memory-strikes-fork.int.test.ts` among
    others.
  - Recommended ruling: memory in the prompt is room-plane and exempt from the floor; the memory view is floored.
    Close 3235 on that ruling.

### 6. The ruling fork this design needs

- It amends **D55's** "recall = shared bucket ∪ speaker's own bucket" to one bucket with containment.
- It narrows **D106's** "the prompt is the room's" for one-character turns. The human floor is unchanged.
- **My default:** build it as above, record the amendment in a new ADR that cites both, and leave D106's human
  clause intact.
- **Deadline:** before any lane picks up the build item below.

### 7. Migration (sketch, not written)

One numbered migration, generated on main:

1. `ALTER TABLE chat_digests ADD seq_start integer` and `ADD seq_end integer`.
2. Backfill tier-0 rows from `chat_segments` of the **same `generation_id`**:
   `min(seq_start)` and `max(seq_end)` per `(chat_id, block_idx, generation_id)`. Backfill tier-k rows from their
   tier-0 descendants' min and max in the same generation and bucket.
3. Delete any digest the backfill could not span, plus every per-character bucket row in a group room (where
   `scoped_character_id` is not the room's synthetic group character). The self-heal rebuilds what is missing on
   the next pass. The new grid cut at roster changes re-shapes only the straddling blocks, and their content hash
   changes, so the self-heal re-summarizes exactly those.
4. Rebuild the table to `NOT NULL` plus `CHECK (seq_end >= seq_start AND seq_start >= 0)` (a SQLite table rebuild;
   stamp columns stated per `.claude/rules/db.md`).
   - The alternative is to leave them nullable with a reader that fails closed. That keeps a null arm forever, so
     the rebuild is better.

The owner's install has real group chats, so step 3 costs one re-summarize of the deleted rows on the owner's
summarize connection. The backfill estimate (`packages/server/src/domain/chat/memory/backfill/estimate.ts`) can
price it before the migration ships.

## Board items to mint

```json
[
  {
    "title": "A character's turn recalls only digests it witnessed, in every room",
    "kind": "bug",
    "scores": "3,3,2,2,2",
    "plan": "stored-data-integrity",
    "area": "chat",
    "what": "Per-speaker witnessed recall is gated on cardScope 'scoped' (resolveSpeakerMemory in packages/server/src/domain/chat/engine/engine.ts), and the default is 'merged' (packages/contracts/src/chat/metadata.ts), so default rooms apply no witnessing. The predicate is overlap (spanWitnessed in packages/server/src/domain/chat/memory/generate/substrate/witnessing.ts), so a straddling block or consolidation leaks pre-join scenes. Digest spans come from chat_segments across embed generations (loadSegmentSpans). Build per reports/research/witnessing-memory.md §2-3: seq_start/seq_end on chat_digests, blocks cut at roster-change seqs, one room bucket, containment, witnessed recall on every one-character turn.",
    "why": "The owner's rule: a character joining late recalls only what it witnessed. Our copy says each character keeps its own memory; the code only does that in opt-in scoped rooms, and leaky there.",
    "done": "A composed-root case seats a character through chat.addCharacterToChat mid-story in a default (merged) room; on its turn the recall trace admits no digest whose span starts before its joinSeq, and a founding character's turn admits them. A straddling consolidation is absent for the joiner while its witnessed children are present. Red before the fix. Supersedes the witnessing clause of 3033."
  },
  {
    "title": "A character's turn carries only the history it witnessed",
    "kind": "work",
    "scores": "3,3,3,2,2",
    "plan": "stored-data-integrity",
    "area": "chat",
    "what": "Assembly ships canon unfiltered to every speaker (shape.ts scopeHistoryToTarget folds rows but drops none; the compaction overlay is room-wide). For a one-character turn, drop canon rows outside the speaker's presence intervals and replace each run with one marker line from a new prose slot; drop a compaction summary whose span the speaker did not witness. Behind a room setting, default on, with the marker lines shown in Preview. Narrator and multi-voice turns stay room-plane.",
    "why": "Witnessed recall is moot while the verbatim window and the compaction summary hand the model the scenes the character never saw; Lorealm and Molfar both filter the whole speaker prompt.",
    "done": "A composed-root case: a character seated mid-story speaks; the provider request carries no pre-join row text and carries the marker line; a founding character's request carries the rows; switching the room setting off restores them. Preview lists the marker part. Red before the fix."
  },
  {
    "title": "Record the witnessing ruling: one room bucket, containment, and the per-speaker prompt",
    "kind": "decision",
    "scores": "2,3,2,1,1",
    "plan": "stored-data-integrity",
    "area": "chat",
    "what": "Amend D55 (recall = shared bucket ∪ speaker's own bucket) to one room bucket filtered by containment, and narrow D106's 'the prompt is the room's' for one-character turns while keeping the human floor clause. Evidence and design: reports/research/witnessing-memory.md.",
    "why": "The two items above contradict recorded rulings; they land only with a decision record.",
    "done": "A new ADR cites D55 and D106, states the amendment, and the Knowledge-Cluster recall paragraph points at it."
  },
  {
    "title": "The owner rules whether memory reaches a member under from-join history (answer: room-plane, view floored)",
    "kind": "decision",
    "scores": "2,3,2,1,1",
    "plan": "authorization-and-visibility",
    "area": "chat",
    "what": "Rescope 3235: recall runs for the speaking character, host-only (D55); memory reaches a member only through replies (room-plane, D106) and through the memory view, which buildMemoryView floors by containment (packages/server/src/domain/chat/memory/strikes.ts). Record that memory in the prompt is exempt from the floor and the memory view is floored.",
    "why": "The owner: recall runs for the characters, not the humans; the item asked the wrong question.",
    "done": "3235 lands with the ruling and cites the existing floored memory-view case in tests/server/domain/chat/memory/memory-strikes-fork.int.test.ts."
  },
  {
    "title": "Characters can be present in the room but absent from the scene",
    "kind": "idea",
    "scores": "2,2,3,1,1",
    "plan": "ideas",
    "area": "chat",
    "what": "Molfar records in-fiction presence per reply (a 'present' list) and per-character 'views' of a scene, and filters facts by knowers. Roster witnessing cannot tell a seated character who stepped out. Design a structured presence record (tool output, never parsed prose) feeding the same containment filter.",
    "why": "A seated character who left the scene still witnesses it under roster presence.",
    "done": "A design note in docs/plans/ideas names the structured producer and the filter it feeds."
  }
]
```
