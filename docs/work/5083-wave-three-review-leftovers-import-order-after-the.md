---
kind: work
status: open
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,1,1,0
area: inference
plan: model-facts
---

# Wave three review leftovers: import order after the curated codemod and the agent-sdk terminal rethrow

## What

- Lane I's codemod placed imports above the file header in eight files under `packages/inference/src/capability/sources/`. Move each header back to the top.
- The rethrow at `packages/inference/src/backends/agent-sdk/terminal-tools.ts` (around lines 47-49) has no test since its getter case was deleted. Find whether any input can reach it. Then either pin it with a case that goes red when it is removed, or close it with a type and delete it.

## Why

This comes from the wave three review. A misplaced header hides a file's purpose. An unreached branch must be figured out, never left in place as harmless.

## Done when

- Every file under `capability/sources/` starts with its header.
- The terminal rethrow is either pinned by a case that fails without it, or removed with the type that proves it cannot run.

## Evidence

Filled at landing: what ran and where its output is.
