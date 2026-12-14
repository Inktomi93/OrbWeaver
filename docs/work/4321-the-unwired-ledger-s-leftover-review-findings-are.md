---
kind: tooling
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 2,1,0,0,2
area: tooling
lane: wt/agent-a5c59b312143b0ec1
plan: unwired-code
---

# The unwired ledger's leftover review findings are closed

## What

Close the ledger review's P3 findings: drop migrated keys the scanner no longer emits, keep one meaning for an entry's `kind` whichever verb ran last, name the line when `readLedger` meets a malformed entry, replace the class-level D360 cites on recovered rows with the specific read, stop marking a covered row gone while it still reports, and repoint open items 4119, 4120, 4207 and 4286 at the ledger.

## Why

The code review of the unwired ledger found these smaller defects beside its blocking ones (report `reports/code-reviewer/2026-11-29-uw-ledger.md`).

## Done when

Each defect has a test or a doc fix, and the open items name the ledger instead of deleted files.

## Evidence

Filled at landing: what ran and where its output is.
