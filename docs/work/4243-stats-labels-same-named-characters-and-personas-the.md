---
kind: work
status: doing
updated: 2026-11-29
priority: P2
challenge: B
area: stats
lane: claude-b
plan: unwired-code
---

# Stats labels same-named characters and personas the way the character view does

## What

Stats' momentum bars, persona bars, persona breakdown rows and leaderboard label a shared name with an id tail (`disambiguatedNames` in `packages/client/src/features/stats/lib/analytics-view-model.ts`); the character view qualifies only when the server marks a name ambiguous, with the handle (`packages/client/src/features/character/lib/character-row-qualifier.ts`, `character.list` `nameIsAmbiguous`).

## Why

Owner ruling: unify on what the character view already does; the same two characters read one way in the library and another in Stats, and the house rule allows one home per concept.

## Done when

Every Stats surface labels a shared character or persona name through the character view's qualifier and the server's ambiguity flag (personas gain the same flag if they lack one), `disambiguatedNames` and its id-tail helper are deleted, and the Stats tests assert the handle-qualified labels for two same-named characters and two same-named personas. Folds in 4240.

## Evidence

Filled at landing: what ran and where its output is.
