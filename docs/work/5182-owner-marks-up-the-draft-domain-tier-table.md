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

Tier placement decides every later rule, and the owner rules it before anything enforces it.

## Done when

The owner has ruled the table, and it is recorded in `docs/plans/package-and-domain-layering/design.md`.

## Evidence

Filled at landing: what ran and where its output is.
