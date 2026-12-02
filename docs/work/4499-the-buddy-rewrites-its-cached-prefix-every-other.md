---
kind: bug
status: open
updated: 2026-12-02
priority: P2
challenge: A
scores: 1,1,3,2,2
area: server
plan: buddy
---

# The buddy rewrites its cached prefix every other step while it trims

## What

The buddy trims its history by a fixed step stride, not by chat's chunk grid, so it rewrites the cached prefix every other step while trimming.

Chat's fit snaps the cut to a grid: `trimChunkTokens` is 10% of the room and `chunkAlignedCut` moves the cut only when growth crosses a boundary (`packages/server/src/domain/chat/assembly/history-budget.ts:98-128`), with the rationale stated at `:101-106` — a fit that drops one row per turn rewrites the whole kept history every turn.

The buddy has no such grid. `sendCopy` computes `trimSteps = floor((steps.length - KEEP_RECENT_STEPS) / KEEP_RECENT_STEPS) * KEEP_RECENT_STEPS` with `KEEP_RECENT_STEPS = 2` (`substrate/context.ts:244-246`, `contract/loop.ts:130`), gated on `recordTokens > size * TRIM_START_SHARE` (0.5, `contract/loop.ts:125`). That is a two-step staircase: once the gate trips, `trimSteps` jumps by 2 every time the step count crosses an even number, and every jump moves the first kept step — so from byte 0 the prompt differs and the whole cache is invalidated, every other step, for the whole 50%-to-80% band until compaction fires at 0.8 (`COMPACT_AT_SHARE`).

What IS right: the synthetic tail (`CONTINUE_LINE`, `BATCH_NUDGE_LINE`, `RESTATE_LINE`) is appended AFTER the cache pin, and the pin is taken over `history.length - tail.length - 1` (`context.ts:249-267`), so a per-turn nudge line never invalidates the prefix. Compaction rewrites the prefix once, by design, and the compaction row is then stable.

Fix: give the buddy the same cut grid chat uses, sized in tokens rather than steps. The engine cannot be shared as it stands — `trimChunkTokens`/`chunkAlignedCut` live inside `domain/chat`, and a buddy import of them is a sideways domain import the tier rules forbid. The cut math is pure, so it moves to `@orb/kit` (an engine lives in kit) and both domains call it; the buddy's `KEEP_RECENT_STEPS` stride then becomes the floor of that cut, not the cut itself.

## Why

Every jump moves the first kept step, so the prefix differs from byte zero and the provider re-writes the whole prompt — on exactly the build steps that are already large with tool output. Chat pays this cost rarely because its cut is grid-aligned; the familiar pays it every two steps.

## Done when

The buddy's cut snaps to the same token grid chat's does, through one pure engine in `@orb/kit` that chat and the buddy both call, with no sideways domain import; a test grows a record through the trim band step by step and asserts the first kept step is unchanged across steps that do not cross a boundary; `pnpm depcruise` stays clean.

## Evidence

Filled at landing: what ran and where its output is.
