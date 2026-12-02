---
kind: bug
status: doing
updated: 2026-12-02
priority: P1
challenge: S
scores: 2,3,3,2,3
area: buddy
lane: sonnet-remeasure
plan: buddy
---

# A hosted Sonnet build's context collapses from 29k to 3.7k mid-run

## What

Two live builds of the same request ("I want a minesweeper plugin") on a fresh stage, read through `__orb.buddy`, differ in a way no model difference explains. Sonnet 5.5 via OpenRouter (`workload_01m8stb68neneb25qq5c479arw`): 8 steps with `tokensIn` **29157, 29006, 28838, 21284, 14149, 11766, 4885, 3692**. Sonnet 5 via OpenRouter (`workload_01m8sssp23f21snyxrky8b47y3`): 19 steps with `tokensIn` **44661 -> 45017**. TWO explanations fit the 5.5 drop and the trace cannot separate them: (a) compaction or the loop's trim ran mid-build, or (b) the early steps carried the skill/example files the model read and the later ones only the transcript, so the prompt legitimately shrinks. The same run reports `reasoningChars` 256, 311, 564, 700 then **0, 0, 0, 0**, which has its own two candidates (the route stopped returning reasoning, or the parts were dropped). 4467's per-step window/size/smallWindow record is what decides (a) vs (b); this item closes only when the trace names which it was.

## Why

A build whose prompt genuinely shrinks is fine; a build whose context was cut is a correctness bug that reads as the familiar being stupid. Without the window and size on the step, the two look identical from outside.

## Done when

For a hosted connection whose window is stated, a build's `tokensIn` never falls mid-run except where compaction actually ran and the trace says so (one record naming the cut: before/after sizes and why); `reasoningChars` either stays present across steps or the trace names the step where the route stopped returning it; a test drives a multi-step build with a stated window and asserts no unannounced drop.

## Evidence

Re-measured on main after the 4485/4487/4490/4491/4467 batch. Sonnet 5.5 via OpenRouter, same request: `workload_01m8tbjt…`, trace `sonnet-remeasure-736729`. Before: `tokensIn` 29157→3692 with the collapse. After: 3685→19448 monotone — the collapse does not reproduce; the window reports 1M and size 1M. NOT closed: no named compaction record and no no-drop test, `reasoningChars` is 0→417 with a zero step unnamed, and step 7 died `provider-failed` mid-tool-call (4498).
