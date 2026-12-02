---
kind: bug
status: doing
updated: 2026-12-02
priority: P1
challenge: S
scores: 2,3,2,2,3
area: buddy
lane: sonnet-remeasure
plan: buddy
---

# A Sonnet build ran 19 steps at 45k tokens each, and reasoning was captured on one step

## What

The trace of the Sonnet (OpenRouter `anthropic/claude-sonnet-5`) build for "I want a minesweeper plugin", read through `__orb.buddy("workload_01m8sssp23f21snyxrky8b47y3")` on the stage, shows `step` records up to **19**, `tokensIn` growing 44661 -> 44757 -> 44892 -> 45017 across consecutive steps, `tools: ["bash","write","edit","ask_user"]` on every step, and `reasoningChars` **0** on every step but the last (135). The Den meanwhile counts `thoughts` in the collapsed row (6, then 8, then 9) — a count the trace cannot account for if reasoning is absent, so either the row counts something that is not a thought or the live tail adds running thoughts that the stored step then drops. Two questions to separate: why a tiny plugin needs 19 model round trips each carrying the whole 45k prompt, and why a route expected to think reports zero reasoning characters. Evidence: stage run slots `main-2962654-2026-12-01T21-57-20-172Z` (the screenshots with the counters) and `main-2993910-2026-12-01T22-02-24-972Z` (the trace read), stage server log `workload finished ... buddy-build`.

## Why

Nineteen steps at 45k tokens is either a loop that never learns what it already did or a prompt that re-sends everything; and a thinking model whose thinking is recorded as zero means the Den's thought count and the trace disagree about the same build.

## Done when

The step count for a request of this size is explained (each step's tool calls and why the next one was taken, in the trace), `tokensIn` stops growing linearly once the workspace is read, and `reasoningChars` matches what the route actually sends; the Den's thought count equals the number of reasoning records the trace holds, with a test that fails when a live tail is counted twice.

## Evidence

Re-measured on main after the cache-depth (4485), sent-cap reserve (4487), clip (4490), overflow recovery (4491) and window/sampler record (4467) landed. Sonnet 5 via OpenRouter, same request: `workload_01m8tbajg3…`, trace `sonnet-remeasure-680064`. Before: 19 steps, `tokensIn` 44661→45017, `reasoningChars` 0 on every step but one (135). After: 12 steps (the 12th cut), `tokensIn` 3738→29400 monotone, `reasoningChars` non-zero on 8 steps, wire-confirmed. The filed symptoms do not reproduce. NOT closed: the 12th step ends `finishReason:\"length\"` at 2048/2048 with an EMPTY reply and the build still ends `replied` (4497), and a zero-reasoning step is not named in the trace.
