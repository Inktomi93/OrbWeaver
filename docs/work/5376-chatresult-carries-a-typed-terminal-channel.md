---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: B
scores: 1,1,1,1,2
area: inference
plan: inference-flow
---

# ChatResult carries a typed terminal channel

## What

Hosted results omit `toolCalls` when there are zero calls, so a missing channel cannot be told apart from an empty one (5303 P3-2 and L1). Give `ChatResult` a typed terminal-channel field and make the pipeline read it. Source: `reports/lanes/2026-12-12-iu26-inference-review-p3s.md` draft 2.

## Why

An absent field read as no channel hides a reply that ended on tools.

## Done when

`ChatResult` states its terminal channel by type, every backend sets it, and the pipeline reads it; a case per backend fails when the field is dropped.

## Evidence

Design from lane rb30: make `ChatResult.toolCalls` required as `readonly ToolCallInput[] | null`, null meaning the offered tools did not ride, so the type states the channel and no second field disagrees. Producers: `language-model/result.ts` sets `[]` or the calls when tools went on the wire, null otherwise; `agent-sdk/turn-stream.ts` sets null when `terminal-tools.ts` returns a null mount (the P3-2 defect). `openai-compat/phrase-ban.ts` copies part of a result. `terminalCallsOf` in `chat/engine/pipeline.ts` reads null as a missing channel. Fixtures that build a `ChatResult` gain the field so dropping it fails tsc; one behavior case per backend asserts null against `[]`. Waits for iu28's edit of `language-model/result.ts` to merge.
