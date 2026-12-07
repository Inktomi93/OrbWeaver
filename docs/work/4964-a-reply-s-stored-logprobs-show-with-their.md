---
kind: work
status: open
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,0,1,1
area: client
plan: model-facts
---

# A reply's stored logprobs show with their alternatives in a debug view

## What

Split from 4955: show a reply's stored logprobs, each token with its alternatives and scores, in a debug view composed from @orb/ui, after the deferred UX pass.

## Why

Logprobs are stored on every route that returns them, but nothing shows them, so the owner cannot read them.

## Done when

The view shows a reply's tokens with their alternatives, reviewed by ux-reviewer.

## Evidence

Filled at landing: what ran and where its output is.
