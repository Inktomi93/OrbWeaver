---
kind: tooling
status: open
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
plan: test-foundation
---

# Tool tests drive the tool's production entry and no tooling export exists only for a test

## What

Amend Spine-Testing §9 so its call-production and no-test-door rules cover tests under `tests/tooling`: a tool test calls the entry the tool's CLI or verb runs, and no tooling export exists only for a test. Hold it with a check, such as knip's production mode over `tooling/` with test files excluded, at zero hits.

## Why

§9 scopes itself to product tests, so tooling suites can test through test-only exports; the unwired `scanGraph`, `cssGraph`, `codesGraph` and `domGraph` doors each built their own graph, and about twenty suites tested a path no real run takes.

## Done when

§9 states the tooling scope, the check reports no tooling export reached only by tests, and every tooling suite it flagged now calls the production entry or is deleted.

## Evidence

Filled at landing: what ran and where its output is.
