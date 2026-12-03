---
kind: work
status: doing
updated: 2026-12-03
priority: P3
challenge: C
scores: 1,0,1,1,1
area: buddy
lane: buddy-security
plan: buddy
---

# Buddy server review P3 bundle from the unpushed range

## What

Fix these in the buddy server and workbench: session delete and lookup check ownership before the live-build conflict in `sessions.ts`; replace the real-clock sleep before a cancel in `build.int.test.ts` with the gated fetch edge; make `CatalogKeyedLeaf.settingsSection` required and drop the dead branch in `expert-tools.ts`; import production sentences that buddy tests restate; drop board-number cites from buddy tests; record a run's own stop as a stop, not `host-fault`, and record the message-after-finish end in `packages/workbench/src/run.ts`; classify js refusals in `js-command.ts` on a host-side mark, not the guest-readable `error.name`; give the Den's Delete a gate while a session's build runs.

## Why

Findings from the slice reviews and security review of the unpushed range. Each is small and none blocks, so they ride one leg.

## Done when

Each named site is fixed with a test where it changes behavior, and the touched suites pass.

## Evidence

Filled at landing: what ran and where its output is.
