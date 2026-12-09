---
kind: work
status: open
updated: 2026-12-09
priority: P3
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# Each wire's turn runner states every shared turn step it runs or skips, in one total table

## What

Owner asked whether inference still has crunchy parts (deja:64c78e53-479e-4fb9-8f2f-1ddb961ff34b). The turn runners (`runOpenAiCompatChatTurn` in `packages/inference/src/backends/openai-compat/chat.ts`, `runOpenAiCompatResponsesTurn` in `responses.ts`, `runAnthropicChatTurn`, `runGoogleChat`, the agent-sdk `runChatTurn`) each call the shared turn steps by convention. Measured on main, the steps differ by wire: `spelledReplyRefusal` runs only on chat completions, `rateLimitCanaryEvent` not on Google, `servicePricedStandard`, `foldTap` and `turnFailureClassifier` only on the two OpenAI-compatible runners. Judge each gap as wire-specific or drift, fix the drift red-first, and record the answer per wire in one `as const satisfies Record<TurnStep, ...>` table that names a reason for each skip, so a new shared step fails `tsc` until every wire answers.

## Why

A step one wire skips is invisible today, and a server notice read as model words or a missed rate-limit canary on one wire only shows up as a bug report. `pnpm exec jscpd packages/inference/src` shows the runners copying each other where a shared helper exists: `runAnthropicChatTurn` inlines its own failure `classify` (`packages/inference/src/backends/anthropic-messages/chat.ts`) where the OpenAI-compatible runners use `turnFailureClassifier`, and the tail of each runner (span events, cache counts, `live.settle`) is pasted between the Anthropic, chat-completions, Responses and Google runners. Fold each copy into its shared helper in the same change.

## Done when

The table covers every runner and every shared step, each skip has a reason, each drift found has a fix with a case that failed first, and adding a step to the table fails `tsc` until each wire states it.

## Evidence

Filled at landing: what ran and where its output is.
