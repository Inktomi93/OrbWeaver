---
kind: bug
status: doing
updated: 2026-12-12
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a85ede1656c9f3c44
plan: inference-flow
---

# An image search query takes query priority on local-light

## What

`packages/inference/src/backends/local-light/scheduled-cache.ts` marks every `embedClipTexts` call as indexing and the runtime contract gives the call no query marker, so a person's image search from `packages/server/src/domain/search/verbs/images.ts` waits behind all queued indexing and never uses the query worker. Source: read-8 report P2-2.

## Why

`docs/law/Knowledge-Cluster.md` promises interactive query embeds priority; image search breaks it.

## Done when

An image query runs ahead of queued indexing on the query worker, proven by a queue-order test red first.

## Evidence

Filled at landing: what ran and where its output is.
