---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: A
scores: 1,1,2,3,2
area: server
lane: cache-measure
plan: buddy
---

# The buddy rewrites its cached prefix every other step while it trims

## What

The buddy's trim shortens old steps IN PLACE rather than dropping them: `sendCopy` computes `trimSteps` from the step count in a stride of `KEEP_RECENT_STEPS` (`packages/server/src/domain/buddy/substrate/context.ts:244-246`) and maps the first `trimSteps` steps through `trimmed`, which replaces a tool result with a note and a call's arguments with a trimmed note (`:157-165`). The array keeps every row.

So chat's chunk grid has no target here. `chunkAlignedCut` exists to keep a DROP stable across turns (`packages/server/src/domain/chat/assembly/history-budget.ts:98-128`); the buddy does not drop, it rewrites the text of the oldest rows, and each time the stride advances two more rows change content. Because the cache entry that matters ends at the turn's own pin, a change in the middle invalidates that entry even though the rows before it are untouched.

Compaction already rewrites the whole prefix once at `COMPACT_AT_SHARE` (0.8, `packages/server/src/domain/buddy/contract/loop.ts:127`), so this only costs anything in the band between `TRIM_START_SHARE` (0.5) and compaction.

## Why

Every jump moves the first kept step, so the prefix differs from byte zero and the provider re-writes the whole prompt — on exactly the build steps that are already large with tool output. Chat pays this cost rarely because its cut is grid-aligned; the familiar pays it every two steps.

## Done when

Measured first, with the step record's own numbers and the provider echo: the tokens sent and the cache reads and writes through the 50%-to-80% band, with the trim and with it removed. Then one of three is chosen and recorded — remove the trim and let compaction own shrinking (more tokens sent, a stable prefix), coarsen the stride so the content changes far less often, or keep it as is because the cache cost is smaller than the tokens it saves. No chunk grid is ported, because the buddy drops nothing for a grid to align.

## Evidence

Filled at landing: what ran and where its output is.
