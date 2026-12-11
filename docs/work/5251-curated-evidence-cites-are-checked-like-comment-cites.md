---
kind: tooling
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
plan: model-facts
---

# Curated evidence cites are checked like comment cites

## What

From the pattern mining in `reports/code-reviewer/2026-12-11-inference-pattern-mining.md` (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). Extend `tests/tooling/doc/comment-path-citations.repo.int.test.ts` to every repo-path `evidence.cite` in the curated capability rows, skipping vendor URLs.

## Why

Stale evidence cites recurred across three review rounds and show in the user-facing explain view.

## Done when

- [ ] A dead repo path in a curated evidence cite fails the test, shown red with a planted dead cite, and vendor URLs are skipped.

## Evidence

Filled at landing: what ran and where its output is.
