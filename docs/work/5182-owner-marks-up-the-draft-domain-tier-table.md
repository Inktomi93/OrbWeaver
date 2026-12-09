---
kind: decision
status: open
updated: 2026-12-09
priority: P2
challenge: B
scores: 2,2,1,0,2
area: server
plan: package-and-domain-layering
---

# Owner marks up the draft domain tier table

## What

Draft `DOMAIN_TIERS` and get the owner's markup. Evidence to place each domain, measured on main: for every file under `packages/server/src/domain/<d>/`, collect the names imported from `@orb/contracts/<m>` whose name ends in `Op`, `Ops`, `Port`, `Reader` or `Writer`, with `m` not equal to `d` (a name heuristic, not the full census 5184 builds). That shows chat as the hub (it consumes ops from most domains and most domains consume chat's) and these two-way pairs: chat with rpg, regex, persona, databank, automation, character and embeddings; assets with plugin and with character. Place each pair so one side uses and the other implements a port the lower side declares (for example regex uses chat's `RequireParticipantOp`, and chat declares `ResolveRegexSources`, which regex fills). Do not count plain contracts imports as dependencies: contracts modules carry shared vocabulary, and counting them shows every domain depending on every other.

## Why

Tier placement decides every later rule, and the owner rules it before anything enforces it. Owner's caution while drafting: chat is not the only generator; buddy and refinery run generations that are "not the same as chat but similar" (deja:61275a0a-0c69-4e70-a7df-96caa953232b). Measured: buddy, refinery, imagery, discovery, embeddings and rpg call `@orb/inference` directly, with workloads for background jobs, and buddy and refinery read nothing from chat. The shared generation layer is `@orb/inference` plus workloads plus the one `roleClientsFor` binder, never a server domain.

## Done when

The owner has ruled the table, recorded in `docs/plans/package-and-domain-layering/design.md`. Corrected draft from three scout reports (`reports/scout/2026-12-09-domain-wiring-census.md`, `reports/scout/2026-12-09-domain-placement.md`, `reports/scout/2026-12-09-chat-rooms-turns-seam.md`), lowest first: base (sessions, credentials, admin guards split from admin, workloads, notifications, tool-use, tag through its `readAttachedEntity` port, assets core split from assets, settings, stats ledger split from stats); entities (character, persona with its chat checks redeclared as persona-owned ports, preset, connection, regex, embeddings with the memory-enabled read moved below chat or turned into a port, search, world-info, assets gallery); rooms (chat membership, invites, messages, `requireParticipant`); features generating through inference (buddy, refinery, discovery, imagery, rpg, databank, automation, roster-preset); room turns (chat assembly, memory, compaction); host (plugin, above the features, with providers filling ports plugin declares); aggregators (import, export, share, admin user management, stats reads and rebuild). Today nearly every domain sits in one strongly connected set at the composition root, so each tier rule turns on only when its domains reach zero refused edges, never with a list of known violations.

## Evidence

Filled at landing: what ran and where its output is.
