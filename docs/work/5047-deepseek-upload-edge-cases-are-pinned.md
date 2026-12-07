---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: B
scores: 1,2,1,1,1
area: inference
lane: wt/agent-aaa0fe30a7e6431c4
plan: model-facts
---

# DeepSeek upload edge cases are pinned

## What

Kill the surviving mutants in `document-upload.ts` and `executor.ts`:

- the detached supervision
- the per-credential upload join key
- the refused-error filter
- the single send of a refused request

Also:

- Look up a stored id of an unknown shape instead of forgetting it.
- Have a detached upload that finishes after a key rotation record nothing.
- Import the copied literals in its test.

## Why

The train E review left these paths unpinned, and two of them could bill again or keep a stale id after a rotation.

## Done when

A mutation run on the upload code shows no survivor in those paths, and each edge has a `runChatTurn` case.

## Evidence

Filled at landing: what ran and where its output is.
