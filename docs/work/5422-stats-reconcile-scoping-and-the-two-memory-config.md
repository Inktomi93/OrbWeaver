---
kind: work
status: open
updated: 2026-12-13
priority: P3
challenge: C
scores: 1,0,1,1,1
area: stats
plan: package-and-domain-layering
---

# Stats reconcile scoping and the two memory-config merges have tests that can fail

## What

Two gaps the cb-p23-splits code review found; both are also on main today. First, dropping the owner scope on the stats reconcile and rebuild call survives mutation (0 killed, 4 survived), so a user's reconcile could become the all-owners rebuild with no test failing. Second, settings' and chat's `resolveMemoryConfig` are two spellings of one merge, and a mutant on the admin off default survived.

## Why

A reconcile that silently rebuilds every owner, or two memory-config spellings drifting apart, would ship with green tests.

## Done when

A case fails when the reconcile loses its owner scope; the memory-config merge has one home or a parity case; and `pnpm test:mutation` on both sites reports no survivors.

## Evidence

Filled at landing: what ran and where its output is.
