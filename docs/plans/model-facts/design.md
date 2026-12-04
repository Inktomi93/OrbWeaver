---
kind: plan
status: active
updated: 2026-12-04
rank: 21
---

# Model-keyed capability facts, routes, and the axes above them

## Goal

A fact about a model is stated once and read by every route that serves it, with its source shown. A route states only what genuinely differs about that route. A provider is data, a protocol is a table entry, and an axis is a pure planner that returns the one request a route can carry or every reason it cannot — so the next provider, model, route or axis is a data change, never a new branch.

## Vocabulary

These words are used precisely in this plan; keep their meaning.

- **Server** — a provider row: base URL, auth, catalog, one credential, and the **routes** it offers.
- **Route** — `(provider, wire, api, nativeChat, samplerEnvelope)`: what one endpoint does. A server that speaks several protocols is several routes for one model.
- **Model key** — what the model *is*, independent of any route: canonical id with dotted, dashed and dated spellings folded and aliases resolved.
- **Serving** — a router's choice of upstream provider for one request. **Not a key.** Labelled on the aggregate; a pin narrows the request, never a stored record.
- **Fact** — one capability leaf for one model and route: `{value, tier, sourceRoute, cite, derived}`.
- **Tier** — the evidence ladder: `declared > measured > advertised > curated > model > family-floor > kind-floor`.
- **Planner** — a pure function per axis: the one request a route can carry, or every named reason it cannot.
- **Selector** — the per-request choice of route, made by asking the planners.

## What we have, verified

The evidence ladder and partial statements (`contracts/src/inference/evidence.ts`, `capability/synthesize.ts`). `EndpointFeatures`, folded from provider, behaved row and the connection's declared block. Route-keyed capability cells (`match`: provider, wire, api, nativeChat, samplerEnvelope, model-or-ids). Per-route advertised tiers with written trust rules. A catalog mirror with identity in it (`canonical_slug`, `alias_target`, `aliasOf`). Discovery for OpenRouter, openai-compatible endpoints, llama.cpp, LM Studio and Google. `factsModel` on the wire. And a plan/send split already used by four axes (`structured/`, `explicitCachePlan`, `applied-effort`, `image-normalize`).

The package, and the home each axis must respect:

| directory | owns | what an axis respects |
| - | - | - |
| `registry/` | wire-to-backend dispatch, the provider span, abort flattening | the one dispatch point, keyed on the selected route's wire; no `(api, source)` matrix |
| `backends/<wire>/` | one implementation per wire; no per-provider code | a provider is data, a wire is code |
| `backends/v4/` | `wrapFetch` under every hosted SDK: no redirect follow, capped and scrubbed errors, scrubbed capture | every hosted route goes through it; a second route may not bypass it |
| `backends/wire/` | shared builders: effort, cache markers, history, openai body, provider metadata, image normalise | the route's spelling lives here, beside its feature block |
| `backends/http/` | classify, retry, rate-limit, response cache | a route changes behaviour through features, never by forking retry |
| `funnel/` | the upper API of knobs: resolve-chat, resolve-embed, resolve-side-gen, effective-knobs, resolve-cache | a new axis gains a stage here |
| `roles/` | the task-level clients: chat, side-gen, structured turn, executor | the one upper API a task calls |
| `structured/` | the structured-output planner and reply normaliser | a route's structured mode feeds it; no per-provider branches |
| `capability/` | synthesis, family floor, advertised/curated/measured sources | the ladder and the whitelist |
| `catalog/` | detect, endpoint, keys, listing, mirror, openrouter, rows | identity, the mirror key, per-row decoding |
| `resolve/` | resolve-task, coherence, behave-as, heal, reads, history-budget | where the route is chosen and the fit is computed |

## Decisions

Each decision names its reason, so a later author can overturn it knowingly rather than re-litigate it by accident.

1. **Two keys: model and route.** The same weights behave differently per protocol — OpenRouter's chat endpoint refuses a Sonnet 5.5 thinking-off request that its Messages endpoint accepts, and its catalog strips sampler knobs direct Anthropic keeps. A fact is either model-intrinsic or route-scoped; conflating them leaks in both directions.
2. **A router's upstream is not a key.** We never dial it, it can change per request, and a provider-by-upstream table would be a second catalog with no verification. The aggregate is labelled; a pin is a per-request fact.
3. **The row is a server with routes; the connection is one server, one model, one key, one pin.** One vLLM server speaking chat, responses and an Anthropic format would otherwise need two rows, two connections and the same key entered twice; credentials are provider-scoped and must stay one per server. Bindings rely on one resolved `(wire, api, model)`, so a connection must not hold several routes.
4. **Features split into server-level and api-level.** `detectServer`, `modelInfoApi`, `sleep`, `tokenizeApi`, `rerankPath` describe the server and set the catalog mirror key; `prefill`, `betaChatPath`, `responsesReasoningStream`, `reasoningKeys`, `thinkingOff`, `samplerKeys` differ per api — DeepSeek's single openai-compat route already mixes chat-only and responses-only quirks.
5. **Detection states facts, never routes.** The route list and task ceiling come from the registered row; no probe exists that knows a server's protocols, and a resolve-time guess refuses saved connections (a custom row declaring `responses` was refused once detection identified its server).
6. **The cross-route stage is generation-only and whitelisted.** Embedding and rerank capability is hashed into the persisted generation id, so a copied value or an estimation mark would move a live vector space; `dtype` and `onnx` are deployment data. Generation may copy `contextTrained` (never the synthesized or served window), the maximum input, an output cap only from a model-level source (never a router's `top_provider`), and modalities only onto a row that is not `auth: endpoint`.
7. **A model change may move a space; only the user's confirm may.** `EmbedSpaceChangePreview` and `reindexNeedsConfirm` already warn and name what re-indexes. The defect is a move with no user action — from a mark flip or a cold mirror — so estimation marks never enter the hash.
8. **One source, below `curated`.** The persisted `catalog:openrouter` snapshot is the only source; there is no ranking inside the stage because there is one source. A vendor cite outranks a router's statement; the stage stands in only where both the route and the curated patterns are silent.
9. **Planner at the top, sender below.** `structured/` is the exemplar: the planner is pure, returns the one request or every reason, and backends spell nothing. A backend that spells a shape is the defect; so is a per-provider operation.
10. **The fact record is exact, not a `Pick`.** A non-fresh patch assigns structurally and a `Pick` of `output` still carries the structured fields, so the whitelist must be a typed per-leaf record. The external `declared` patch and plugin manifest stay unchanged: this is an internal shape, not a stored one.
11. **Discovery writes facts, never routes.** Per-row decode, a persisted snapshot, and no invented limits. The comparison found two invented answers for a missing limit elsewhere (a large default for a config-declared model, and zero read as infinity), and our own advertised tier invented an output cap; all three are the same defect.
12. **Price is route-owned.** A router's rate on a direct turn is another vendor's bill; context tiers are a property of the route's price, not the model. The model key never carries money.

## The target shape

```
SERVER      provider row: baseUrl · auth · catalog · ONE key
            routes: [{ wire, apis, serves?, serverFeatures, apiFeatures }]
   │
ROUTE       (provider, wire, api, nativeChat, samplerEnvelope) — what the endpoint DOES
   │
FACTS       per leaf, per kind: { value, tier, sourceRoute, cite, derived }
            one entry per leaf, not a nested patch and not a separate *Estimated boolean
   │
RESOLVED    capability for (model, route) + every attempt that produced it
   │
PLANNERS    one per axis: pure; the one request this route can carry, or every reason it cannot
   │
SELECTOR    asks the planners which route carries the need; provider order; pin overrides; refuse named
   │
BACKEND     sends the plan; spells nothing of its own
```

Cross-cutting: **discovery** writes facts with their source; **explain** reads facts, for every kind, with route and cite.

## The axes and what shifts

Each axis has one upper-level API the product speaks; the provider shifts the spelling underneath. A higher statement overrides only what it states, and an axis that belongs to the route never moves up to the model.

| axis | the upper-level API | what shifts underneath | key |
| - | - | - | - |
| sampling | `generation.sampling` — one stated set of knobs with ranges; absent means not honoured; a stated set replaces whole | `features.samplerKeys` (rename, e.g. `bad_words`), aliases, envelope, order, banned strings, the typed `exclusive` pair | route |
| tools | `generation.tools` as one block + the task's demand | the api (Responses vs chat), `assistantAfterTool`, reasoning-off requirements | route |
| structured | the structured shapes a route carries (schema, json-object, tool-forced, prompted) + `structuredLimits` + the task's demand | `features.structuredMode`, `strictJson`, per-provider limits, the reply normaliser | route |
| reasoning | `generation.reasoning` — mode, effort levels, budget, mandatory, summary | `features.effort`, `thinkingOff`, `reasoningKeys`, `reasoningBudgetField`, measured spellings | route |
| turns | `turns` — mid-conversation system, role floor, prefill | `features.prefill` modes, `betaChatPath`, curated wire rules | route |
| cache | `CachePolicy` — action, format, TTL, retention, depth, and the breakpoint budget | the route's marker spelling and limit, implicit caching, a key, or a named resource; the cache read/write price | route |
| limits | `context.window`, `context.maxInputTokens`, `output.maxTokens` | the served and settable window, the output-cap spelling, the derivation | model; served window deployment-scoped |
| modalities | `generation.input`, `output.modalities` | image size tiers and aspects, media placement on a deployment | model; route for a deployment's own input |
| price | none — a route statement | `features.pricing`, the advertised rate, context tiers | route |
| embedding / rerank | their own capability shapes | `dtype`, `onnx`, batch limits, local text encoding | deployment |

**Sampling, drawn.** The upper API is one set the product reasons about; every provider is a spelling under it.

```
 generation.sampling  { temperature, topP, topK, frequencyPenalty,
                        presencePenalty, repetition, minP, seed }     ← stated set, ranges
        │
        ├── features.samplerKeys   { bannedStrings: "bad_words", … }
        ├── features.envelope      a nested bag a server wants
        ├── features.order         the order a wire emits
        ├── aliases                two names for one knob
        └── exclusive              a pair that cannot be sent together (typed)
```

A catalog that lists a knob is a **name**, not a range; ranges live in the upper API, and a measured statement outranks the list when a route strips a knob upstream.

**Structured, drawn.** One planner, one reply normaliser, provider differences as wire tables.

```
 structured plan  caller states schemas or tools + choice
        │
        ├── native carrier      response_format · output_config.format · responseJsonSchema · outputFormat
        ├── tool carrier        a forced structured tool where no native carrier compiles
        ├── wire tables         NATIVE_CARRIER · COMPILED_CARRIER · SENDS_TOOLS   (Record<Wire, …>)
        └── route data          structuredMode · strictJson · structuredLimits · tool choice
```

The reply half drops a null only at paths the plan reshaped, canonicalises an enum member when a case-insensitive match exists, and leaves every other value as written.

**Caching, drawn.** Some routes cache a prefix automatically, some need a marker at a chosen position, some a request key, one a named resource.

```
 CachePolicy   action: none | markers | automatic-request
               format: cache-control | openai-breakpoint
               ttl: 5m | 1h · retention: in_memory | 24h · depth: 1..20 · breakpoint budget
        │
        ├── anthropic    cache_control on the last blocks, system prompt first; a few
        │                breakpoints; lookback ~20 blocks; 5m/1h; writes priced higher
        ├── openai       automatic prefix cache plus an optional request key
        ├── google       implicit cache, plus an explicit cached-content resource
        ├── deepseek     automatic disk cache, no markers
        ├── vllm/llama   automatic prefix cache, no markers
        └── openrouter   forwards a content-part marker to Anthropic only, drops a
                         message-level one; an unknown ttl answers 200 and drops the block
```

The user chooses the policy, never a wire position. Response caching (replaying a stored answer) is a different axis with its own control.

**The one rule.** The generic is a default; the specific is a statement. A fact moves up to the model only when it is the same on every route. Sampling, tools, structured, reasoning, turns, cache and price are the route's.

## Work breakdown and order

Each stage's data is written in the previous stage's shape; the order below is the order of work, not of item numbers.

1. **Routes on the row** (4651, in flight) — the schema transform, `provider_rows` migration, plugin manifests, server/api feature split, non-chat selector.
2. **Identity** (4666) — model key and route key in one home, `canonical_slug` persisted, every dialect- and pattern-keyed site reading it.
3. **The fact record** (4667) — per-leaf `{value, tier, sourceRoute, cite, derived}` inside the fold; the external patch stays.
4. **The cross-route stage** (4668) — generation-only, one source, below `curated`, marks out of the hash.
5. **Planners for reasoning and turns** (4669) — extracted from the backends into wire tables, then
6. **The selector** (4641) — asks the planners, prefers provider order, pin overrides, refuses named.
7. **Explain from the record** (4670; 4645 folds in) — every kind, every axis, route and cite.
8. **Discovery polish** (4671) — conditional refresh and digest before publish.
9. **Price** (4638) — context tiers as a route price feature.
10. **Shape gaps** (4660–4665) — structured shapes, stop/tool ceilings, write-only fields, images aspect/seed, `n`/`logprobs`, Google cached contents.
11. **Residual defects** (4653, 4654, 4657, 4658, 4659) — the Agent SDK window, the OpenRouter measured-row key, dated cache rows, unknown modalities, the upgrade re-index note.

## Status

- **Landed:** 4636, 4639, 4640, 4642, 4643, 4644, 4646–4649, 4650, 4652, 4655, 4656.
- **In flight:** 4651.
- **Open:** 4638, 4641, 4645, 4653, 4654, 4657–4665, 4666–4671.

## Rejected

Adopting models.dev at runtime (a third-party read-time dependency, one trust tier, no vendor cite, its own documented default leak). A per-model curated row. A connection that holds several routes. A third capability level per router upstream. A probe that decides protocols. A `Pick` as the whitelist. Per-provider code in a builder. Invented limits in either direction. Copying a value or an estimation mark into a hashed embedding or rerank field with no user action. Service tiers, video generation, realtime and transcription until a surface can consume them; `audio` and `file` are already declarable and unsent, and that pile does not grow.

## Test plan

- A generation fact only a router states resolves on a direct route that lists no window, after a restart with a cold mirror, with its source named; the same fact on the router's route uses the advertised value; a curated cite outranks it.
- An embedding connection's generation id is identical with the mirror warm and cold and across a mark-only catalog edit; a real model change still produces the confirm.
- A route's output cap is never taken from `top_provider`; an upstream cap is labelled as the upstream's.
- Modalities do not cross onto an `auth: endpoint` row.
- A multi-route row serves chat on one route and an Anthropic format on another through one connection and one key; a route the deployment lacks fails at send with its name; a flat plugin manifest still parses.
- Every planner returns a plan or named reasons, and each wire's mapping is pinned; a new wire fails `tsc` in every `Record<Wire, …>`.
- Explain reports route, tier, cite and derived per leaf for every kind.
- Identity folds dotted and dashed spellings and a dated snapshot, and refuses to merge a free variant with its paid model or a preview with its GA id.
- A malformed catalog row is skipped with a reason, and an unchanged refresh publishes nothing.

## Open questions

- Should a connection expose a router-upstream pin at all, and if so, where — the connection or the request?
- Does a mid-conversation effort update need to freeze the top-level effort to protect a cache prefix, as another implementation does?
- Do `n` and `logprobs` earn a field, or stay out until a surface asks?
