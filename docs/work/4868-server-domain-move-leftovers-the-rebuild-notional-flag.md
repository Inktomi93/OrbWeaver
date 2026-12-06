---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: D
scores: 1,0,0,1,0
area: server
plan: model-facts
---

# Server-domain move leftovers: the rebuild notional flag, two OpenRouter id copies and stale session mint docs

## What

P3s from the server-domains review (deja:46c4a72e-b143-4127-90fd-269d7193fc55). Setting `notional` false at `packages/server/src/domain/stats/substrate/rebuild-rollups.ts` fails no test; two same-named copies of the OpenRouter provider id remain in `packages/inference/src/index.ts` and `packages/client/src/features/user-admin/components/admin-ops-section.tsx`; the docs in `packages/server/src/domain/sessions/service.ts` and `packages/server/src/domain/sessions/contract/service.ts` still forbid a mint site that seeds nothing, which boot-owner now is.

## Why

An unpinned money flag, a restated constant and docs that contradict the boot path each invite a wrong later edit.

## Done when

A rebuild case goes red when the notional flag is dropped; both copies read `OPENROUTER_PROVIDER_ID`; the session docs describe the post-compose seed.

## Evidence

Filled at landing: what ran and where its output is.
