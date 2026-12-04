---
kind: work
status: doing
updated: 2026-12-04
priority: P3
challenge: B
scores: 1,1,1,2,1
area: inference
lane: wire-silence
plan: model-facts
---

# Google's serviceTier reads as unread and a refusal cannot carry a continuation token

## What

Two claims in the vendor-reader tables that are not true of the code: `backends/http/provider-metadata.ts:138-145` has no Google case, so `serviceTier` renders as `unread:` on a route that reports it; and `continuationToken` is listed as read although the SDK's flush gate only fires on a length cut, so a blocked turn can never carry one. Both are the same failure in miniature — a table stating a reader that does not exist is a silence wearing a claim.

## Why

A reader table is only worth having if every `read:` entry is true. One that lies is worse than no table, because it tells the next author the work is done.

## Done when

Each entry either reads the field or says `not read` with the reason, the table states which fields a refusal can and cannot carry, and a case over a scripted Google response shows the service tier reaching whatever surface claims it.

## Evidence

Filled at landing: what ran and where its output is.
