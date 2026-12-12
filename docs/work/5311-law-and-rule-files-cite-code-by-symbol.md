---
kind: tooling
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tooling
plan: checked-law
---

# Law and rule files cite code by symbol, never by line number

## What

Extend `tests/tooling/doc/comment-path-citations.repo.int.test.ts` so a `docs/law` or `.claude/rules` file citing a code file with a line number (a `.ts` path followed by a colon and digits) is refused, and fix the existing cites: `.claude/rules/inference.md`'s `features.ts` cites (already drifted) and `docs/law/model-matrix-anthropic.md`'s curated-row cites. `.claude/rules/comments.md` already bans doc line numbers in comments; this closes the same hole in law.

## Why

Line cites in law drift silently on any edit above them and send readers to the wrong code (inference reads 3 and 10).

## Done when

A planted line cite in a law file fails the cite test, and no law or rule file carries one.

## Evidence

Filled at landing: what ran and where its output is.
