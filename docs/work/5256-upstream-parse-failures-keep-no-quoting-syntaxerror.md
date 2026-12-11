---
kind: bug
status: open
updated: 2026-12-11
priority: P3
challenge: B
scores: 1,1,2,1,1
area: inference
plan: model-facts
---

# Upstream parse failures keep no quoting SyntaxError

## What

Found beside the reachability scrub fix (deja:bf25abe9-2547-406e-bdac-86038ecedfb0; `reports/security/2026-12-11-reachability-scrub.md`). `packages/inference/src/backends/openai-compat/response-map.ts:187` and `ollama-native.ts:399` keep V8's `SyntaxError` of upstream bytes as a cause, and `sse.ts:43` puts a cut payload into an Error message. Throw the typed not-JSON error with no quoting cause, as `fetch-json.ts` now does through `parseJsonText`.

## Why

A V8 parse error quotes the first bytes of the body, which can hold a key prefix the scrub cannot match, and pino folds cause messages into the logs.

## Done when

- [ ] No upstream parse failure carries a cause or message that quotes body bytes, each shown red first with a body starting with a key.
- [ ] `ollama-native.ts:86` is judged and its outcome recorded.

## Evidence

Filled at landing: what ran and where its output is.
