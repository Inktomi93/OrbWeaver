---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: B
scores: 2,0,2,1,1
area: inference
plan: model-facts
---

# A malformed provider body is retried when its text mentions a timeout or network word

## What

`packages/inference/src/backends/http/error-classify.ts` tests the error name and message against a transient-word pattern, so an SDK parse or validation error whose bytes contain timeout, connection, network or overload is classified retryable. The agent-sdk malformed-fields error is retryable too. Classify SDK parse and validation errors by type before the word match. Review: `reports/code-reviewer/2026-12-04-model-facts-wire.md` P2-5 and P3-3.

## Why

A live OpenAI chat turn hung in retry backoff on such a body; a retried malformed body re-bills and never succeeds.

## Done when

A malformed body is non-retryable whatever its text says, on every SDK wire and the agent-sdk wire, each with a case containing a transient word.

## Evidence

Filled at landing: what ran and where its output is.
