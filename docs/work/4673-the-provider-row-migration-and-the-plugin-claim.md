---
kind: work
status: open
updated: 2026-12-04
priority: P2
challenge: A
scores: 1,2,2,2,2
area: inference
plan: model-facts
---

# The provider-row migration and the plugin-claim rehash are owed by no item

## What

The route shape changes `provider_rows`, and plugin claims key on `(id, definitionHash)`, so every admin and plugin row is rehashed at boot rather than only plugin rows. 4651 carries the schema transform and the non-chat selector and never names the numbered migration, the rehash or the rollback, and the plan's stored-data section promised all three.

## Why

A schema transform without its migration is a boot-time failure on every existing row, and a rehash nobody owns is a stampede the first time the definition shape changes. The plan says both happen; nothing carries them.

## Done when

A numbered migration transforms every existing `provider_rows` row to the route shape with a stated rollback, admin and plugin rows are rehashed at boot under one rule, a flat plugin manifest is converted to one route entry where it enters at install, and a case boots a pre-migration row and an admin row through the rehash. The flat shape is read only as the migration's input: no reader accepts it afterwards and the admin editor reads and writes route entries.

## Evidence

Filled at landing: what ran and where its output is.
