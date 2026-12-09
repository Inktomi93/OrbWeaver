---
kind: bug
status: open
updated: 2026-12-09
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
---

# knip reports no unused export or type

## What

`pnpm knip` fails on main with unused exports and types, and it already failed the same way at the last pushed commit, so the barrier has been red without notice. Most findings are exports only their own file uses, in `packages/contracts/src/inference`, `packages/inference/src/contract` and client credentials and chat libs; the inference cleanup added `CapabilityEvidence`, `createAgentToolServer`, `ProviderTerminalReason` and `secretHeaderValues`. Judge each one: un-export a value used only in its file, delete a dead one, and wire one whose intended reader is missing; never ignore it in `knip.ts`. Overlaps `sameLeaf` and `impliedCatalogReader` in the small contracts fixes item.

## Why

A red knip on every push hides each new unused export among the old ones, as this cleanup's four show.

## Done when

`pnpm knip` and `pnpm knip:prod` exit 0 on main with no new ignore entry.

## Evidence

Filled at landing: what ran and where its output is.
