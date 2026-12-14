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

Rulings and their sources. Every ruling below is the owner's; read the named session before reopening one.

- The ruled tier table (owner "ok" on the draft corrected by the scout reports, deja:61275a0a-0c69-4e70-a7df-96caa953232b), lowest first: base (sessions, credentials, admin guards, workloads, notifications, tool-use, tag through its `readAttachedEntity` port, assets core, settings, stats ledger); entities (character, persona, preset, connection, regex, embeddings, search, world-info, assets gallery); rooms (chat membership, invites, messages, `requireParticipant`); features generating through inference (buddy, refinery, discovery, imagery, rpg, databank, automation, roster-preset); room turns (chat assembly, memory, compaction); host (plugin); aggregators (import, export, share, admin user management, stats reads and rebuild). Its one home is `DOMAIN_TIERS` in `tooling/src/floor/shared-facts/domain-tiers.ts`. Evidence: `reports/scout/2026-12-09-domain-wiring-census.md`, `reports/scout/2026-12-09-domain-placement.md`, `reports/scout/2026-12-09-chat-rooms-turns-seam.md`.
- Two lawful edges between domains. Use: a domain calls ops that a lower domain provides. Implement: a domain fills a port a domain declares, at any rank (deja:53a51efa-f1a9-4ba1-b5f4-e18167c87fd4). An event, never an op, tells a higher domain that something happened in a lower one. A consumer receives named ops, never another domain's service or row types.
- An op or port type passed between server domains lives in the server ports tier; `@orb/contracts` keeps only the wire (D367, 5183). A domain's use ports live in `packages/server/src/ports/<domain>.ts`; the ports it declares for others to fill live in `packages/server/src/ports/<domain>.needs.ts`.
- The server layers, lowest first, are primitives, foundation, infra, ports, domain, transport, entry. Their one home is `SERVER_TIERS` in `tooling/src/floor/shared-facts/placement.ts`. A layer imports only layers below it, so primitives, foundation and infra never import `ports/`.
- Inner cakes: each package states its own internal order and its rules hold it. The server layers and the per-domain template (`contract/`, `verbs/`, `substrate/`, `persistence/`) are the server's. The layering audit (`reports/code-reviewer/2026-12-09-dependency-layering-audit.md`) measured every package at every folder depth: the package order and the server and inference tiers hold, and the inner leaks it found are 5165 (folder cycles), 5166 (substrate does I/O), 5167 (domains reach infra directly), 5168 (client feature `lib/` is floor and top), 5169 and 5170 (contracts modules form one cycle), 5171 (db schema and query), 5172 (client composition door), 5173 (small floor fixes), 5174 (the domain template). Every package's modules enter each other only through doors: 5132.
- The stable-dependencies measure is not a gate: dependency-cruiser's `moreUnstable` reports doors importing their own files, which is lawful. The folder-cycle rule and the targeted layer rules hold the real inversions, which the audit lists.
- The facts every rule and scan reads (packages, tiers, module shapes, source roots) have one home in `tooling/src/floor/shared-facts/`, and the rules derive from it rather than respelling it: 5489. A hand copy is how the ports tier landed with the server layer rules unchanged.
- Today nearly every domain sits in one strongly connected set at the composition root, so each domain tier rule turns on only when its domains read zero refused edges in the compose census and in dependency-cruiser, never with a list of known violations.

Order of operations (owner: "do proper detangling order ... least doubling back", deja:61275a0a-0c69-4e70-a7df-96caa953232b). It changes who owns what first, moves each type once, enforces from the bottom, and orders contracts last, so no step moves the same code twice. Each move still lands with the rule that holds its own shape (Test plan); only the whole-tier switch waits for zero.

1. Measure first: build the composition census of 5184 in report-only mode, and the contracts function census of 5176. Every later step shows its refused edges and one-side functions falling.
2. Settle ownership, bottom-up, before any type moves, because a split changes which domain provides an op: 5186 (admin guards), 5187 (assets store and gallery, with the `materializeBackground` late-bind), 5188 (stats ledger and rebuild), 5189 (embeddings and persona stop reaching into chat). Settle the ruling on shared server logic (item 5179) before any of that logic moves.
3. Empty `@orb/contracts` of what does not belong: 5177 (the rpg engine), 5178 (other one-side engines). These moves are not import edges, so no dependency-cruiser rule holds them; 5176's census and its per-file lint rule on `packages/contracts` are their holder.
4. Move every server-to-server op and port type into the server ports tier, once, tier by tier from the bottom: 5183. Fix the remaining late-binds as each tier is reached: 5185. Apply 5174 (only `service.ts` composes) to each non-chat domain in the same pass.
5. Turn on the tier rules from the bottom as each tier reaches zero: 5184, with the folder-cycle rule of 5165 for the same areas. 5486 backfills the holding rule of every move already on main and the server layer rows for `ports/`.
6. Split chat into rooms and room turns once base and entities are enforced, so every edge it moves is measured: 5190, which carries chat's part of 5174. Then turn on the rooms, features, room turns, host and aggregator rules.
7. Order the contracts modules last, after their contents have left: 5169, 5163, 5170.
8. Build one domain per seam at the composition root, in tier order, with no late-binds: 5191.

Independent and fit any gap: 5132 (doors in every package), 5161 (the inference contract barrel), 5135 (ui areas from one table), 5489 (one home for layout facts), and the inner-cake items above that no step names.

## Rejected

- A strict downward-only table: the plug-in pattern (chat declares a port, a feature fills it) is legitimate and would be refused.
- One workspace package per domain: the strongest enforcement, but a large move, and the plug-in pattern still needs ports.
- Events for every cross-domain call: loses the typed request and reply that gates such as `requireParticipant` need.
- Folding chat's satellites into chat: hides the coupling in the largest domain instead of shaping it.
- Op and port types in each lower domain's contracts module: contracts would mix wire vocabulary with server-internal ports, the unwired shapes scan could not tell a wire shape from an internal one, and a port change would re-check the client.
- Counting every contracts import as a domain dependency: contracts modules carry shared vocabulary, so every domain would depend on every other.

## Coupled sites

- `docs/law/Core-0-Architecture-and-Structure.md` §1 to §4.
- D367 (`docs/adr/0367-an-op-or-port-type-two-server-domains-read-lives-in-the-ports-tier.md`): op homes in the server ports tier.
- `.dependency-cruiser.ts`: the generated `domain-tier-*` and `ports-file-*` rules, `domain-no-cross-feature`, `domain-contract-types-only`, and the cake families it generates from shared facts: `<package>-cake`, `repo-*`, `server-*`, `entry-*`, `inference-backends-*`, `ui-*`, `contracts-*`, `db-*`, `folder-cycle-*` and `instability-*`.
- `tooling/src/floor/shared-facts/domain-tiers.ts` (the table and each tier's `enforced` flag), `placement.ts` (`SERVER_TIERS`, `SERVER_ENTRY_LAYERS`), `packages.ts` (`PACKAGE_CAKE`, `PACKAGE_BRIDGES`, `REPO_LAYERS`), `package-layers.ts`, `cake-areas.ts`, `workspace.ts`, `module-shapes.ts`, `inference-tiers.ts`.
- The compose census: `tooling/src/unwired/scans/shapes/compose-edges.ts`, run as `pnpm unwired all --lenses=shapes`.
- The folder instability census: `pnpm depcruise:metrics`, which writes dependency-cruiser's metrics report to `reports/depcruise-metrics.txt`.
- Items 5170 (contracts order), 5174 (composition in `service.ts`), 5176 (what contracts holds), 5179 (where shared server logic lives), 5164 (entry folder loops), 5486 (every move held), 5489 (one home for layout facts).

## Test plan

- Order: the steps in Shape; each item's blocker points at the step before it.
- Each move lands with the rule that holds it, on at zero: the commit that moves a shape adds or turns on the dependency-cruiser rule that refuses the shape coming back, and plants that edge to prove it. No move lands with its rule deferred to a later item.
- Each dependency-cruiser rule refuses a planted edge: a use edge upward or at the same rank, an op or port type outside its lower domain's ports file, an unplaced domain folder, and a lower server layer importing the ports tier; an implement edge is admitted at any rank.
- When each dependency-cruiser check turns on, per area, read from that area's shared-facts table: a band, folder-cycle, `ancestor`, `dynamic`, `license` or `required` rule turns on at error in the commit that brings its area to zero, and runs at warn until then. Folder `moreUnstable` is an error only where its band order is ruled and it reads zero (server layers and server domains); elsewhere `pnpm depcruise:metrics` reports it. `numberOfDependentsLessThan` turns on when 5493 has wired, folded or ruled each single-reader kit and server primitive module. `detectJSDocImports` stays off because it adds no edge on this tree. `via` and `viaOnly` stay unused because the target is zero cycles. `baseline` and `knownViolations` never turn on.
- A census over `packages/server/src/entry/compose` lists every op passed between domains with its tier pair; it reads zero edges that the table does not allow.
- The domain graph built from ports-tier imports holds no cycle (folder-scope rule, 5165).
- Measuring traps found while drafting this plan: file-level cycles are already refused (`no-circular` arrives through `extends: recommended-strict` in `.dependency-cruiser.ts`, so a text search for the rule name misses it), and the tangles are folder-level, which only a `scope: "folder"` rule sees; a dependency-cruiser JSON export collapsed to two directory levels hides deeper edges, so measure at every depth; confirm every zero with a planted control.
