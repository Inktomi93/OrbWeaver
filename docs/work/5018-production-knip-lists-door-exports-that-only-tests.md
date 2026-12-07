---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: C
scores: 1,1,1,1,1
area: tooling
lane: wt/agent-a6fb906dd8c056998
plan: model-facts
---

# Production knip lists door exports that only tests read

## What

Resolve each export `pnpm knip:prod` reports unused: `CONNECTION_ROLE_LABELS`, `STORED_AUDIO_MIMES`, `REPLAY_DROP_FIELD`, `presetAxesOf`, `seedBootAccounts` and `ProviderItemMetadata`. Find the intended production reader first; otherwise drop the door forward and point its tests at the owning file through a `TEST_CONSTANT_HOMES` row. The unwired review deleted `acceptsVideoInput` and `ThinkingRead` under 5004.

## Why

The production knip check exits red on main, so it fails pre-push; the names predate the inference train and several are door forwards whose only importers are tests.

## Done when

`pnpm knip:prod` exits 0, and each name's resolution is recorded with its evidence.

## Evidence

Filled at landing: what ran and where its output is.
