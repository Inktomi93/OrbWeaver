---
kind: decision
status: open
updated: 2026-12-12
priority: P2
challenge: B
scores: 2,2,1,0,1
area: client
plan: typed-enforcers
---

# No ruling says what a caught error from a frame document may do

## What

Rule it in a new ADR, then build it. The ADR's decision: a frame-document fault is contained at the frame; it is narrowed by class with owned predicates into a typed `FrameFault`, shown as the frame's own error state and logged; a fault the frame survives is logged and the frame draws without the lost rule; an error no predicate recognises is rethrown to the error boundary; no frame hook resolves a failure to `undefined`. The draft ADR text accompanies this item. Build: a tuple-backed `FrameFault` with one owned predicate per class beside the sandbox frame in `packages/ui/src/content/sandbox-frame/`. The render-path and stylesheet faults come from `packages/ui/src/markdown/frame/frame-document.ts`; the mint faults come from `packages/client/src/data/use-card-frame.ts` and `packages/client/src/data/use-plugin-frame.ts`, which already narrow a fetch failure with `isFetchFailure` in `packages/kit/src/fetch-failure/index.ts`. `FrameDocument<T>` in `frame-document.ts` and the card mint state carry a `fault` on their failed state instead of a bare `failed` or `undefined`. A total `Record` of copy over the tuple lives beside the plain-reply notice copy in `packages/client/src/components/plain-content-notice.tsx`, and the plugin surface draws the same error state where it draws nothing today. `useFrameDocument` rethrows an unrecognised error into the surface's error boundary (hold it in state and throw it in render) instead of answering `failed`. `PLAIN_REPLY_REASON` in `packages/client/src/lib/render-trust.ts` keeps only the reasons that are not frame faults. Each site the ADR lists, including `decoded` in `packages/client/src/components/framed-link-confirm.tsx`, cites the decision or changes to follow it. Add the ADR's law line to law 6 in `docs/law/Spine-TypeScript-and-Patterns.md`.

Codemod: none. Each catch site needs its own class decision under D375; hand-edit.

## Why

Without a ruling each catch site decides alone, and a contained fault can hide a broken card from its author: the plugin surface renders nothing when its mint is refused, and the document builder answers one constant state for every error, including a defect in our own render path.

## Done when

The ADR is in the ledger and law 6 links it. Adding a member to the `FrameFault` tuple fails `tsc` in the copy record until it has copy. A component test mounts a card frame and a plugin frame with the mint refused and sees the frame's error state with that class's copy. A test shows an error no predicate recognises, thrown inside the document builder, reaches the error boundary and is not answered with the error state. No frame hook resolves a failure to `undefined`, shown by a scan of `packages/client/src/data/` and `packages/ui/src/markdown/frame/` whose counts the lane reports. Every site the ADR lists cites it.

## Evidence

Filled at landing: what ran and where its output is.
