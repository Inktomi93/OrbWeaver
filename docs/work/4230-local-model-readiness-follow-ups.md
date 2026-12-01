---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 2,2,1,2,1
area: embeddings
---

# Local model readiness follow-ups

## What

From the first-use download review: a failed load with no call to meet it fails one later unrelated search; the rerank warning copy is wrong while the model downloads and never says it recovered; the readiness marker keys on slot and model id only, so a dtype or ONNX variant change waits silently; caches from before the marker report downloading once; ready takes no abort signal so a cancelled embed still runs; databank and plugin search have no downloading status or test of their own; a settings import or reset that turns memory on does not start the download; the docs give two different model sizes.

## Why

Each is a small honesty gap in a status users wait on.

## Done when

Each case has a red-first test or a measured doc fix: the stale error is not replayed, the warning names the download and its recovery, the marker includes the variant, old caches are recognized, ready honors abort, databank and plugin search show the status, an import that enables memory starts the download, and one measured size appears everywhere.

## Evidence

Filled at landing: what ran and where its output is.
