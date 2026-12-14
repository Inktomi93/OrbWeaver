---
kind: tooling
status: doing
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
lane: wt/agent-a3320e80833efcaef
plan: test-foundation
---

# Tool tests drive the tool's production entry and no tooling export exists only for a test

## What

Hold tooling tests to the front door the CLI already uses: add a dependency-cruiser rule beside `tooling-cli-via-index` that lets `tests/tooling/<tool>/**` import a tool only through `tooling/src/<tool>/index.ts` (the floor stays open), and a check, such as knip's production mode over `tooling/` with tests excluded, that flags an export on a tool's `index.ts` that only tests reach. Amend Spine-Testing §9 to state this tooling scope.

## Why

§9 scopes itself to product tests, so tooling suites can test through test-only exports; the unwired `scanGraph`, `cssGraph`, `codesGraph` and `domGraph` doors each built their own graph, and about twenty suites tested a path no real run takes.

## Done when

Both checks hold at zero hits, §9 states the tooling scope, and every suite they flagged now calls the tool's front door or is deleted.

## Evidence

Filled at landing: what ran and where its output is.
