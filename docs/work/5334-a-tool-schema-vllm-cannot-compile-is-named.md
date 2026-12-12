---
kind: bug
status: doing
updated: 2026-12-12
priority: P2
challenge: B
scores: 1,2,1,1,1
area: rpg
lane: wt/agent-ae6be6cc24995591f
plan: inference-flow
---

# A tool schema vLLM cannot compile is named instead of falling to salvage

## What

Before 5317, a strict `update_party` with a root `oneOf` came back from vLLM as stringified arrays on every entry: the engine silently skipped the grammar, and the round fell to salvage with nothing reported. The plan now refuses root unions, but any other construct the engine cannot compile would fail the same silent way. Find whether vLLM reports an uncompilable schema (response field, header or log), and make the round or the plan name it as a warning instead of salvaging. Source: `reports/lanes/2026-12-11-rp16-tool-object-root.md` draft 2.

## Why

A state round that loses its grammar writes unenforced state with no warning, which hides the exact failure the guided path exists to prevent.

## Done when

A live or recorded vLLM case shows how the engine reports an uncompilable schema, and the round raises a named warning for it, red first.

## Evidence

Filled at landing: what ran and where its output is.
