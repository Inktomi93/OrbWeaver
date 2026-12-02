---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: buddy
lane: turn-shape
plan: buddy
---

# The familiar has no sampler intent of its own, and chat's preset never reaches it

## What

The ledger already answers this, and it makes the familiar the last violator. `0c8e88943e` (item 3804) stripped the per-send intent: the five send routes, impersonate, TurnPrep.intent and the engine plumbing no longer carry one, and the turn pipeline now folds the resolved preset's params (`engine/pipeline.ts:826` `foldGenerationParams(ctx.promptConfig.params, …)`) — those words are the ruling: "the preset is the only home for max context, max output and the compaction knobs". The TYPE survived (it is the resolved intent's shape, and `quiet-generate.ts:69` folds a preset into one for quiet generations), but no chat route builds one by hand any more. The familiar does: `loop.ts:173` defines a constant `STEP_INTENT = { carryReasoning: BUDDY_CARRY }` and passes it as the turn's params (`:469`), so its temperature, penalties, effort, max output and stops come from the connection's capability and provider defaults with no preset in the path and no control in the Den or Workshop. Fix it the way 3804 fixed chat: the familiar takes its knobs from a preset (bound to the buddy role, edited where the familiar is edited, resolved through the same fold), and the hand-built constant goes. 4467's step record then names the values and that home as their source.

## Why

The repo already ruled that generation knobs have one home, the preset; a constant intent in the buddy loop is a second home that nobody chose, and it is why the person cannot tell what the familiar is sampling at.

## Done when

The familiar's turn takes its generation knobs from a preset resolved through the same fold chat uses; no hand-built intent remains in the buddy loop; the Den edits that preset where it edits the familiar, and a build's step record names the resolved values with the preset as their source. A test compares the knobs a build sends with the knobs the same preset gives a chat turn on the same connection and finds them equal for equal preset values.

## Evidence

Filled at landing: what ran and where its output is.
