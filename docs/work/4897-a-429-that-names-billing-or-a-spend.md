---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# A 429 that names billing or a spend cap is a billing refusal and never retries

## What

Read the body of a 429 on the OpenAI and Anthropic wires and classify the spend codes as `billing`, not retryable. OpenAI codes: `credit_balance_exhausted`, `organization_spend_limit_exceeded`, `project_spend_limit_exceeded`, `api_key_spend_limit_exceeded`, `organization_usage_limit_exceeded` and `usage_limit_exceeded`; `rate_limit_exceeded` and `slow_down` keep retrying. Anthropic code: `error.details.error_code` of `enforced_spend_limit_reached`. Read Anthropic's `x-should-retry` header too: the vendor sent it on every error in the capture and nothing in `packages/inference/src` reads it. Today `classifyHttpAnswer` reads the body for a 400 only and `classifyHttpStatus` maps every 429 to a retryable rate limit (`packages/inference/src/backends/http/error-classify.ts:60-62,85-90`).

## Why

A user out of credits or at a spend cap waits through the retries and is told to slow down, and a retry cannot succeed until the vendor resets the cap. The codes come from <https://developers.openai.com/api/docs/guides/error-codes>, <https://developers.openai.com/api/docs/guides/spend-limits> and <https://platform.claude.com/docs/en/api/errors> (`docs/law/openai-api-surface.md`, `docs/law/anthropic-api-surface-replies.md`). Docs-only: no probe could apply, because a billing 429 cannot be drained from the operator account safely, and the code read shows the gap.

## Done when

A case per code drives the real classifier and the turn fails once with the billing kind and no retry. 429s with `rate_limit_exceeded` and `slow_down` still retry, and a response with `x-should-retry: false` does not retry.

## Evidence

Filled at landing: what ran and where its output is.
