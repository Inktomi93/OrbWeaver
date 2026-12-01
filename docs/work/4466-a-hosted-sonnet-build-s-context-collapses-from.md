---
kind: bug
status: open
updated: 2026-12-01
priority: P1
challenge: S
scores: 2,3,3,2,3
area: buddy
plan: buddy
---

# A hosted Sonnet build's context collapses from 29k to 3.7k mid-run

## What

Two live builds of the same request ("I want a minesweeper plugin") on a fresh stage, read through `__orb.buddy`, disagree in a way no model difference explains. Sonnet 5.5 via OpenRouter (`workload_01m8stb68neneb25qq5c479arw`): 8 steps with `tokensIn` **29157, 29006, 28838, 21284, 14149, 11766, 4885, 3692** — a monotonic collapse to an eighth of the starting prompt while the build still ran. Sonnet 5 via OpenRouter (`workload_01m8sssp23f21snyxrky8b47y3`): 19 steps with `tokensIn` **44661 → 45017**, growing. A hosted connection states its window, so the loop should not compact at 29k; something drops the working history partway through the 5.5 run, which is also the most likely reason the two models take different paths. The same run reports `reasoningChars` 256, 311, 564, 700 then **0, 0, 0, 0** — reasoning stops arriving after step 4, which the same investigation must explain (compaction dropping the reasoning parts? the route no longer asking?). Evidence: stage run slots `main-3104`-series trace reads `main-3051370-2026-12-01T22-10-17-859Z` and the 5 run's `main-2993910-2026-12-01T22-02-24-972Z`, stage server log `workload finished ... buddy-build` lines.

## Why

A build whose context is cut in half mid-run forgets what it just read and writes; that is a correctness bug that reads to a person as the familiar being stupid, and the reasoning drop is the same cut seen from the other side.

## Done when

For a hosted connection whose window is stated, a build's `tokensIn` never falls mid-run except where compaction actually ran and the trace says so (one record naming the cut: before/after sizes and why); `reasoningChars` either stays present across steps or the trace names the step where the route stopped returning it; a test drives a multi-step build with a stated window and asserts no unannounced drop.

## Evidence

Filled at landing: what ran and where its output is.
