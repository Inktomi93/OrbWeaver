---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,2,2,1
area: inference
lane: cache-measure
plan: buddy
---

# A build's preamble is fixed for the whole build but is sent as uncached system

## What

The wire plan splits the system prompt into a `static` half that the Anthropic/OpenRouter placer marks (`backends/wire/cache-control.ts:242-251`) and a `dynamic` half it never marks.

The buddy fills them as `systemPrompt: { static: buddySystemPrompt(turn.smallWindow), dynamic: turn.preamble }` (`verbs/loop.ts:214`).

The preamble is not volatile: it is built once per build (`preambleText(voice, recall, answers)` at `verbs/loop.ts:883`), stored on the build row (`:726`) and read back as a plain string (`contract` `preamble`, `:174-175`). So on a familiar build the `dynamic` half is byte-stable across every step, and every step re-sends it at full price — while the one cache write it would cost is paid once.

Chat's dynamic half genuinely changes per turn, so the split is right there; the buddy inherited it without the volatility that justifies it.

## Why

On a long build the preamble is re-sent uncached on every step, which is exactly the cost the cache exists to avoid. On Anthropic with the shipped `ttl: "1h"` the write carries a 2x premium, so this is a measurement before a change, not an assumed win — a one-step build loses.

## Done when

Measured: capture a real multi-step build's wire bodies on an Anthropic (or OpenRouter explicit-cache) route with 4468's echo capture and compare tokens written vs read for the preamble, then either move the preamble into `static` for builds (the system marker already covers it once `rows[0].text` is the joined static half) with a test asserting one write across steps, or record why the write premium makes it not worth it.

## Evidence

Filled at landing: what ran and where its output is.
