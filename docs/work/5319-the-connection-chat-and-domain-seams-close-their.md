---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: B
scores: 2,1,1,1,2
area: server
plan: inference-flow
---

# The connection, chat and domain seams close their review P3s and lockstep hazards

## What

Every remaining P3 finding and lockstep hazard in `reports/code-reviewer/2026-12-11-inference-read-11-server-connection.md`, `-read-12-chat-seam.md` and `-read-13-domain-seams.md` not owned by 5314, 5315, 5316 or the resolve-generic item: the bind race and its false conflict-target claim, untested undo paths, stale comments and empty re-exports, buddy role logic in the composition root, field-by-field copies of `ChatResult`, `ConnectionFields`, wire capture and capability reads that drop new optional fields, the hand warning-detail lift, two mime classifiers, the prefill and intent derivations done twice, `update_inventory` as a magic string, the tool-call replay copies, and the round vehicle chosen twice.

## Why

Each field-by-field copy silently drops the next optional field, and the rest are stale or duplicated homes the reviews proved.

## Done when

Each finding in those reports is fixed or ruled with a reason here, and each field copy becomes a total projection `tsc` checks.

## Evidence

Filled at landing: what ran and where its output is.
