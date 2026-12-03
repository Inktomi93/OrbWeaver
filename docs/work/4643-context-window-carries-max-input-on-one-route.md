---
kind: bug
status: doing
updated: 2026-12-03
priority: P1
challenge: S
scores: 2,2,3,3,2
area: inference
lane: fact-bugs
plan: model-facts
---

# context.window carries max input on one route and total context on another, and the fit subtracts the reserve twice

## What

`curated/openai.ts:439` states 922,000 as the GPT-6 window, which the model page calls the maximum INPUT; OpenRouter states 1,050,000 as the total context. `history-budget.ts:61`'s `windowInputRoom` subtracts the output reserve from that number again, so a direct GPT-6 fit allows 785,808 input where 913,808 is the real maximum. Two quantities share one leaf.

## Why

The leaf is used to decide how much history a request may carry. On the direct route it loses a reserve that was already excluded, cutting usable context by 128k; on the router route it reads a total as if it were input. Both directions are wrong, and the error is invisible because the number looks authoritative.

## Done when

The capability shape distinguishes the total context window from the maximum input (the input leaf, with the stated derivation), every fit reads the input quantity, the curated and advertised rows state which quantity they carry, and a case pins the direct GPT-6 fit at the vendor's maximum input and the router route at its stated total.

## Evidence

Filled at landing: what ran and where its output is.
