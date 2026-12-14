---
kind: plan
status: active
updated: 2026-12-14
rank: 23
---

# Each package and each server domain has one job, and every dependency between them points one way

## Goal

Owner: "i try my best to prevent incestuous spaghetti or uber dependent on others" (deja:61275a0a-0c69-4e70-a7df-96caa953232b). Every package and every server domain states its job, every dependency between domains is a declared, checked edge, and no dependency loop hides in the composition wiring or in `@orb/contracts`.

## Shape

- The ruled tier table (owner ruling on the draft corrected by the scout reports), lowest first: base (sessions, credentials, admin guards, workloads, notifications, tool-use, tag through its `readAttachedEntity` port, assets core, settings, stats ledger); entities (character, persona, preset, connection, regex, embeddings, search, world-info, assets gallery); rooms (chat membership, invites, messages, `requireParticipant`); features generating through inference (buddy, refinery, discovery, imagery, rpg, databank, automation, roster-preset); room turns (chat assembly, memory, compaction); host (plugin); aggregators (import, export, share, admin user management, stats reads and rebuild). Evidence: `reports/scout/2026-12-09-domain-wiring-census.md`, `reports/scout/2026-12-09-domain-placement.md`, `reports/scout/2026-12-09-chat-rooms-turns-seam.md`.
- Two lawful edges between domains. Use: a domain calls ops that a lower domain provides. Implement: a domain fills a port a domain declares (a lower domain's port, or a higher consumer's port such as plugin's reads and the workload contribution registry). An event, never an op, tells a higher domain that something happened in a lower one. A consumer receives named ops, never another domain's service or row types.
- An op or port type passed between server domains lives in a server ports tier, one file per lower domain; `@orb/contracts` keeps only the wire (5183). A lower domain's use ports live in `packages/server/src/ports/<domain>.ts`; the ports a domain declares for others to fill live in `packages/server/src/ports/<domain>.needs.ts`.
- Today nearly every domain sits in one strongly connected set at the composition root, so each tier rule turns on only when its domains reach zero refused edges, never with a list of known violations.

Order of operations. It changes who owns what first, moves each type once, enforces from the bottom, and orders contracts last, so no step moves the same code twice.

1. Measure first: build the composition census of 5184 in report-only mode, and the contracts function census of 5176. Every later step shows its refused edges and one-side functions falling.
2. Settle ownership, bottom-up, before any type moves, because a split changes which domain provides an op: 5186 (admin guards), 5187 (assets store and gallery, with the `materializeBackground` late-bind), 5188 (stats ledger and rebuild), 5189 (embeddings and persona stop reaching into chat). Settle the ruling on shared server logic (item 5179) before any of that logic moves.
3. Empty `@orb/contracts` of what does not belong: 5177 (the rpg engine), 5178 (other one-side engines). Done before 5183 so contracts is sorted once.
4. Move every server-to-server op and port type into the server ports tier, once, tier by tier from the bottom: 5183. Fix the remaining late-binds as each tier is reached: 5185. Apply 5174 (only `service.ts` composes) to each non-chat domain in the same pass.
5. Turn on the tier rules from the bottom as each tier reaches zero: 5184, with the folder-cycle rule of 5165 for the same areas.
6. Split chat into rooms and room turns once base and entities are enforced, so every edge it moves is measured: 5190, which carries chat's part of 5174. Then turn on the rooms, features, room turns, host and aggregator rules.
7. Order the contracts modules last, after their contents have left: 5169, 5163, 5170. Item 5132 (doors) and 5161 (the inference contract barrel) are independent and fit any gap.

## Rejected

- A strict downward-only table: the plug-in pattern (chat declares a port, a feature fills it) is legitimate and would be refused.
- One workspace package per domain: the strongest enforcement, but a large move, and the plug-in pattern still needs ports.
- Events for every cross-domain call: loses the typed request and reply that gates such as `requireParticipant` need.
- Folding chat's satellites into chat: hides the coupling in the largest domain instead of shaping it.
- Op and port types in each lower domain's contracts module: contracts would mix wire vocabulary with server-internal ports, the unwired shapes scan could not tell a wire shape from an internal one, and a port change would re-check the client.
- Counting every contracts import as a domain dependency: contracts modules carry shared vocabulary, so every domain would depend on every other.

## Coupled sites

- `docs/law/Core-0-Architecture-and-Structure.md` §2 and §4.
- D367 (`docs/adr/0367-an-op-or-port-type-two-server-domains-read-lives-in-the-ports-tier.md`): op homes move from contracts to the server ports tier; amend it in 5183.
- `.dependency-cruiser.ts` rules `domain-no-cross-feature` and `domain-contract-types-only`.
- Items 5170 (contracts order), 5174 (composition in `service.ts`), 5176 (what contracts holds), 5179 (where shared server logic lives), 5164 (entry folder loops).

## Test plan

- Order: the steps in Shape; each item's blocker points at the step before it.
- Each move lands with the rule that holds it, on at zero: the commit that moves a shape adds or turns on the dependency-cruiser rule that refuses the shape coming back, and plants that edge to prove it. No move lands with its rule deferred to a later item.
- Each dependency-cruiser rule refuses a planted edge: a use edge upward or at the same rank, an op or port type outside its lower domain's ports file, an unplaced domain folder, and a lower server layer importing the ports tier; an implement edge is admitted at any rank.
- A census over `packages/server/src/entry/compose` lists every op passed between domains with its tier pair; it reads zero edges that the table does not allow.
- The domain graph built from ports-tier imports holds no cycle (folder-scope rule, 5165).
- Measuring traps found while drafting this plan: file-level cycles are already refused (`no-circular` arrives through `extends: recommended-strict` in `.dependency-cruiser.ts`, so a text search for the rule name misses it), and the tangles are folder-level, which only a `scope: "folder"` rule sees; a dependency-cruiser JSON export collapsed to two directory levels hides deeper edges, so measure at every depth; confirm every zero with a planted control.
