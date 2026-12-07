---
kind: work
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,2,1,2,1
area: inference
plan: model-facts
---

# Endpoint detection and catalog reads have stated-value cases

## What

Cover the unreached detection and catalog paths in `catalog/endpoint.ts` and the catalog modules: Ollama loaded context, late facts, embedding kind, thinking descriptor and parameters; llama.cpp template prefill, embed limit, measured width and router rows; KoboldCpp and LM Studio kinds and first-resolve probes; hosted price, modality and effort fallbacks; Google and Anthropic list refusals and bare rows; the builtin and agent-sdk listings and draft refusals; mirror stored-snapshot, race guards, amend and coalesced warm; joined-warm pre-abort; OpenRouter unread price overrides; the skip-report suffix; endpoint refresh and mirror invalidation; and the catalog-warm branches.

## Why

The audit found most local-server detection never runs in the suites, so a wrong kind, window or prefill verdict reaches the user and the wire untested. It also found two possible defects to confirm: the Anthropic list drops an over-window output cap with no warning, and the mirror parses a stored snapshot outside its guard. See `reports/test-audit/2026-12-07/` reports seven and ten.

## Done when

Each listed path has a case through a real resolve or listing with scripted server answers; the two suspected defects are confirmed and fixed red-first, or refuted with evidence; `detect-proxy.int.test.ts` prefill cases state literal verdicts.

## Evidence

Filled at landing: what ran and where its output is.
