---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: B
scores: 1,2,1,2,1
area: inference
plan: model-facts
---

# The hardcoded-side-gen-sampling rule guards the callers and not the fold that decides the values

## What

`eslint.config.ts:2675` scopes `orb/no-hardcoded-side-gen-sampling` to `packages/server/src/domain/**` and `entry/**`, while the rule's message points at `resolveSideGenSampling`, which is `packages/inference/src/funnel/resolve-side-gen.ts:13`. A literal `temperature: 0.3` written into a request bag anywhere in inference is invisible to the rule, so the code that decides sampling for a side generation sits outside the check that forbids hardcoding it.

## Why

The rule exists because a sampling number belongs in the posture table rather than in a call site. Its scope covers the callers and not the owner, so the one edit most likely to reintroduce a literal is unguarded — and a naive widening to all of inference would flag curated catalog data, which legitimately states sampling defaults.

## Done when

The rule reaches the code that builds a side-generation request, `packages/inference/src/{backends,roles,funnel}/**`, without covering curated catalog data; a case shows a hardcoded literal in a funnel or role refused, and a catalog row's stated sampling default not refused.

## Evidence

Filled at landing: what ran and where its output is.
