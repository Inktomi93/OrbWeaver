---
kind: work
status: doing
updated: 2026-12-01
priority: P2
challenge: A
scores: 2,2,2,2,3
area: inference
lane: window-and-echo
plan: inference-flow
---

# The step's capture stops at what we sent, not what the provider rewrote

## What

OpenRouter can echo the body it actually forwarded: `debug.echo_upstream_body` returns it as the FIRST SSE frame. This repo already speaks that field — `packages/inference/src/backends/openai-compat/chat.ts:267-338` validates it off a connection's `extras`, and `backends/v4/fetch.ts:23-31,356` knows the payload rides the first frame — but it treats the echo as a credential-leak vector and sanitizes it, so a run can send the request and never read the answer. That is why two builds of the same request on Sonnet 5 and 5.5 differ (19 steps / 45k growing vs 8 steps / 29k collapsing) with no way to see whether the provider rewrote the prompt per model. When a connection's extras ask for the echo, record it beside the request in the same wire-capture entry, redacted by the same rules, and let 4443's per-step read show both halves: what we sent and what the provider forwarded.

## Why

A provider that rewrites the prompt is invisible from our side; without the echo, 'same request, different behaviour' can only be guessed at, and a model comparison is really a comparison of two unknowns.

## Done when

With `extras.debug.echo_upstream_body` set on a connection, one build's step record carries both the body we sent and the body the provider forwarded, both redacted identically; a provider that transforms nothing shows two identical bodies; the echo never reaches a client that did not ask for it, and a test proves the echo is dropped when the extras do not ask.

## Evidence

Filled at landing: what ran and where its output is.
