---
kind: work
status: doing
updated: 2026-12-04
priority: P2
challenge: S
scores: 2,3,2,3,2
area: inference
lane: routes-migration
plan: model-facts
---

# A provider row is a server-and-wire record, so one multi-protocol server needs two of everything

## What

One vLLM server answering chat-completions, `/v1/responses` and an Anthropic-shaped `/v1/messages` cannot be one provider row: a row carries one wire and its apis (`provider-schema.ts`, `wires.ts`), so it takes an `openai-compat` row with both OpenAI protocols plus an `anthropic-messages` row. That means two connections and, because credentials are provider-scoped with the provider in the AAD, the same key entered twice (`db/src/schema/credentials.ts`). The OpenAPI dispatch inside `openai-compat` already switches chat-completions vs responses itself (`openai-compat/index.ts`), so the backend does not need two rows.

## Why

The user should add a server and a key once. Splitting it by wire turns one local engine into a bookkeeping exercise, and it is the same onesie-twosie problem the model layer is trying to end, moved up a level.

## Done when

A provider row states several route entries (`wire`, `dialect`, `apis`, features per entry), a non-chat task resolves its wire from the row's entries so `Resolved.wire` follows the selected entry, the backends are unchanged, and one credential serves every route entry of that server. Chat's per-request api choice is 4641's and is not built here. A case covers a vLLM-shaped server offering chat-completions, responses and an Anthropic format through one added server and one key.

## Evidence

Filled at landing: what ran and where its output is.
