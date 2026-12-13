---
kind: work
status: open
updated: 2026-12-13
priority: P3
challenge: B
scores: 2,1,1,1,2
area: server
plan: inference-flow
---

# The connection, chat and domain seams close their review P3s and lockstep hazards

## What

What remains of the findings in `reports/code-reviewer/2026-12-11-inference-read-11-server-connection.md`, `-read-12-chat-seam.md` and `-read-13-domain-seams.md`. `e5f92ffc8d` closed most of them as total projections: the bind race, the `ChatResult` and `ConnectionFields` copies, the mime classifiers, `update_inventory` and buddy role standing. Left: the rpg round vehicle is still chosen in three places. `delivery.ts` and `resync.ts` under `packages/server/src/domain/rpg/tools/rounds/` each compute `toolRound ? "cheap-tools" : "extraction"`, and `tool-round.ts` repeats the `primaryStateRound` / `structuredShapes` choice. Also not yet checked against the tree: the tool-call replay copies, the hand warning-detail lift, the prefill and intent derivations, and the wire-capture capability reads.

## Why

Each field-by-field copy silently drops the next optional field, and the rest are stale or duplicated homes the reviews proved.

## Done when

One function chooses the round vehicle and returns the request, and every caller reads it. Each remaining finding from the three reports is fixed, or ruled with a reason here.

## Evidence

Filled at landing: what ran and where its output is.
