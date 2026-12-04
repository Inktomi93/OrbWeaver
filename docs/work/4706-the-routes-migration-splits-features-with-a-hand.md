---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: A
scores: 2,1,2,2,2
area: inference
plan: model-facts
---

# The routes migration splits features with a hand-copied key list that disagrees with the schema

## What

`packages/db/src/migrations/0046_routes-on-provider-rows.sql` restates the server and route feature split in SQL and still files `tokenizeApi` as a server feature. It does not rewrite `plugins.manifest.providers`, and a key in neither list is dropped. Give the split one owner shared by install, activation and the migration. Review: `reports/code-reviewer/2026-12-04-model-facts-shapes.md` F3.

## Why

A stored plugin row with `tokenizeApi` loses it, its definition hash stops matching its manifest, and activation refuses the owner's own plugin; an admin row loses its tokenizer and an embed connection's fingerprint moves.

## Done when

A case runs the migration over a flat row carrying keys from both levels and asserts the read-back equals `providerDefSchema` of the flat form; the manifest is rewritten or the ruling is amended; a pre-migration row boots through the rehash.

## Evidence

Filled at landing: what ran and where its output is.
