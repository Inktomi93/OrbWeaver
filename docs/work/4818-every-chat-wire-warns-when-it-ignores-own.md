---
kind: bug
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# Every chat wire warns when it ignores own-server features

## What

Only the openai-compatible chat-completions turn raises `own_server_features_ignored` when a row's own-server opt-ins cannot ride (D359). The Responses, Anthropic Messages, Google and agent-sdk turns drop the same opt-ins with no warning. The missing-tests lane narrowed the D359 sentence to match the code; the fix is the code. Source: `reports/lanes/2026-12-05-missing-tests-batch.md`.

## Why

The witness rule: a stated opt-in a wire cannot carry is refused or warned by name, never dropped in silence.

## Done when

Each of those wires raises `own_server_features_ignored` with the dropped features named, with a case per wire; the D359 sentence states every wire again.

## Evidence

Filled at landing: what ran and where its output is.
