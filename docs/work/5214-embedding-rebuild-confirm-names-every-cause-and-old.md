---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,1,1,0
area: server
plan: model-facts
---

# Embedding rebuild confirm names every cause and old generations gain their facts

## What

From `reports/code-reviewer/2026-12-10-two-day-server-db.md`: the recorded space facts are narrower than what decides a move, so re-binding to a second connection with the same model and server confirms a rebuild with no named cause (`primitives/embedding-generation/index.ts`); a generation minted before the space facts column never gains its facts while live (`generation.ts`, compare `adoptNarrowedFingerprint`); the quality-fold replay test uses literal preset ids and skips owner and stamp columns; `turn-fault-outcome.suite.int.test.ts` was loosened to a substring; leaf reasons reach the user with code markup and an unset API reads as changed from not set to none.

## Why

A rebuild confirm that names no cause asks the user to approve a costly rebuild blind, and the loosened tests no longer pin what they claim.

## Done when

The confirm names a cause for every move it announces, a live pre-column generation gains its facts, the replay test checks every rebuilt column, the fault test asserts the full words, and leaf reasons render as plain words.

## Evidence

Production: `packages/server/src/domain/embeddings/persistence/generation.ts` adopts today's space facts onto a live generation that recorded none (`onConflictDoUpdate` with `setWhere isNull(spaceFacts)`), so a factless pre-column generation stops reading as not recorded; `packages/client/src/lib/embedder-rebuild.ts` names the connection row, headers, extras or address path when a recorded move lists no differing fact; `packages/contracts/src/inference/embed-space-facts.ts` compares the no-API sentinel and an absent API equal; `packages/contracts/src/inference/capability/embedding.ts` leaf reasons carry no backtick markup.

Tests, each proved red against a planted production break and restored: `tests/server/domain/embeddings/persistence/space-facts-preview.int.test.ts` (a twin re-bind moves with no named fact; a factless generation gains facts on the next resolve), `tests/client/lib/embedder-rebuild.test.ts` (the unnamed cause renders; a leaf reason renders with no markup), `tests/contracts/inference/embed-space-facts.contract.test.ts` (the sentinel equals absent, a real API move is named), `tests/db/migrations/preset-quality-fold-replay.int.test.ts` (TypeID ids; owner, kind and stamps survive the rebuild), `tests/server/domain/chat/engine/turn-fault-outcome.suite.int.test.ts` (the effort_clamped code and the room warning's applied effort, no prose).

The v8 to v9 lift that handed a stored preset's effort and temperature to background roles is closed by item 5222 (D304: a stored preset's quality drops and folds into nothing; a message variant keeps the 0061 fold). Migration 0062 is untouched and no schema change was needed.
