---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,1,1,1
area: chat
plan: model-facts
---

# A domain continue records that the reply reached its output cap

## What

From the backends lane (deja:46c4a72e-b143-4127-90fd-269d7193fc55): a continue re-stamps the variant's run numbers, so a reply that reached its output cap and was continued never shows the cap was reached; 3575 closed on the single predicate and the Google continuation proof.

## Why

The run facts a user reads should say a reply hit its cap, even after a continue.

## Done when

A continued variant keeps the fact that an earlier call reached the output cap, read through `variantRunFactsOf`, with a case.

## Evidence

Filled at landing: what ran and where its output is.
