---
kind: bug
status: open
updated: 2026-12-06
priority: P1
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Meta Muse and Mistral Large 4 on the routers send only the tool choice and off switch they accept

## What

Add measured router rows that state Meta Muse takes tool_choice `auto` only on OpenRouter and NanoGPT, over OpenRouter's upstream list, which claims required, named and none. Mistral Large 4 refuses effort `none`, so its off turn must not send it, and its low and medium levels are offered. Grok's parallel calls and tool cap, and the Mistral and GLM tool caps from the open-families matrix, ride the same rows.

## Why

Both are 400s we send today (`docs/law/model-matrix-open-families.md`, probe rows). OpenRouter's list states choices and an off level these models refuse.

## Done when

Resolve cases on each router show Muse sending only auto, and a Mistral Large 4 off turn sending no `none`, with low and medium offered.

## Evidence

Filled at landing: what ran and where its output is.
