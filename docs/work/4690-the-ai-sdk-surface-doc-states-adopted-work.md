---
kind: work
status: open
updated: 2026-12-04
priority: P3
challenge: B
scores: 1,1,1,2,1
area: inference
plan: model-facts
---

# The AI SDK surface doc states adopted work as pending and omits the two surprises that cost a call

## What

`docs/law/ai-sdk-surface.md` lists four adopt items that have landed (`convertUsage` at `model.ts:143,214`; the literal-delimiter `extractReasoningMiddleware` at `think-tags.ts:36-58`; the `/responses` cache trio at `responses.ts:99-111`; `supportsMultiPartToolContent` at `model.ts:152`), still claims the V4 tool-input triple needs 'one comment plus one guard owed' when both exist at `stream.ts:314-328`, understates the error-classification row, and has no row for two things that cost a call: `parseProviderOptions` throws `InvalidArgumentError` when a hand-built provider bag fails the provider's zod schema, and the compatible chat converter degrades a `json_schema` response format to `json_object` unless `supportsStructuredOutputs === true` and warns-and-drops `topK`.

## Why

A law doc that describes finished work as pending makes the next author re-open it, and a doc that omits a call-time throw and a silent schema degradation leaves the two most expensive surprises undocumented. Those two settings are not decoration: they are why the current behaviour is right.

## Done when

The adopt section reads as adopted with the landing paths; the stream-parts claim is gone rather than amended; the error row states that no installed provider ships an error class and why the kind table therefore exists; and the doc carries rows for the provider-options throw and for the two compatible-wire settings that keep structured output and `topK` honest.

## Evidence

Filled at landing: what ran and where its output is.
