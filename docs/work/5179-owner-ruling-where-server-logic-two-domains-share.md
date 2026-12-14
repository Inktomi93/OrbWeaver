---
kind: decision
status: open
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,2,1,1,2
area: server
plan: package-and-domain-layering
---

# Owner ruling: where server logic two domains share lives

## What

Owner ruling (deja:53a51efa-f1a9-4ba1-b5f4-e18167c87fd4): every function lands in exactly one home. Logic two packages compute identically stays in contracts, or goes to `@orb/kit` when it names no domain. Server-only, domain-free logic goes to `packages/server/src/primitives/`. Server-only, domain-owned logic is implemented by its owning domain and injected as an op typed in the server ports tier (5183), wired at the composition root. Logic only one package uses moves to that package. No keep-reason exception: a function that seems to need one points at a misplaced neighbour. Applied to the named sites: the stats deltas are owned by stats and injected; `backgroundMaterializeMessage` is owned by settings and injected; the character handles are owned by character once card serde leaves primitives; the prose registry stays in contracts because the client reads it (`PROSE_SLOTS`, `proseOverBy`, `proseFooterState` and the slot-id lists); `resolveProse`, `resolveProseText`, `resolveProseFrom` and `spliceProseTokens` have no client caller, only rpg calls them, and they name no domain, so they go to `primitives/` together by the rules above (the clause that kept `resolveProse` for the client rested on a client caller the tree does not have); the brand mints stay at their identity home under `MINT_IMPORTERS`; the capability reads inference also runs move to inference (5178). `packages/server/src/primitives/` itself holds domain vocabulary against Core-0 §3 ("zero I/O, zero domain"): start with `primitives/embedding-generation/`, whose header describes encoder lookup over stored connection rows and keys, then check `role-data`, `reasoning`, `post-process` and `stored-config`; each moves to its domain, or to the lowest domain its transport or infra readers allow. Evidence: `reports/code-reviewer/2026-12-09-contracts-package-audit.md`, F2.

## Why

No lawful home exists for logic two server domains share, so it goes to the most-depended-on package.

## Done when

Core-0 §2 and §4 state the five homes, and every function the 5176 census reports sits in one of them. A rule is on at zero refusing `@orb/db` schema tables and domain contract types in `packages/server/src/primitives/**`, starting with `embedding-generation`, and it refuses a planted import.

## Evidence

Filled at landing: what ran and where its output is.
