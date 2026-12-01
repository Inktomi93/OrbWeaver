---
kind: decision
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 3,1,0,0,2
area: tests
plan: test-foundation
---

# Property-based tests with fast-check for parsers, codecs and bounds

## What

Adopt fast-check as a test dependency and write property tests where hand-picked cases keep missing inputs: the CEL cost meter and linear matcher (every generated expression refuses or answers within the bound), the card and chat serde codecs (round trip), macro parsing, and regex placement import. Each property states an invariant, generates inputs with an honest arbitrary, and proves it can fail with a planted break. The Claude Code team's verification post names fast-check for TypeScript.

## Why

Four security passes on the CEL bound each found one more input class that hand-written cases missed; a generator searches that space directly.

## Done when

fast-check is a pinned devDependency in the catalog, Spine-Testing names when a property test fits and how its seed stays deterministic, and the CEL bound and one serde codec carry property tests that each failed on a planted break.

## Evidence

Filled at landing: what ran and where its output is.
