---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: A
scores: 2,2,1,2,2
area: inference
plan: inference-flow
---

# The provider echo is one vendor's field name, not a declared capability

## What

4468 records the body a provider forwarded, but the gate is spelled for OpenRouter only: `asksEcho` tests `body.debug.echo_upstream_body` (`packages/inference/src/backends/v4/fetch.ts:385-401`) and the extras allowlist admits `debug` only on the `openrouter` dialect (`backends/openai-compat/body.ts:80`, `OPENROUTER_EXTRAS_KEYS`). The gate itself is the right shape — it keys on what the OUTGOING body carries, not on a provider id — but a second vendor that echoes its forwarded request would need code rather than data. Give the echo a registered spelling table the way samplers have one (`SAMPLER_ENVELOPE_SPELLINGS` in `@orb/contracts/inference`: a tuple plus a mapped Record, so a new member fails tsc): each row names the body path that asks for the echo and the frame or field that answers it, and `asksEcho` reads a row instead of a literal. OpenRouter's `debug.echo_upstream_body` becomes the first row, unchanged on the wire.

## Why

We just built the one instrument that can tell a rewritten prompt from a model's own choice; leaving it bound to one vendor's field means the next provider is blind again and the fix is a code edit nobody remembers to make.

## Done when

A tuple in `@orb/contracts/inference` names each echo spelling and a mapped `Record` carries its frame/field, so adding a vendor is one row and a missing one fails `tsc`; `asksEcho` resolves through the table, OpenRouter's request and capture are byte-identical to today, and a test drives a second, fictitious spelling through the table to prove no code change is needed.

## Evidence

Filled at landing: what ran and where its output is.
