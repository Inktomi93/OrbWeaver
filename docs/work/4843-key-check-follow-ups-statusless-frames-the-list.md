---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Key-check follow-ups: statusless frames, the list release on remove, and the admin re-parse

## What

Three gaps from the keys lane: no case pins that a JSON error frame with no numeric status reads `server` and retryable (`frameFailure` in `packages/inference/src/backends/v4/stream.ts`, a mutation survivor); the remove verb's endpoint-list release drops a stored snapshot no product read can show, so it has no product-visible case; and the domain re-parse in `patched` (`packages/server/src/domain/connection/verbs/admin-providers.ts`) is reachable only through the router now that declared paths are a parsed brand. Add the frame case; prove the release through a product read or record why the stored snapshot has no reader; find why the re-parse exists, then keep it with a cited reason or delete it. Source: `reports/lanes/2026-12-05-keys-and-secret-text.md`.

## Why

An untested frame class can drift to `unknown`, a persistence verb with no case is unproven, and code no caller can reach is either a missing caller or dead.

## Done when

The statusless frame case goes red when its table row changes; the release has a product-visible case or a recorded no-reader reason; the re-parse is deleted or carries its reason and a case.

## Evidence

Filled at landing: what ran and where its output is.
