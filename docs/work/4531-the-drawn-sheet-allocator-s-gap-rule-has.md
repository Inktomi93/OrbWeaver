---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,2,2,1
area: server
lane: server-p3
plan: buddy
---

# The drawn-sheet allocator's gap rule has no proof a test can reach

## What

This is 4518 again, whose landing was voided: the case that proved it was removed. Two packs through `insertDrawnSheet` took 1 and 2, the first drawing's image was deleted, and the next pack took 3 — red-first, a count-based allocator handed it a duplicate 2.

To let the test reach the allocator it was exported from the buddy domain's door. That satisfies depcruise's `tests-domain-front-door` (a test enters a domain through `index.ts`) but fails `knip:prod`: a door export with no production importer is unused, and widening a domain's public surface for a test is not the answer. Both the export and the case were reverted.

The blocker: the allocator has no public second insert. `packHatch` packs once per run, and restore writes explicit numbers. So the gap rule is unreachable from any operation a test may call.

## Why

4518's landing now claims a proof that no longer exists. A rule the user reads on a drawing (a deleted drawing leaves its number behind) is pinned only by the list-order cases, which plant numbers rather than allocate them.

## Done when

One of: a public operation that inserts a drawing again exists and the case drives it; or the allocation is a pure engine both the runtime and a pure test call, with the SQL reading the same rule; or the item records the rule as covered only by the list-order cases and states why that is enough.

## Evidence

Filled at landing: what ran and where its output is.
