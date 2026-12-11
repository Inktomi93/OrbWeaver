---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,0,1,0
area: client
plan: model-facts
---

# The readout's fallback tag has no state that can raise it

## What

The preset readout prints a fallback cause on an axis line (axisCarriedLines, CANDIDATE_TAG_WORDS.fallback), but its planner call (composePresetTurn in packages/inference/src/plan/compose.ts) asks with no tools, no trailing assistant row and no structured formats. Every conflict row that lets an axis give way needs one of those, so the preview can never choose a fallback and the words are unreachable from it. Decide: preview the preset with the room's tools and tail so the readout says what the turn will do, or drop the tag from the readout.

## Why

A staged CT cannot show a state the product cannot produce, and a hand-built axes prop would be the fixed payload Spine-Testing section 9 bans. Found while staging 5203.

## Done when

The readout either raises a fallback tag from a real preset on a real connection, with a CT asserting it, or the unreachable words and their test are removed in the same change.

## Evidence

The falling-back axis tag cannot be raised by any state the readout can reach, so the tag and its word table are removed, not staged. The readout previews a preset with no tools, trailing message or structured output (`packages/inference/src/plan/compose.ts` `composePresetTurn`), and the fallback candidates exist only for those axes (`plan/tools.ts`, `plan/turns.ts`, the structured permissions in `compose.ts`); reasoning and sampling propose an off-fallback candidate, but the preview never chooses it. `CANDIDATE_TAG_WORDS` had no other reader. Commit: "refactor(client): the preset readout drops the fallback cause it can never show". Ran: `pnpm typecheck packages/client/tsconfig.json` clean; `pnpm test:ct tests/client/features/preset/components/preset-readout-turn-warnings.ct.tsx` and `tests/client/features/credentials/components/add-connection-own-server.ct.tsx`, 21 passed. A deletion has no red proof.
