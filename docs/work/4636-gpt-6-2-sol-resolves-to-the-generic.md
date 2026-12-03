---
kind: bug
status: open
updated: 2026-12-03
priority: P2
challenge: A
scores: 2,2,2,2,1
area: inference
plan: buddy
---

# gpt-6.2-sol resolves to the generic family row, so a direct connection refuses its estimated window

## What

The capability resolver has explicit rows through `gpt-6.1-sol`, and its family window row stops at `gpt-6-(astra|luna|sol)`, so `gpt-6.2-sol` falls to the generic GPT-5/6 family: an estimated 8192 window (4096 out) and empty sampling. The provider matrix's OpenRouter cell hatches because OpenRouter's catalog states the real window (the owning request carries 1.05M in); a direct OpenAI connection would be refused by the buddy role's estimated-window rule (`bindings.ts:200`).

## Why

A model OpenAI ships today cannot back a familiar on a direct connection, and the failure reads as a refusal rather than a missing row. The matrix only passed because the router's catalog supplied the facts the app did not have.

## Done when

`gpt-6.2-sol` (and its siblings) resolve to a row carrying the vendor's real context and output window with a dated cite, or the family row is widened and states the window per generation; a direct connection binds the model without an estimated-window refusal, proven by a case.

## Evidence

Filled at landing: what ran and where its output is.
