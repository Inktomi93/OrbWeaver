---
kind: work
status: open
updated: 2026-12-09
priority: P2
challenge: B
scores: 2,1,1,1,2
area: server
plan: package-and-domain-layering
---

# Assets splits into a base content store and a gallery above character

## What

Split `packages/server/src/domain/assets`: the content store, variants, GC and fsck verbs stay in a base-tier domain; the character-aware gallery verbs (`verbs/add-to-gallery.ts`, `export-gallery.ts`, `import-gallery.ts`, `backfill-avatars.ts`, `list-gallery.ts`, `remove-from-gallery.ts`) move to an entities-tier gallery domain. Resolve the settings and assets `materializeBackground` late-bind in the same change. Evidence: `reports/scout/2026-12-09-domain-placement.md`, `reports/scout/2026-12-09-domain-wiring-census.md`.

## Why

Assets and character call each other and settings and assets need each other at construction, because one domain holds both the low store and the character-aware gallery.

## Done when

The store domain uses no character op, the `materializeBackground` late-bind is gone, and the asset and gallery suites pass.

## Evidence

Filled at landing: what ran and where its output is.
