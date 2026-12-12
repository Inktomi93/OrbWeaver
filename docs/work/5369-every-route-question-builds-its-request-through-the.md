---
kind: bug
status: open
updated: 2026-12-12
priority: P2
challenge: A
scores: 2,2,2,1,3
area: inference
plan: inference-flow
---

# Every route question builds its request through the turn's own input builder

## What

`turnRouteOf` takes `TurnNeeds`, a plain object each caller assembles by hand, so a preview or probe that misses one input answers for a different route than the send. The chat turn builds its intent in `runTurnPipeline` (`foldGenerationParams` with `customStoppingStrings` and `foreignLabelStops`, then `statedOnConnection`, `withLiteralBreakers`, `materializeMaxOutput`, `wordedIntent` with the turn's speaker names, `withPresetWindow`, `prefillReasoning`, `continues` for the Continue verb, `structured`). `previewRouteOf` and the attachable-types read in `packages/server/src/domain/chat/verbs/read.ts` pass raw `promptConfig.params` and miss all of these but names; the buddy adds `buddyOutputCap` and `carryReasoning` after asking the door. Lift the turn's fold into one builder per send family (chat turn, side generation, buddy round, rpg round) and make `TurnNeeds` a value only those builders mint, as `WordedIntent` is minted only by `wordedIntent`, so every previewer and the send pass the same built value. Source: the two route-input scout maps and `reports/code-reviewer/2026-12-12-cs27-review.md` F1.

## Why

A preview answering for another route has recurred three times (speaker names, word lists, stop strings); each fix patched one missing field while every other hand-built caller kept its gaps.

## Done when

`TurnNeeds` cannot be built outside its minting builders (a `.test-d.ts` refusal), every `turnRouteOf` caller passes a minted value, and a composed case per send family shows the preview's route equals the sent route on a split row where a stop string, a Continue, and a buddy output cap each move the choice.

## Evidence

Filled at landing: what ran and where its output is.
