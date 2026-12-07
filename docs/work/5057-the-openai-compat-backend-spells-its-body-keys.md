---
kind: work
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,2,1,2
area: inference
plan: model-facts
---

# The openai-compat backend spells its body keys, verdicts and error rule once

## What

- `packages/inference/src/backends/openai-compat/body.ts:160,240,310,342,396,422`: write `[CHAT_BODY_KEY.messages]`.
- `body.ts:155` `reattachRows`: report a row-count mismatch under a code of its own, not `image_edit_dropped`; check `anthropic-messages/chat.ts:346` in the same change.
- `raw-tap.ts:93` `DeltaHandling` and `responses-dialect.ts:98` `FrameHandling`: type each verdict with the prefix constants (`RefusedVerdict`, `DroppedVerdict` in `contract/wire-vocabulary.ts`), so the prefix and the table cannot drift.
- `tokens.ts:323` `resolveBannedPhrases`: a `Record<BannedStringsSpelling, VerdictFn | null>`.
- `system-fingerprint.ts:22` `BAG_FIELD`: export it and key `systemFingerprintBagSchema` (`backends/wire/provider-metadata.ts:185`) by it.
- `chat.ts:482` and `responses.ts:249` `classify`: one shared classifier that holds the 403 rule.
- `chat.ts:397` `planChatCompletionsTurn`, `responses.ts:164` `planResponsesTurn`: one builder for the shared `composeTurn` inputs, also used by `anthropic-messages/chat.ts:289` and `google/chat.ts:74`.
- `ollama-native.ts:22` `THINK_KEY`, `:23,36` and `chat.ts:65` `OLLAMA_THINK_KEY`: one exported key, with `CHAT_BODY_KEY.reasoningEffort` for `reasoning_effort`.
- `chat.ts:199` `parallelToolCallsBody`, `:227` `openRouterShape`: one predicate for `parallel_tool_calls`; settle whether the structured plan's `parallelToolCalls: false` should ride the compatible and native shapes.
- `embed.ts:42,46` and `image-embed.ts:54,56`: one `INPUT_TYPE_KEY` and `DEFAULT_INPUT_TYPES` in `backends/wire/embedding-input.ts`.
  P3 pointers: reports/inference-crunch/shard-3.md lines 40-46; reports/inference-crunch/shard-4.md lines 9, 11, 13, 14, 17, 18, 20, 23-26, 31-52, 57, 60-66; reports/inference-crunch/shard-7.md line 12

## Why

The SECURITY 403 rule, the embed input words and several own keys exist as hand copies that tsc does not tie together.

## Done when

rg finds no bare `messages:` key in `body.ts` and one `classify` body under `packages/inference/src/backends`, and a plant that renames the `witnessed` verdict prefix fails tsc.

## Evidence

Filled at landing: what ran and where its output is.
