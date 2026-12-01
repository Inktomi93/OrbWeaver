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

4468 records the body a provider forwarded, but the gate is spelled for OpenRouter alone: `asksEcho` tests `body.debug.echo_upstream_body` (`packages/inference/src/backends/v4/fetch.ts:385-401`) and the extras allowlist admits `debug` only on the `openrouter` dialect (`backends/openai-compat/body.ts:80`). That makes a vendor difference live in a backend instead of in the layer that owns vendor differences. Mould it where the other provider differences already live, so the top level does not learn a vendor name: a registered row keyed off the provider's declared capability — the same shape as `MODEL_INFO_APIS` (which reader answers a row) and `SAMPLER_ENVELOPE_SPELLINGS` (which spelling a sampler travels as) — naming the body path that asks for an echo and the frame/field that answers it. `CaptureEntry.upstreamBody`, the step record and the client stay as they are; adding a vendor is one row, and a missing row fails `tsc` through the mapped Record.

## Why

Inference's top-level tool and structured contract is the thing that stays put while each provider's quirks are moulded into it; an echo recogniser written inside one backend is the same quirk leaking upward, and the next provider would need code instead of data.

## Done when

The echo is a capability-keyed registry row beside `MODEL_INFO_APIS`, not a literal in a backend: OpenRouter's request and captured upstream body are byte-identical to today, a second (fictitious) row drives through the same path with no code change, and the capture entry, step record and client read no vendor name. A test proves both rows and the mapped Record's compile failure on a new member.

## Evidence

Filled at landing: what ran and where its output is.
