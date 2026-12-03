---
kind: plan
status: active
updated: 2026-12-03
rank: 21
---

# Model-keyed capability facts

## Goal

A fact about a model — its context window, its maximum input, its output cap, its modalities — is stated once and read by every route that serves it, with the source shown. A route states only what genuinely differs about that route.

Today the same model is re-derived per route. The motivating case (`gpt-6.2-sol` on a direct OpenAI connection falling to an estimated 8192) was a curated-pattern gap and is fixed; the structural question remains, and three reviewers agreed the answer is not "a second catalog" but a narrower model-keyed read underneath the existing ladder.

## Shape

**What already exists (do not rebuild it).** The evidence ladder (`contracts/src/inference/evidence.ts`): declared, measured, advertised, curated, family-floor, kind-floor, every statement partial, applied lowest-first (`capability/synthesize.ts`). A compatibility layer (`features.ts`, `EndpointFeatures`) folded from provider, behaved row and the connection's declared block. Route-keyed capability cells (`capabilityOverrideSchema.match`: provider, wire, api, nativeChat, samplerEnvelope, and model-or-ids), which exist because some cells are genuinely functions of id and route. Per-route advertised tiers with written trust rules. A catalog mirror with identity already in it (`canonical_slug`, `alias_target`, `aliasOf`). Discovery for OpenRouter, openai-compatible endpoints, llama.cpp, LM Studio and Google. And a model-level identity already on the wire: `factsModel` (`resolve/resolve-task.ts`), used by the curated lookup and the prompt-cache decision.

**The change, in five parts.**

1. **Build on `factsModel`, do not add a fourth spelling.** The identity work is additive: persist the catalog's `canonical_slug` (today it is not in the stored row), let `aliasOf`/`baseIdsBySlug` feed the existing field, and make the curated pattern lookup and the cache decision read the same identity. The other normalisers (`sameModelId`, `normalizeModelId`) stay for their own boundaries or call this one; none may drift. **Two keys, not one:** the model key names what the model IS; the route key is `(provider, wire, api, nativeChat)` and names what this endpoint DOES. A router that speaks more than one protocol is several routes for the same model, and they may disagree: OpenRouter's chat endpoint refuses a Sonnet 5.5 thinking-off request that its Messages endpoint accepts as `thinking: between_tools`, and its catalog strips sampler knobs direct Anthropic keeps. Model-intrinsic facts (trained window, maximum input, output cap, modalities) may cross routes; route-scoped facts (samplers, tools per protocol, reasoning spelling, system-row placement, prefill) may not.
2. **Model facts, whitelisted and per kind.** A fact read across routes may fill only what the kind owns. Generation: the total context window, the maximum input (4639/4643), the output cap *when the source states one*, and input modalities. The window it copies is `contextTrained` — the trained total — never the synthesized window, which may be a served or declared value; a served window belongs to the route. Embedding: dims, `mrl`, the input window and its input modalities, `instructionAware`, `promptScaffold` — never `dtype`, which sits inside the space tag and moves a live corpus if it crosses. Rerank: the input window, its modalities, `instructionAware` — never `onnx`, which is deployment data. Typing the stage as a per-kind `Pick` of each capability that **omits those two keys explicitly** is what closes the whitelist at `tsc`: both are capability cells today, so the omission is the check, not a comment. Sampling, tools, reasoning, turns and price cannot be written into it at all. Sampling and tool support are what the route advertises (`advertised/openrouter.ts` carries them from the router's own list and replaces the set whole); price is the route's serving rate, resolved from the connection's own entry (`resolve-task.ts`) and consumed by the estimate — a router's rate on a direct turn is a different vendor's bill.
3. **The fold gains one stage, ordered below `curated`:** declared → measured → advertised on this route → curated → **model fact from another route** → family floor → kind floor. The next sentence of the old draft forbade exactly what the old arrow allowed; this order is the one that keeps it: a cross-route statement never outranks this route's own advertised row or a curated vendor cite. Within the new stage, the route whose fact it is comes first; at equal tier, a stated cite beats a bare list. `family-floor` keeps its OR semantics.
4. **Reachability, stated plainly.** The OpenRouter mirror is process memory until a warm; the warmers are an OpenRouter-dialect resolve, the daily refresh and the manual verb. A direct-only install therefore reads null after a restart. The model-facts read must either read the persisted snapshot (`catalog:openrouter` in the settings KV) on demand or have the direct route hydrate it; "derived on read" is not true until one of those exists, and the case must prove the read after a restart, not only after a warm.
5. **The row is a server, not a wire.** A provider row grows `routes: [{wire, dialect?, apis, serves?, features?}]`; `baseUrl`, auth and catalog stay row-level, the connection stays one server, one model, one key and one pin, and `connection.api` selects a route per request (4641). `features` moves under the route, because `reasoningKeys`, `thinkingOff` and `samplerKeys` are chat-completions quirks and would be wrong on an Anthropic-shaped route to the same server. One row and one credential then serve vLLM's three protocols, or OpenRouter's formats, without a second connection. The vLLM row already models its non-chat endpoints as features while `apis` says one protocol — the responses half is data (4652), the `/v1/messages` half is a second route on the same row.

**Attribution.** A fact carries its tier, its source route and its cite. The capability fact rows today state one source for the whole capability; the per-attempt source lives only in the explain contract. Showing "stated by OpenRouter's catalog" on a direct route needs that channel extended to the row — a coupled site, not a string change.

**Invariants.** Compatibility stays route-keyed: a request field is the route's, never the model's. Detection states facts, never routes or the task ceiling — the route list is read from the registered row (4650) even when `behave-as.ts` supplies the detected row's facts, and a probe that finds a route absent is editor knowledge, not a silent resolve refusal. A curated row is a pattern over a generation, never a row per model; a point release inherits unless the vendor states a difference. Vendor data is discovered or cited, never invented; an unreadable entry is skipped and reported, never fatal to the catalogue. Every shown fact names where it came from. The estimate stays labelled and overridable, and the floor is not raised to hide a gap.

## Prerequisites

- **4643** — the window leaf currently carries maximum input on the curated rows and total context on the router, and the fit subtracts the output reserve twice. The model-facts read cannot be correct until one leaf means one quantity.
- **4644** — the OpenRouter and Google list decoders are list-fatal; the plan's "skipped and reported" promise needs per-row decoding there first.
- **4650** — detection currently supplies the route list; it must state facts only before a cross-route read can trust what the row says.
- **4651** — the row must be able to carry several routes before a model can be served on more than one protocol per server.
- The identity work needs `canonical_slug` persisted, or the key is built from `aliasOf` alone.
- **The full read confirms the shape.** A complete read of the inference surface is checking these settlements against every file; anything it refutes is rewritten here before items are minted.

## Rejected

Adopting models.dev as a runtime catalog: a third-party dependency at read time, one trust tier with no vendor cite, and its own documented 200k default leak. Per-model curated rows: the owner's rule is discovery where possible and patterns over generations. Model-keyed compatibility: a route's request shape is the route's. A second database table for model facts: the catalog snapshots already persist the discovered rows. A router's price or knob set as a model fact: it bills and spells differently on a direct turn.

## Coupled sites

`packages/inference/src/catalog/` (identity, snapshot read); `resolve/resolve-task.ts` (`factsModel`, `advertisedFor`, the window read, the hydration path); `capability/synthesize.ts` (the new stage and its order); `capability/sources/rows.ts` (a model-only fold must not wildcard-match route-scoped rows); `contracts/src/inference/evidence.ts`, `capability/explain.ts`, `capability/override.ts`; `resolve/reads.ts` (`outputCeilingOf`) and `history-budget.ts` (the input fit); `backend features` price reads; `client/.../connection-capability-fact-model.ts` (the row's source text); `catalog/openrouter.ts`, `catalog/google.ts` (per-row decoding).

## Test plan

- A leaf only a catalogue states (a model the curated patterns cannot know) resolves on a route that does not list it, after a restart with a cold mirror, with the source naming the catalogue; red on today's fold.
- The same leaf on the catalogue's own route still uses that route's advertised value, and a measured statement still outranks both.
- A curated row with a vendor cite outranks a cross-route statement for the same leaf.
- The whitelist holds: a cross-route read never changes sampling, tools, structured, moderation or price.
- Compatibility does not follow the model: a feature stated on one route is absent on another.
- Identity folds dotted and dashed spellings, a dated snapshot and an alias to its target, and refuses to merge `:free`, `-preview` and a GA id the catalogue keeps apart.
- A malformed catalogue row is skipped with a reason and the rest of the catalogue survives.
- An unstated output cap stays unstated; no advertised tier invents one.
