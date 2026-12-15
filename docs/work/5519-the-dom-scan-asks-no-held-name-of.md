---
kind: bug
status: open
updated: 2026-12-15
priority: P1
challenge: B
scores: 2,2,1,1,1
area: tooling
plan: unwired-tool
---

# The dom scan asks no held name of server message and warning text

## What

The whole-tree runs on 2ae09ca04e and c5a7fec7d1 ask held names of untagged server message and warning templates that no selector or page script ever takes (deja:97933d8c-900f-4f62-977c-25fff656bf66). Examples: the unlisted line in `listingOf` in `packages/inference/src/backends/wire/model-listing.ts`, `savedCredentialOnlyReason` in `packages/inference/src/backends/wire/list-copy.ts`, `fixedRetentionWarning` in `packages/inference/src/plan/cache.ts`, and `droppedWarning` in `packages/inference/src/plan/sampling.ts`. Each walks thousands of frames deep through the model and provider strings of the inference code. Find the sink and the value-reach path that collects each of these templates into `#selectorTemplates` or `#scriptNames` in `tooling/src/unwired/scans/dom/dom.ts`, with path:line for every hop. Fix the reach rule that lets server text flow into a selector or script sink, rather than listing the files.

## Why

These asks are most of the dom scan's held time, now its longest stage, and they judge nothing: a provider warning is never a selector.

## Done when

A planted tree whose server warning template reaches a value the dom scan follows shows no held ask for it, red before the fix, with a real selector template at the same sink still asked; a whole-tree run lists none of the four examples among its held asks past the step mark.

## Evidence

Filled at landing: what ran and where its output is.
