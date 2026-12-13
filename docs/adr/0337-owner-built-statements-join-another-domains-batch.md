---
kind: adr
status: active
updated: 2026-11-14
---

# A domain joins another domain's batch only through an owner-built statement this row names

## Context

Some writes must commit atomically across two domains, and `db.transaction` is banned in product code, so one `db.batch` is the only atomic unit ([D259](0259-signup-invites-mint-account-and-persona-in-one-gated-batch.md)). Item 1446 found unexecuted statements, SQL guards and batch handles crossing domains with no ruling for most of them.

## Decision

A database handle crosses a domain boundary only as an owner-built statement, guard or batch op that this table names. The domain that owns the tables builds the statement; the other domain places it in its batch and never builds SQL against a foreign table. Each op's type lives in `packages/contracts` or the consumer's `contract/`, never imported from the owning domain, and the composition root wires it. Any other cross-domain need is an injected op that carries no handle and returns data.

| Op | Owner builds | Joins the batch of | Why the writes commit together |
| - | - | - | - |
| `localUserInsertStatement` | sessions | admin's audited create | [D257](0257-handles-compare-on-one-unicode-key.md): the user and its audit row land together |
| `revokeAllForUserStatement` | sessions | admin's audited password reset and disable | A new password or a disable never stands beside the old live sessions, and the audit row lands with it |
| `linkExternalIdStatement` | sessions | admin's audited SSO bind | The bind and its audit row land together or not at all |
| the spend ledger batch ops (`SpendBatchWiring`) | spend | chat's committed turn, imagery's and buddy's priced calls, and every canon write that moves the canon-version marker | Rollups and the canon-version marker commit with the canon write they count, so a rebuild never double counts |
| the canon-accounting batch ops (`StatsCanonWiring`) | stats | chat's room delete, seat and retained-room rekey, and character's delete | A delete or seat moves canon in or out of scope in the same batch, behind a guard that rolls the batch back when the canon it read moved |
| the rollup, timeline and ledger statements (`SpendRollupWiring`) | spend | stats' rebuild, canon retirement and admission, census and retained-chat settle | Stats folds canon and decides each value, but only spend writes its tables, so a rollup and the guard or delete it depends on commit together |
| the canon guard's character-count operand (`GuardStatsCanon`), the census seat operand (`ShiftCharacterCount`) and the settle's extrema operands (`RollupExtrema`) | stats (a `SQL` operand) | spend's guard, character-count and settle statements | Each reads chat's or character's tables inside the batch, after its earlier statements; a value read before the batch would commit against a library that has moved |
| `emptyMemoryScope` | chat (a `SQL` guard) | embeddings' space promotion and retire | The guard evaluates inside the batch, so no chat gains memory between the check and the delete |
| `planGameBirth` | rpg | chat's creation batch | [D264](0264-roster-preset-carries-a-game-template.md): a failed birth leaves no room |
| `handoffHealStatements`, `restampHandoffDigests`, `copyHandoffBooks`, `copyHandoffRegexScripts` | rpg, embeddings, world-info, regex | chat's handoff swap | [D131](0131-a-host-handoff-carries-an-opt-in-class.md) (D): the room moves in one atomic batch |
| `detachHandoffBooks`, `detachHandoffRegexScripts`, `detachHandoffDocuments` | world-info, regex, databank | chat's handoff swap | [D64](0064-handoff-and-fork-drop-prior-host-characters.md): the chat attachments the new host does not own leave with the role swap, after the copy re-points |
| `rpgRestoreStatement` | rpg | chat's restore | The game state restores with the message it belongs to |
| `NotificationsEmitOp` coStatements and `claimStatement` | chat | notifications' emit | A notification and the chat write it announces commit together, so no notice points at an unsaved row and none is lost |
| `globalVariableWriteStatements` | automation | chat's committed turn | [D46](0046-scripting-variables-live-on-two-planes.md): a turn's `{{setglobalvar}}` writes land with the reply, so a failed or aborted turn stores none. The plane never stages in a room another human ever held a seat in, and a chat file without the shared flag imports as shared (`chats.everShared`) |
| `reseatPersonaSeatsStatement` | chat | persona's delete | [D315](0315-persona-pointers-one-writer-pin-read-through-chat.md): the seats move off the persona in the batch that deletes it, so no seat switched onto it before the commit is left empty |

The signup statements stay under D259. A new joint batch needs a new row here before its op lands. `pnpm unwired ports` reads the ruled ops from one tuple in `tooling/src/unwired/`, and a test holds that tuple equal to this table, so an op absent from the table reports as `db-handle-review`.

## Consequences

A stats rebuild, and a batch that retires or admits canon, opens with a guard that rewrites the owner's canon-version row with the version it read, so an owner with no stats write gains a row at version 0. Every reader takes a missing row as version 0 and the next write moves either to 1, so the two states are the same. Each listed op keeps its handle and its composed wiring; only its type home moves to contracts or the consumer's `contract/`. The census reaches zero unruled handle targets. A reviewer reads one table to know which cross-domain writes are atomic by design.

## Alternatives rejected

- An interactive `db.transaction` across domains: banned in product code, and on the local file it holds the one connection until it settles (`docs/law/Tier-1-DB.md`).
- Replacing every joint write with two front-door writes: it leaves a visible partial state in each listed case.
- One ledger row per op: the rule is one rule; the table is its registry.
