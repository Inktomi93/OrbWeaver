---
kind: bug
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# OpenRouter's forwarded body matches what the facts predict for Claude and GPT

## What

From the cross-route suite's upstream echo diff (4961): OpenRouter chat turns a Claude thinking-off turn into adaptive thinking at low effort and drops tool `cache_control`; it drops GPT `prompt_cache_options`. Direct facts set midConversationSystem false for Haiku 5.5 and Opus 4.8, but the vendor accepted the row and the matrix lists both as taking it.

## Why

The user gets thinking they turned off, loses caching, and the system-row fold runs where the vendor needs none.

## Done when

Each forwarding change is predicted by the facts or avoided by a spelling OpenRouter keeps, and the two Claude rows match the vendor, each with a case.

## Evidence

Filled at landing: what ran and where its output is.
