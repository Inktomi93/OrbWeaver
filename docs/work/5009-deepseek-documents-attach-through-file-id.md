---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: B
scores: 2,2,1,1,1
area: inference
lane: wt/agent-abb311166560e9158
plan: model-facts
---

# DeepSeek documents attach through file_id

## What

Build DeepSeek document input through its file API in full:

- A durable file-id store keyed by credential and content hash, so history resends reuse an upload. This is a new table and a migration.
- A spend leg for the per-page upload charge.
- An upload step with its own deadline in the chat path; parsing answers only when done.
- The per-api part spellings: flat `file_id` on chat, `input_file` on Responses, a `document` file source on Messages.
- The curated row stating document input.

## Why

DeepSeek parses documents only through its upload API, and the matrix probes showed attachments cannot reach it today. Each upload is billed per page, so a build without the stored ids and the spend leg would charge again on every turn or restart.

## Done when

On a scripted DeepSeek edge, a document uploads once, is reused on the next turn and after a root restart, and its upload charge appears in the spend ledger, pinned through `runChatTurn`.

## Evidence

The vendor facts are in the "5009 findings" section of `reports/lanes/2026-12-07-cb-attach.md`, read from DeepSeek's document parsing guide. They cover the upload endpoint and purposes, the parse wait and its limits, the per-api part spellings, and billing per page at upload. Record them in `docs/law/deepseek-api-surface.md` as part of the build.
