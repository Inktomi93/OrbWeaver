---
kind: work
status: open
updated: 2026-12-04
priority: P3
challenge: B
scores: 1,1,1,2,2
area: tooling
---

# No census exists for the two large dependency surfaces, and knip cannot see the three things that matter there

## What

A catalog of 231 entries feeds twelve packages, and the surfaces are uneven: `server` declares 34 dependencies and `ui` 32, against 12 in `inference`, 5 in `workbench` and `kit`, and 4 in `db`. `pnpm knip` owns "declared but unused" for every workspace (its composed config sets `includeEntryExports: true` at `configFor` in `knip.ts`), and Biome's `noUndeclaredDependencies` owns the other direction, so a census that repeats either is wasted. Three things neither catches: a package pulled in by one file (`@huggingface/transformers` is the shipped example, one importer), a package declared for a reason that is not an import, and two packages that do the same job. A lookup across the catalog finds no duplicate-purpose library today — one date library, one validator, one HTTP client, one state store — so the census is about the first two, on the two surfaces where the weight actually is.

## Why

Every dependency is a liability, and the two packages carrying 66 of them between them have never had their surface read as a whole. The per-file-weight case already exists in this repository and was only noticed by accident, which says the check is missing rather than that the tree is clean.

## Done when

For `server` and `ui`, every declared dependency is listed with its importer count and one of three verdicts — needed, declared for a stated non-import reason, or removable — and each removable one is either removed or boarded with a reason to keep it. The census records its method and the date, so a later reader can tell what it covered, and it names any package imported by one file.

## Evidence

Filled at landing: what ran and where its output is.
