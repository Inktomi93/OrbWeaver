---
kind: bug
status: open
updated: 2026-12-12
priority: P2
challenge: C
scores: 1,1,1,1,1
area: embeddings
plan: inference-flow
---

# The rebuild guard keeps a second guarded edit made while the first asks

## What

In the connection editor, two different rebuild-checked fields edited within one preview round trip lose the first write silently: the second preview replaces the first. Since 5332 the background switch is a guarded field, so a switch press plus a model or fact edit in one round trip can lose one of them. The model-check race fix in `connection-editor.tsx` (saving only the model-check field when the model list answers) has no test either: with it reverted, every editor CT stays green. Sources: `reports/lanes/2026-12-11-cn15-connection-p2s.md` leg 3 draft, `reports/code-reviewer/2026-12-11-cn15-leg3-review.md` F2 and C4.

## Why

A user's edit vanishes with no notice, which is data loss on a settings surface.

## Done when

A CT edits two guarded fields within one round trip and both land, each through its own confirm or one combined confirm, red first; a CT covers the model-check race, red with the fix reverted.

## Evidence

Filled at landing: what ran and where its output is.
