---
kind: work
status: open
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,2,1,1,2
area: plugins
blocked: on 5501
plan: package-and-domain-layering
---

# The plugin SDK declarations are generated from the plugin contracts

## What

Owner: "generating them would probably solve the usage and making sure liveness is solid" (deja:97933d8c-900f-4f62-977c-25fff656bf66). The declaration files `packages/plugin-sdk/main.d.ts`, `ui.d.ts`, `frame.d.ts` and `shared.d.ts` are written by hand and mirror `packages/contracts/src/plugin/` by type name; nothing checks they agree. Generate them from the plugin contracts and the guest-call tables `HOST_FUNCTION_CAPABILITY` and `UI_PROXYABLE_HOST_FUNCTIONS` (`packages/contracts/src/plugin/host-v1.ts`), as a row in `tooling/src/generated-files/table.ts` beside `plugin author support`, keeping the author-facing doc comments in the source the generator reads. Then the published surface is a generator output whose inputs are known: 5501's shared fact reads the generator's inputs, unwired's name-and-slot matching in `tooling/src/unwired/engine/plugin-surface.ts` gives way to reading which contract declarations the generator emits, and a contract member the SDK publishes is live because the generator reads it.

## Why

A hand mirror drifts from the contracts with no check, and every tool must guess which contract members the SDK publishes by matching names. A generated SDK makes publication an exact fact and keeps author types equal to the wire.

## Done when

The SDK declaration files carry the generated marker and are rebuilt by one generated-files row; its freshness check fails a hand edit; a planted contract member added to the plugin contracts appears in the SDK after regeneration and is reported live by unwired and knip; the showcase bundles and the author support check build against the generated files.

## Evidence

Filled at landing: what ran and where its output is.
