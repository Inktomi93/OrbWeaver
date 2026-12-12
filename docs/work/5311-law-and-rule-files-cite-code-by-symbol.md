---
kind: tooling
status: doing
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tooling
lane: wt/agent-ae6fc1a7bcee8592a
plan: checked-law
---

# Law and rule files cite code by symbol, never by line number

## What

Extend `tests/tooling/doc/comment-path-citations.repo.int.test.ts` so a `docs/law` or `.claude/rules` file, a work item, or a code comment under `packages/**` citing a code file with a line number (a `.ts` path followed by a colon and digits) is refused, and fix the existing cites: `.claude/rules/inference.md`'s `features.ts` cites (the right anchors are in `reports/code-reviewer/2026-12-11-inference-read-10-contracts-b.md` F9), `docs/law/model-matrix-anthropic.md`'s curated-row cites, the drifted cites in `packages/server/src/domain/rpg/tools/rounds/tool-round.ts`, `connection-reachability.tsx` and item 3583. `.claude/rules/comments.md` already bans doc line numbers in comments; this closes the same hole for code line numbers everywhere.

## Why

Line cites in law drift silently on any edit above them and send readers to the wrong code (inference reads 3 and 10).

## Done when

A planted line cite in a law file fails the cite test, and no law or rule file carries one.

## Evidence

Filled at landing: what ran and where its output is.
