---
kind: bug
status: doing
updated: 2026-12-08
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a9e90036380ed116e
plan: custom-endpoints
---

# A route that takes no cache markers stays silent when the user never asked for caching

## What

Every Ollama turn on a default connection carries a `cache_control_adjusted` warning ("App-authored prefix markers are unsupported on this route"). This happens because prompt cache is on by default, and the live role-floor suite found it (`reports/lanes/2026-12-07-live-role-floor.md`).

Warn only when the user chose a cache setting for that connection or preset. A default-on cache on a route that takes no markers is simply not placed. Also correct the comment in `packages/inference/src/backends/agent-sdk/turn-input.ts`: seed alternation is the house shape, not a wire rule. The Anthropic API combines consecutive same-role turns, as probed live.

## Why

A warning that fires every turn on a default setup trains users to ignore warnings.

## Done when

A default Ollama connection's turn raises no cache warning, and a connection where the user chose a cache lifetime still warns. Both are proved red first through `runChatTurn`.

## Evidence

Filled at landing: what ran and where its output is.
