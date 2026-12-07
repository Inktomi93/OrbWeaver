---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,2,1,2
area: inference
lane: wt/agent-a779a98e24817a69b
plan: model-facts
---

# The openai-compat backend spells its body keys, verdicts and error rule once

## What

- `packages/inference/src/backends/openai-compat/body.ts:160,240,310,342,396,422`: write `[CHAT_BODY_KEY.messages]`.
- `body.ts:155` `reattachRows`: report a row-count mismatch under its own code, not `image_edit_dropped`. Check `anthropic-messages/chat.ts:346` in the same change.
- `raw-tap.ts:93` `DeltaHandling` and `responses-dialect.ts:98` `FrameHandling`: type each verdict with the prefix constants `RefusedVerdict` and `DroppedVerdict` from `contract/wire-vocabulary.ts`, so the prefix and the table cannot drift.
- `tokens.ts:323` `resolveBannedPhrases`: make it a `Record<BannedStringsSpelling, VerdictFn | null>`.
- `system-fingerprint.ts:22` `BAG_FIELD`: export it, and key `systemFingerprintBagSchema` (`backends/wire/provider-metadata.ts:185`) by it.
- `chat.ts:482` and `responses.ts:249` `classify`: replace both with one shared classifier that holds the 403 rule.
- `chat.ts:397` `planChatCompletionsTurn` and `responses.ts:164` `planResponsesTurn`: build the shared `composeTurn` inputs in one builder. `anthropic-messages/chat.ts:289` and `google/chat.ts:74` use it too.
- `ollama-native.ts:22` `THINK_KEY`, `:23,36` and `chat.ts:65` `OLLAMA_THINK_KEY`: replace with one exported key. Use `CHAT_BODY_KEY.reasoningEffort` for `reasoning_effort`.
- `embed.ts:42,46` and `image-embed.ts:54,56`: share one `INPUT_TYPE_KEY` and `DEFAULT_INPUT_TYPES` from `backends/wire/embedding-input.ts`.
- The structured plan's `parallel_tool_calls` is item 5073.

The files have moved since the audit. Find each symbol by name.

P3 pointers: `reports/inference-crunch/shard-3.md` lines 40-46; `reports/inference-crunch/shard-4.md` lines 9, 11, 13, 14, 17, 18, 20, 23-26, 31-52, 57, 60-66; `reports/inference-crunch/shard-7.md` line 12.

## Why

The SECURITY 403 rule, the embed input words and several own keys exist as hand copies that tsc does not tie together.

## Done when

rg finds no bare `messages:` key in `body.ts` and one `classify` body under `packages/inference/src/backends`, and a plant that renames the `witnessed` verdict prefix fails tsc.

## Evidence

Filled at landing: what ran and where its output is.
