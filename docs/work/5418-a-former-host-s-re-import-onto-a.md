---
kind: work
status: open
updated: 2026-12-13
priority: P3
challenge: C
scores: 1,0,1,1,0
area: rpg
plan: authorization-and-visibility
---

# A former host's re-import onto a room that kept its game is proven refused before the game read

## What

The host gate in `packages/server/src/domain/rpg/persistence/portability-write.ts` runs before the existing-game read, but no case proves the order: swapping the two reads left the rpg and import suites green, because the only former-host case deletes the game first (`tests/server/domain/rpg/persistence/import-host-seat.int.test.ts`). Nothing covers the `not-host` line from `import-chat-bundle.ts` either. Found by the security recheck of the cb-authz fix leg.

## Why

If the order flips, a former host learns whether the room has a game.

## Done when

A former-host case keeps the room's game, re-imports, and asserts one not-host note and the game id unchanged. Swapping the gate and the read turns it red.

## Evidence

Filled at landing: what ran and where its output is.
