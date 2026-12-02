---
kind: lane-report
lane: automation-join
item: 4482
date: 2026-12-02
status: refuted
---

# 4482 — refuted: a build step reaches no automation trigger

## Verdict

Item 4482 asks for a workload/step ref on the automation trigger payload because "a build's turn fires an
automation". **That producer does not exist.** A build step cannot emit any member of either trigger tuple:
the chat bus is room-keyed and a build has no room, and the four domain events are emitted only by the
character/persona/assets/world-info verbs, which no build tool can reach. Adding `buddyStep` to the trigger
payload would ship a field with zero writers — dead surface, which this repo flags rather than ships.

No product code, contract, schema or test was written. This report is the deliverable.

The item's own diagnosis of the missing seam (no tuple, no event field, no `automation_fires` column,
`handle-event.ts` takes a bus event only) is correct. Its producer premise is not. The nearest real producer
is the **hatch**, and it is not a build step (see "Nearest real producer").

## What a fire needs

Three facts hold the seam shut. Every trigger lives on one of two closed tuples:

- `packages/contracts/src/automation/index.ts:45-64` — `CHAT_TRIGGER_TYPES`, 16 members.
- `packages/contracts/src/automation/index.ts:74-80` — `DOMAIN_TRIGGER_TYPES`, exactly four:
  `character.updated`, `asset.created`, `persona.updated`, `world-info.updated`. The header at `:70-73`
  states an event on no bus is not vocabulary, and the tuple is paired with a tuple-derived DDL CHECK.
- `triggerBusOf` (`:96-113`) classifies by membership only; `resolveTrigger` returns `null` for anything
  else (`fact-resolver.ts:207-219`).

## Arm 1 — the chat bus: every member is room-keyed, and a build has no room

Every `ChatBusEvent` member carries `chatId: ChatId` (`packages/contracts/src/chat/bus.ts:577-793`; e.g.
`messageCommitted` at `:609`, `turnCompleted` at `:671`, `worldInfoActivated` at `:743`, `chatOpened` at
`:777`). The handler reads it straight off the event: `handle-event.ts:252-266`
(`"chatId" in event ? event.chatId : null`), and chat rules are only loaded for a non-null room
(`rulesInterested` `:37-44`; `loadMatchedRules` `:63-77`). A chat event with no room would match no rule by
construction.

The build has no room and runs no chat turn:

- `packages/server/src/domain/buddy/verbs/loop.ts:288` — every build tool call executes with
  `chatId: null` (and `turnId: null`).
- `loop.ts:242` and `:603` call `ctx.runChatTurn`, which is the compose wrapper around the inference
  executor (`packages/server/src/entry/compose/services.ts:1560-1569`). That wrapper's only side effect is a
  wire-capture outcome row when a `buddyStep` is set; it emits nothing.
- `turnCompleted` is emitted only by the chat domain: `domain/chat/engine/engine.ts:2213`,
  `domain/chat/verbs/turn.ts:1291`, `:1414`, `:2818`.

Every chat-bus emit in the tree confirms the same home. `ast-grep` over `packages/server/src` with
`emit({ type: $T, $$$REST })` (`-l ts`): **52 matches, in 8 files, all under `domain/chat/`** — no buddy,
workbench or inference file emits one.

## Arm 2 — the domain bus: four emitters, none reachable from a build

The emit sites are exactly the canon verbs (`ast-grep` form `ctx.emit({ type: $T, $$$REST })` over
`packages`, `-l ts`: **16 matches**, listed below; `rg` cross-check: the same 16 sites plus the 4 type
members in `contracts/src/events/index.ts`):

| Event | Emit sites |
| - | - |
| `character.updated` | `domain/character/verbs/create.ts:141`, `update.ts:106`, `duplicate.ts:124`, `restore.ts:72` |
| `persona.updated` | `domain/persona/verbs/update.ts:57`, `import.ts:76` |
| `world-info.updated` | `domain/world-info/verbs/entries/{create:56,update:103,remove:52,reorder:62,upsert-entries:176}.ts`, `books/update.ts:54`, `attachments/{attach-global:31,attach-to-persona:33,attach-to-character:60}.ts` |
| `asset.created` | `domain/assets/verbs/store.ts:34` |

The build's tool surface is closed and cannot reach any of them:

- The build's own workload events are not a third bus: `WorkloadEvent` is
  `started|progress|stream|failed` (`packages/contracts/src/workloads/events.ts:54-63`), and no workload
  member exists in either trigger tuple (`rg 'workload' packages/contracts/src/automation/index.ts`: 0).
- The tools are `["bash", "write", "edit", "ask_user"]` (`packages/contracts/src/buddy/index.ts:507`),
  offered at `loop.ts:381-384`.
- `write`/`edit` commit **buddy snapshots only** — `agent-tools.ts:165-196` (`commitFiles` →
  `createSessionHistory(...).commitIfChanged(..., { kind: "build" })`), called from `:234` and `:267`.
  That is the buddy's own branch store, not a character/asset/persona/world-info row.
- `bash` runs in a permission-locked child: no network, no child process, an empty environment
  (`packages/workbench/src/bash-child.ts:5-10` — "curl does not exist because no `network` or `fetch` is
  passed"). It cannot call the server's own tRPC.
- `bash`'s host commands are a closed six: `["js", "check", "build", "run", "git", "logs"]`
  (`packages/workbench/src/contract/index.ts:18-20`). `git` commits the buddy's branch, `logs` reads. The
  only domain-reaching one is `run` → plugin `trialRun`, which is **reads-only** and takes no chat
  (`domain/plugin/verbs/trial-run.ts:9-14`, `:72`), and registers nothing on any registrar (`:5-6`).
- The `js` guest holds **no grants, chat or host bridge** (`domain/buddy/verbs/run-workbench.ts:8-13`); the
  shipped test proves its first host call is the sandbox's refusal —
  `tests/server/domain/buddy/verbs/build.int.test.ts:825-851` (`guest:PluginCapabilityError`,
  "plugin capability not granted").

## The build's model turn is not a chat turn

The build's turn is `@orb/inference`'s executor behind the compose wrapper
(`entry/compose/services.ts:1560-1569`), not `domain/chat`'s turn pipeline. The chat engine is where every
chat-bus member is born (`engine.ts:2213`, `turn.ts:1291/1414/2818`), and the build never enters it. The
executor's request/outcome carries a `buddyStep` only for wire capture
(`packages/contracts/src/debug/index.ts:19`); it has no bus emit.

## The fire ledger has no place to put a step

`automation_fires` is id, rule_id, chat_id, trigger_type, outcome, detail, automation_depth, fired_at
(`packages/db/src/schema/automation.ts:204-244`); `FireInsert` mirrors it
(`domain/automation/persistence/fires.ts:21-31`), and `record()` writes exactly that
(`engine/dispatch.ts:125-136`). `ResolvedTrigger` is `{ fact, automationDepth }` only
(`contract/ops.ts:106-110`). Nothing there can name a workload or a step, and nothing upstream of it can
carry one on a build.

## Nearest real producer — the hatch, and why it does not rescue 4482

A buddy **verb** can fire a rule today: `domain/buddy/verbs/hatch-run.ts:172` calls `ctx.storeAsset(...,
automationDepth: 0)`, which emits `asset.created` (`domain/assets/verbs/store.ts:34`), and
`handleDomainEvent` loads owner-global domain rules by type with no chat
(`handle-event.ts:198-232`, `loadMatchedRules:70-72`). It is the only buddy-side `storeAsset` caller
(`rg` over `domain/buddy`: one hit).

But the hatch:

- has no room by design (`hatch-run.ts:5` — "every model call runs as its caller (no room)"),
- writes **no trace record** (`rg 'recordTrace|recordBuddyTrace'` in `hatch-run.ts`: 0),
- carries no `BuddyStepRef` — there is no build, no loop and no step.

So the honest join for that path is a **hatch-run ref**, not a build-step ref, and it is a different item.
A `buddyStep` field on the trigger payload would still have no producer.

## What the ring seam would have needed (surveyed, not built)

For the record, the shape the item described is real and the exhaustive switch is where it would fail
`tsc`:

- `packages/contracts/src/buddy/trace.ts:123-130` — `buddyTraceRecordSchema`, a discriminated union of five
  `kind`s; every arm carries `step: buddyStepRefSchema`.
- `packages/server/src/domain/buddy/trace.ts:38-54` — `recordBuddyTrace`'s switch over `kind`, no default,
  so a sixth arm fails `tsc` until handled. `stepTraceOf`/`readBuddyTrace` join by `record.step.step`.
- `packages/server/src/foundation/observability/rings.ts:18`, `:40` — the ring is process-wide, in-memory,
  capacity 1024 (`BUDDY_TRACE_RING_CAPACITY`); nothing on it survives a restart.
- `packages/server/src/domain/automation/engine/dispatch.ts:125-136` — `record()`, the natural writer of an
  `automation` arm, reached from `:419` (`depth_refused`), `:436`/`:270` (`budget_refused`), `:460`
  (`predicate_false`), `:533` (`fired`).

## Every reader of the trigger payload (touched: none)

No field was added, so no reader changed. The complete reader set a `buddyStep` would have had to satisfy:

| Reader | What it reads |
| - | - |
| `handle-event.ts:252-266` | `"chatId" in event` narrow; a domain event is defined as carrying none |
| `handle-event.ts:37-44`, `:63-77` | chat room presence gates chat-rule loading |
| `handle-event.ts:145-166` | chat arm → `resolveTrigger` → `loadEnabledChatRules` |
| `handle-event.ts:198-232` | domain arm → `resolveTrigger` → `loadEnabledDomainRules` |
| `fact-resolver.ts:87-89` | `baseFact` (type + `chatId`) |
| `fact-resolver.ts:103-116` | `resolveMessage` (`messageId`, `automationDepth`) |
| `fact-resolver.ts:123-160` | `resolveTurn` (`targetMessageId`, `intent`, `api`, `provider`, `model`, `speakerCharacterId`, `automationDepth`) |
| `fact-resolver.ts:162` | `resolveScalar` (per-shape ids; `asset.created` → `assetId`) |
| `fact-resolver.ts:207-219` | `resolveTrigger` dispatch, `null` for non-taxonomy |
| `dispatch.ts:125-136` | `record()` reads `rc.deps.resolved.automationDepth` |
| `engine/plugin-subscribers.ts` (header `:1-14`) | the same `ResolvedTrigger` fact, fanned out to plugin subscribers |
| `automation/persistence/fires.ts:21-31` | the persisted columns |

## Survey

CodeGraph cannot report a scanned-file count, so every count below is `ast-grep`/`rg` over an explicit
corpus. `codegraph_explore` was used as the structural lead and every cited site was re-opened in source:

- Seam query this leg: `resolveTrigger baseFact handleEvent record insertFire ResolvedTrigger` —
  43 symbols / 8 files, call path `resolveTrigger → resolveMessage → baseFact`, blast radius 17 callers on
  `ResolvedTrigger`.
- Pre-ruling survey topics: trigger tuples, handle-event, dispatch `record()`, fires persistence, buddy
  trace ring (contract + server), `__orb.buddy`, `BuddyStepRef`, loop/workbench trace writers, buddy tool
  registry, chat bus, `runChatTurn` compose wiring.

`ast-grep` 0.51.3, repo HEAD `829e258576`:

| Scan | Language | Corpus | Matches |
| - | - | - | - |
| `emit({ type: $T, $$$REST })` over `packages/server/src` | `-l ts` | 2,270 `.ts` | 52, all in 8 `domain/chat/**` files |
| same, over `packages/server/src/domain/buddy` + `packages/workbench/src` + `packages/inference/src` | `-l ts` | 302 `.ts` | 0 |
| `ctx.emit({ type: $T, $$$REST })` over `packages` | `-l ts` | 2,270 `.ts` | 16, the canon verbs in the table above |
| same, buddy+workbench+inference | `-l ts` | 302 `.ts` | 0 |
| `$O.buddyStep` over automation (`domain/automation` + `contracts/automation`) | `-l ts` | 82 `.ts` | 0 |
| `kind: property_identifier, regex: ^buddyStep$` over the same | `-l ts` | 82 `.ts` | 0 |
| same | `-l tsx` | 0 `.tsx` | 0 (vacuous — the corpus has no `.tsx`) |
| same two patterns, positive control over `packages/inference/src` | `-l ts` | — | 12 member / 29 property matches |

The first `buddyStep` patterns I ran (`buddyStep`, `buddyStep: $V`) matched **zero in the positive control**
too — a bare identifier does not match a `property_identifier`, and a bare `buddyStep: $V` parses as a
label. Those numbers were discarded; the table is the corrected run. (This is why the control exists.)

`rg` cross-checks: 20 hits for the four domain literals across `packages` (16 emits + 4 type members in
`contracts/src/events/index.ts:89`); exactly one `ctx.storeAsset` call in `domain/buddy` (`hatch-run.ts:172`);
zero `recordTrace`/`recordBuddyTrace` in `hatch-run.ts`.

## What would make 4482 real

Any one of these, in preference order:

1. **A build action that writes canon through a verb.** e.g. a buddy-side sheet/asset commit reachable from
   the closed host-command set, stamped with the live `BuddyStepRef`. Then `asset.created` (or a new tuple
   member) has a producer, and the join is the item as written. This also needs the field threaded through
   `ResolvedTrigger` → `FireInsert` → a migration, and a ring arm.
2. **A buddy-specific bus event** (e.g. a build-step completion) added to `DOMAIN_TRIGGER_TYPES`. That
   widens a tuple whose DDL CHECK is tuple-derived (`contracts/src/automation/index.ts:70-73`), so it is a
   generated-baseline edit plus a new event in `contracts/src/events/index.ts:89`, and the event must carry
   the step ref.
3. **Join the hatch instead** — a hatch-run id on `asset.created` and an `automation` trace record for the
   hatch. Different ref, different item, and it would prove the join without inventing a producer.

Doing none of these and adding the field is option zero: a contract member nothing sets.

## Verification

- `git status --porcelain` clean before this report; worktree HEAD `829e258576`.
- No `drizzle-kit`, no schema edit, no contract edit, no test edit.
- The behavioral floor was not run: no executable code changed. The report is markdown only.

## What this lane did not do

- Did not modify `loop.ts`, `contracts/src/workloads/result.ts`, or client buddy components.
- Did not add `buddyStep` anywhere, did not widen a union, did not add a fallback.
- Did not close or edit item 4482; the orchestrator closes it on these receipts.
