---
kind: tooling
status: open
updated: 2026-12-01
priority: P2
challenge: B
scores: 2,2,0,1,1
area: tests
plan: test-foundation
---

# The corpus is built on demand from its inputs and never republished by hand

## What

Replace the committed corpus fixture under `tests/support/node/corpus-data` with a build keyed by a content hash of its inputs: the migrations, the seeder and producer sources, and the fixture recipe. A corpus suite or the e2e fixture builds it on first use, reuses it while the hash holds, and CI restores it by hash. The binary is no longer tracked, and the testkit README's republish section is replaced.

## Why

The owner asked why republishing is manual. Every republish commits a 4.8 MB SQLite binary into history, the step depends on someone remembering it, a stale corpus fails every corpus harness at boot until noticed (it happened on the buddy train), and it serializes each schema change behind a manual step. Item 4077 (drift caught early) folds into this.

## Done when

A migration or seeder change followed by a corpus suite rebuilds the corpus with no manual step. Two builds from the same inputs are byte-identical, as a test. An unchanged input reuses the cache, CI restores it by hash, the fixture is untracked, and the cold build time is measured and recorded here.

## Evidence

Filled at landing: what ran and where its output is.
