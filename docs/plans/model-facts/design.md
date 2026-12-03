---
kind: plan
status: active
updated: 2026-12-03
rank: 21
---

# Model-keyed capability facts

## Goal

A fact about a model — its context window, output cap, price, modalities — is stated once and read by every route that serves it, with the source shown. A route states only what genuinely differs about that route.

Today the same model is re-derived per route: OpenRouter's catalog states `gpt-6.2-sol`'s window, and a direct OpenAI connection still falls to an estimated 8192 because the fold only reads facts discovered on the connection's own route. The estimate is honest, but it is a guess where a stated fact already exists.

## Shape

**What already exists (do not rebuild it).** The evidence ladder (`contracts/src/inference/evidence.ts`): declared, measured, advertised, curated, family-floor, kind-floor, every statement partial. A compatibility layer (`contracts/src/inference/features.ts`, `EndpointFeatures`): provider defaults, connection overrides, folded at the transport, deliberately route-keyed. Route-keyed capability rows (`capabilityOverrideSchema.match {provider, wire, api, model}`), which exist because some cells are functions of id and wire. Per-route advertised tiers with written trust rules (`capability/sources/advertised/*`). A catalog mirror with model identity already in it: `canonical_slug`, `alias_target`, `aliasOf`, `baseIdsBySlug` (`catalog/openrouter.ts`). Discovery paths for OpenRouter, openai-compatible endpoints, llama.cpp, LM Studio and Google.

**The change, in three parts.** (1) A **model key**: one normalised identity per model, folding the vendor's spellings (dotted and dashed versions, dated snapshots, an alias to its target), built on the catalog's existing `canonical_slug`/`alias_target` and living in one new module beside the catalog. (2) **Model facts derived on read**: `modelFacts(key)` folds the facts the warmed catalogs and the curated rows state for that key, each with its tier, its source route and its cite; no new table and no second store, because the catalog snapshots are already persisted. (3) **A fold order that prefers the connection's own route at equal tier**: declared → measured → advertised on this route → advertised from another route → curated → family floor → kind floor. A statement from another route never overrides this route's own statement, and never overrides a curated vendor cite; it only stands in where this route and the curated rows are silent.

**Invariants.** Compatibility stays route-keyed: a request field is the route's, never the model's. A curated row is a pattern over a generation, not a row per model; a point release inherits unless the vendor states a difference. Vendor data is discovered, never invented; an entry a decoder cannot understand is skipped and reported, not fatal to the model. Every fact a surface shows names where it came from (vendor cite, dated probe, this route's list, another route's catalog, or assumed). The estimate stays labelled and overridable; the floor is not raised to mask a missing fact.

**Surfaces.** The capability fact rows read model facts through the same fold, so the window row can say "stated by OpenRouter's catalog" or "assumed" as it already does for declared and discovered facts. The input limit (4639) lands on the same record so a surface can show what a request may carry, not only the window.

## Rejected

Adopting models.dev as a runtime catalog: a third-party dependency at read time, one trust tier with no vendor cite, and its own fallback default that leaks (the 200k default is the documented failure). It can be one more discovery source later; it is not the layer.

A curated row per model: the owner's rule is discovery where possible and patterns over generations; a row per point release is the treadmill this plan exists to end.

Model-keyed compatibility: request-shape quirks are the route's, and folding them onto the model would let one route's quirk rewrite another's request.

A new database table for model facts: the catalog snapshots already hold the discovered rows, and a second store would have to be kept in step with them.

## Coupled sites

`packages/inference/src/catalog/` — the identity module and the fold over warmed catalogs (`endpoint.ts`, `openrouter.ts`).
`packages/inference/src/resolve/resolve-task.ts` — `advertisedFor` and the window read; the source route joins the evidence it passes down.
`packages/inference/src/capability/synthesize.ts` — the fold order and the provenance it keeps.
`packages/contracts/src/inference/evidence.ts` and `capability/*` — the source-route dimension on a statement, without a new tier.
`packages/client/src/features/credentials/lib/connection-capability-fact-model.ts` — the row's source text for a cross-route fact.
`packages/inference/src/capability/sources/curated/*` — patterns widened rather than rows added; the OpenAI window row is the first.

## Test plan

A model stated by OpenRouter's catalog and not by a direct route resolves the stated window on the direct route, with the source naming the catalog; the old fold falls to the estimate, so the case is red first.
The same model on the OpenRouter route still prefers its own advertised row, and a measured row still outranks both.
A curated row with a vendor cite outranks a cross-route catalog statement for the same leaf.
Compatibility does not follow the model: a quirk stated on one route is absent on another.
The identity normaliser folds dotted and dashed spellings, a dated snapshot, and an alias to its target, and refuses to merge two models the catalog keeps distinct.
A vendor catalog row the decoder cannot read is skipped with a reported reason and leaves the rest of the catalog usable.
