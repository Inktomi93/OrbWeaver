---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Backends lane test gaps and the OpenRouter upstream pin weighed against sticky routing

## What

From the backends review (deja:46c4a72e-b143-4127-90fd-269d7193fc55): the joined-warm case, the rerank and image-embed route-data cases, and the user `provider` block replacing the pin survive planted breaks; some refusal cases assert no reason, some local HTTP cases assert no status, and some assert copy strings; the upstream-pin reason in `docs/law/Tier-3b-Providers.md` section 10 item 5 does not weigh OpenRouter's sticky routing together with the `session_id` the router already sends.

## Why

A case that survives its planted break proves nothing, and the pin may cost the cache affinity it was kept to protect.

## Done when

Each named case fails under its planted break; refusal cases assert the reason kind; no case asserts copy; the pin is measured against sticky routing with `session_id` on a live probe and section 10 item 5 records the result.

## Evidence

Filled at landing: what ran and where its output is.
