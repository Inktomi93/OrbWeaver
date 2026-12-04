---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: B
scores: 1,2,2,2,1
area: inference
plan: model-facts
---

# A live turn reports tokensIn as an object: the usage mapper passes the SDK's nested shape through

## What

The first real run of `tests/inference/live/literouter.int.test.ts` failed at `expect(turn.usage.tokensIn).toBeGreaterThan(0)` with `TypeError: actual value must be number or bigint, received "object"`. `ChatUsage.tokensIn` is typed `number | null` (`contract/http.ts:177`), and `@ai-sdk/provider` 4.0.31 carries usage **nested** — `inputTokens: { total, noCache, cacheRead, cacheWrite }` / `outputTokens: { total, text, reasoning }` — which `backends/openai-compat/usage.ts:54-55` already emits. So somewhere between that emitted shape and the turn's usage the nested object is assigned where a number belongs, and no parse catches it because the type is a claim rather than a boundary.

## Why

The accounting readout is the user's money and the fit's input; an object where a number belongs means every token figure from a live turn is unusable. It is the same class as the rest of this plan: a shape crosses a boundary and nothing checks it.

## Done when

The turn's usage carries numbers, taken from the nested fields the provider reports, with a boundary parse that refuses the wrong shape rather than assigning it; a case feeds a nested-usage reply and asserts each counter, and the live suite passes against a real turn.

## Evidence

Filled at landing: what ran and where its output is.
