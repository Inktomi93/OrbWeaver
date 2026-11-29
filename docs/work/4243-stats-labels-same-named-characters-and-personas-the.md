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

Every Stats surface follows `docs/law/ui-surface-and-interaction-rules.md` §6.6 through the existing per-entity rules: characters through `characterRowQualifier` and the server's `nameIsAmbiguous`, personas through the persona list's collided-only qualifier (lifted from `persona-list.tsx` into one shared function both call, counted over the whole persona list); `disambiguatedNames` and its id-tail helper are deleted; the Stats tests assert the qualified labels for two same-named characters and two same-named personas, and §6.6's checker line names them. Folds in 4240.

## Evidence

Filled at landing: what ran and where its output is.
