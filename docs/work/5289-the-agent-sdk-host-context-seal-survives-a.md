---
kind: bug
status: doing
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a792bc53ad2ead79a
plan: inference-flow
---

# The agent-sdk host-context seal survives a missing plugin directory and an aborted cache check

## What

Bundle of the sdk6 security review's P3 findings (`reports/security/2026-12-11-sdk6-review.md`). The plugin directory under the user runtime dir is cached after its first write and not rewritten if deleted, and what the runtime does with a missing plugin path is unmeasured; if it skips it, the host facts return silently, and its file modes and content have no test. The cache-check stage cap raise restores on failure but not on Ctrl-C or SIGTERM, and two overlapping runs on one stage can leave the raised cap in place. The real-runtime host-context test's resume turn is a fork, so the true resume path is untested, and its comments still describe the removed context carry. The model-matrix law says OpenRouter refused the row when the model only declined the instruction, and the curated agent-sdk placement says observed where it is inferred.

## Why

The seal's whole value is that host facts never reach the model; a deleted directory must not undo it quietly. The review's resume probe at `/tmp/claude-1000/s/543703579903/scratchpad/sdk6-review-resume-probe.int.test.ts` is a starting point (deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

A spawn after the plugin directory is deleted still carries no host fact, with the directory's modes and content pinned by a test; the stage cap restores on a signal and on overlapping runs; a true resume is captured clean; the law and curated wording match what was observed.

## Evidence

Filled at landing: what ran and where its output is.
