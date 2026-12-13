---
kind: work
status: open
updated: 2026-12-13
priority: P3
challenge: B
scores: 1,1,1,2,1
area: client
plan: connection-setup-polish
---

# The typed model placeholder uses the provider's own id spelling

## What

NanoGPT and LiteRouter show e.g. gpt-5 (WIRE_MODEL_EXAMPLES in packages/client/src/features/credentials/lib/add-connection-form-model.ts), but both spell ids with a vendor prefix.

## Why

The placeholder should show an id the user can type. The provider's spelling differs per provider. Live probes in `docs/law/literouter-api-surface.md` show that LiteRouter ids carry no vendor prefix; the vendor is in `owned_by`, so a bare id with a variant such as `glm-5.2:metered` is right there. OpenRouter and NanoGPT ids carry an `author/slug` prefix.

## Done when

Each built-in row's placeholder shows an id that provider accepts.

## Evidence

Filled at landing: what ran and where its output is.
