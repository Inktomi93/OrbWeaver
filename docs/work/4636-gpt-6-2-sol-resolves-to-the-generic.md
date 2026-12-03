---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: A
scores: 2,2,2,2,1
area: inference
lane: gpt-62-facts
plan: buddy
---

# gpt-6.2-sol resolves to the generic family row, so a direct connection refuses its estimated window

## What

The capability resolver has explicit rows through `gpt-6.1-sol`, and its family window row stops at `gpt-6-(astra|luna|sol)`, so `gpt-6.2-sol` falls to the generic GPT-5/6 family: an estimated 8192 window (4096 out) and empty sampling. The provider matrix's OpenRouter cell hatches because OpenRouter's catalog states the real window (the owning request carries 1.05M in); a direct OpenAI connection would be refused by the buddy role's estimated-window rule (`bindings.ts:200`).

## Why

A model OpenAI ships today cannot back a familiar on a direct connection, and the failure reads as a refusal rather than a missing row. The matrix only passed because the router's catalog supplied the facts the app did not have.

## Done when

The window is discovered where the provider states one, and the family pattern covers the point release: widen the OpenAI window row's pattern (with the vendor's cite) rather than adding a per-model row, or take the vendor's stated window from a discovery source. A dedicated row is added only if `6.2` behaves differently from its generation (tools, reasoning, sampling). A case proves `gpt-6.2-sol` resolves to a stated window, not the estimated floor.

## Evidence

Filled at landing: what ran and where its output is.
