---
kind: work
status: open
updated: 2026-12-09
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Capped error bodies drop a cut secret tail, keep the capture literal, and cover the last two readers

## What

From `reports/security/2026-12-08-capped-body-scrub.md`: when the capped read was cut, drop the trailing characters a secret spelling could occupy before decoding and scrubbing, so masking cannot slide a key fragment into the displayed text (F1); scrub the wire capture's raw text without decoding it, keeping `responseBody` the literal wire text its contract in `packages/contracts/src/debug/index.ts` states (F2, ruled here: the contract stands); route `answerAnyStatus` in `packages/inference/src/backends/http/fetch-json.ts` and the endpoint inspector's reader in `diagnostics.ts` through `readCappedStream` (F3).

## Why

A key cut at the over-read edge can leave a fragment in the displayed body, the capture no longer matches its stated contract, and two readers still bypass the shared cap.

## Done when

The report's F1 red test passes, a capture of a whole-JSON reply equals the wire bytes with secrets masked, and no error-body read in `packages/inference/src/backends/` skips `readCappedStream`.

## Evidence

Filled at landing: what ran and where its output is.
