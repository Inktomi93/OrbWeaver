---
kind: bug
status: open
updated: 2026-12-12
priority: P2
challenge: C
scores: 1,1,1,0,1
area: buddy
plan: inference-flow
---

# The Familiar's build reaction line draws on the workspace limit

## What

The Familiar's build-end reaction line calls the model outside the workspace limit (`packages/server/src/domain/buddy/verbs/react.ts`, called from `loop.ts`), while D364 says every model call in a workspace draws on its limit. Owner ruling: the line is treated like any other workspace call. Count it against the workspace limit and gate it through the same door every other workspace model call uses; when the limit is spent, the line is refused the same way. D364 stands unchanged. Source: `reports/code-reviewer/2026-12-11-inference-read-13-domain-seams.md` F2.

## Why

The code departs from D364, and the owner ruled the code changes, not the ruling. An uncounted call lets a workspace spend past the limit its owner set.

## Done when

The reaction line goes through the workspace limit door; a test with the limit spent shows the line refused and the counter unchanged, and a test under the limit shows the call counted.

## Evidence

Filled at landing: what ran and where its output is.
