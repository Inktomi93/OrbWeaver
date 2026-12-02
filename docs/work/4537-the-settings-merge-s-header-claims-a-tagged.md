---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,1
area: server
lane: authoring-fixes
plan: buddy
---

# The settings merge's header claims a tagged-value replace the function does not do

## What

`packages/server/src/domain/settings/substrate/merge.ts:20` says `deepMergeAppSettings` treats a tagged object as one variant that replaces whole (and `deepMergePlain:41` states the same), but the function has no tagged-value branch. No tagged `AppSettings` member exists today, so it is latent; `merge.test.ts` never covers it.

## Why

A header that promises a rule the code does not implement is worse than silence: the next author adds a tagged setting and trusts the merge to replace it whole, and it heals through the strict parse instead.

## Done when

Either the function implements the tagged replace its header and `deepMergePlain` state, with a case over a planted tagged member, or the header says plainly that no tagged member exists and what happens when one is added.

## Evidence

Filled at landing: what ran and where its output is.
