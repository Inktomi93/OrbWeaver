---
kind: work
status: doing
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,1,1,1,2
area: contracts
lane: wt/agent-a0f8798cfe95573db
plan: package-and-domain-layering
---

# Cross-domain op and port types live in a server ports tier, and contracts keeps only the wire

## What

Owner's goals for the split: keep the cake "untangled", make sure "everything easily registers as being used or not used", let "the compiler ... do a lot of the work", and keep tests on the production app through testkit and the composition root (deja:61275a0a-0c69-4e70-a7df-96caa953232b). Ruled against those goals: add a new server tier, a folder named ports directly under the server package's src, with one file per lower domain, holding only the op and port types passed between server domains, ordered by `DOMAIN_TIERS`. Domains import it; a ports file imports types only from `@orb/contracts`, `@orb/kit`, `primitives/` and a ports file of a strictly lower `DOMAIN_TIERS` rank, never its own rank or higher. Move every server-to-server op and port type out of `@orb/contracts` into it by codemod (the D367 homes `packages/contracts/src/automation/index.ts`, the chat seat ops, `packages/contracts/src/chat/owner-ops.ts`, the server-only modules the contracts audit names such as `admin`, `events` and `tool-use`, and the rest the op census finds), including chat-declared ports such as `ResolveRegexSources` and rpg-only shapes such as `RpgTurnTranscriptMessage` and `RpgCardCorpus`. Amend D367 to the new home, add the tier to Core-0 §3, and drop the shapes scan's D367 credit rule in `tooling/src/unwired/scans/shapes/shapes.ts`.

## Why

In contracts, server-internal ports sit beside the wire, so the unwired scan cannot tell a wire shape from an internal one, a port change re-checks the client, and the domain graph has to be read through file names.

## Done when

No server-to-server op or port type remains in `@orb/contracts`, the server ports tier holds them in tier order, D367 and Core-0 §3 state the home, the shapes scan has no D367 exception, and the suites that read the moved types pass. Each generated tier rule switches to error as its tier reaches zero, with no violation list, and the `domain-no-cross-feature` comment states the ports-tier rule.

## Evidence

Filled at landing: what ran and where its output is.
