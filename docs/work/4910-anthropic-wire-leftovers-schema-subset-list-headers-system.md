---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# Anthropic wire leftovers: schema subset, list headers, system rows and doc links

## What

(a) Make the `anthropic-format` schema subset refuse `not` and `anyOf` beside `type` (`packages/contracts/src/inference/wire-subset.ts:263-273`). (b) Send the row's headers (`connection.transport?.headers`) on the model list and the key check, as chat already does (`packages/inference/src/backends/anthropic-messages/model.ts:75-78` against `index.ts:42-44,57-68` and `packages/inference/src/roles/catalog-warms.ts:207,220-221`). (c) Add `claude-haiku-5-5` and `claude-fable-5-2` to `SYSTEM_ROW_MODELS` (`packages/inference/src/capability/sources/curated/anthropic.ts:12`), and add them to `TAIL_SYSTEM_MODELS` (`:16`) only after a tail-obedience run with a token budget larger than the thinking spend. (d) Point `docsUrl` on `anthropic`, `claude-sub` and `claude-api` and the `toolInputExamples` cite at pages that exist (`packages/contracts/src/inference/builtin-providers.ts:107,111,123,136`).

## Why

(a) Live on Haiku 5.5, `not` answers 400 `Schema keyword 'not' is not supported` and `anyOf` beside `type` answers 400, so the user meets the vendor error instead of a plan-time reason. (b) An org-scoped key must send `anthropic-workspace-id` on every request (<https://platform.claude.com/docs/en/manage-claude/api-keys#select-a-workspace>); docs-only, because the probe key is workspace-scoped and cannot show the 400. (c) Live, a tail row and a mid-array row after a `user` row answer 200 on both models, so they fold to user text today. (d) The old hosts and the `implement-tool-use` path are gone from the docs navigation (`docs/law/anthropic-api-surface.md`, `docs/law/anthropic-api-surface-replies.md`).

## Done when

Each lettered point is fixed or closed with a cited reason: (a) a schema with either keyword is refused before the request, (b) a case lists models with the workspace header set, (c) the row change cites the probe capture and the obedience run, (d) each link resolves.

## Evidence

Filled at landing: what ran and where its output is.
