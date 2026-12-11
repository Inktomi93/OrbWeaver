---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
---

# The model matrices' cite layers drifted systematically past the sites this batch amended

## What

Law-audit lane L2 (F7): deepseek D-cites mostly drifted (sample: D:175 and D:178-183 still exact), and the anthropic/google line cites shifted with the capability-evidence refactor commits. This batch amended the seven sites whose verdicts ride on them; the systematic rest is unbinned.

## Why

Cite drift proven across all seven matrices is a pattern, not isolated rot — and the citation test only fails missing or unrooted targets, never a drifted line number that still resolves.

## Done when

Re-verify every path:line cite across the seven matrix docs at one pinned HEAD; amend or drop each miss in one change.

## Evidence

Filled at landing: what ran and where its output is.
