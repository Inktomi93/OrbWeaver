---
kind: bug
status: open
updated: 2026-12-04
priority: P1
challenge: A
scores: 2,1,2,2,2
area: db
plan: model-facts
---

# migrationsHolding's invariant is broken: 0046 rewrites the table 0007 rewrites

## What

`migrationsHolding` delays a named migration to the end of the chain so a test can plant rows in the shape that migration upgrades from. Its own header states when that is sound: "the same only while no later migration touches the tables it rewrites". `0046_routes-on-provider-rows` drops and recreates `provider_rows`, so holding `0007_retire-agent-task` now applies it AFTER its columns are gone and it fails with `no such column: provider_rows.serves`. `tests/server/entry/boot/persistence/rehash-provider-definitions.int.test.ts` is the one suite still red on this.

## Why

The harness's assumption is documented and now false. Left alone, the test reads as a product failure rather than a harness that outlived a migration, which is how a real red gets dismissed next time. The same class touched the corpus capture (republished) and `retired-task-strip` (now reads `routes`).

## Done when

Either `migrationsHolding` refuses a tag whose later chain touches the same table — reading the shipped SQL for the table name, so the next migration that does this fails loudly instead of mysteriously — or the test stops holding `0007` and plants its row in the `routes` shape with the task name inside, with a comment saying the read-back preprocess is what strips it now. Whichever is chosen, `pnpm test tests/server/entry/boot` is green and the harness header states the rule it enforces.

## Evidence

Filled at landing: what ran and where its output is.
