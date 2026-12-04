---
kind: plan
status: active
updated: 2026-12-04
rank: 21
---

# Model-keyed capability facts, routes, and the axes above them

## Goal

A fact about a model is stated once and read by every route that serves it, with its source shown. A route states only what genuinely differs about that route. A provider is data, a protocol is a table entry, and an axis that has a send-side spelling is a pure planner that returns the one request a route can carry or every reason it cannot — so the next provider, model, route or axis is a data change, never a new branch. Limits and price are data, not planners.

## Vocabulary

These words are used precisely; keep their meaning.

- **Server** — a provider row: base URL, auth, catalog, one credential, the server-level features, and the **route entries** it offers.
- **Route entry** — one wire on the row: `{ wire, dialect, apis, serves?, apiFeatures }`. A server that speaks several protocols is several route entries, and each `api` in one entry shares that entry's api features.
- **Route key** — `(provider, wire, api, nativeChat, samplerEnvelope)`: what one endpoint does, and the key every route-scoped fact is stored under.
- **Model key** — what the model *is*, independent of any route: canonical id with dotted, dashed and dated spellings folded, and an alias resolved to its target for facts while the alias id still resolves.
- **Serving** — a router's choice of upstream provider for one request. **Not a key.** Labelled on the aggregate; a pin narrows a request, never a stored record.
- **Fact** — one capability leaf for one model and route: `{value, tier, sourceRoute, cite, derived}`.
- **Tier** — the evidence ladder: `declared > measured > advertised > curated > sibling-route > family-floor > kind-floor`. `EVIDENCE_TIERS` carries the six that exist today (`contracts/src/inference/evidence.ts:16`); `sibling-route` is 4668's addition — a fact this route took from another route of the same model — and until it lands the ladder ends at `curated`.
- **Planner** — a pure function per axis that has a send-side spelling: the one request a route can carry, or every named reason it cannot.
- **Selector** — the per-request choice of route, made by asking the planners.

## What we have, verified

The evidence ladder and partial statements (`contracts/src/inference/evidence.ts`, `capability/synthesize.ts`). `EndpointFeatures`, folded from provider, behaved row and the connection's declared block. Route-keyed capability cells (`match`: provider, wire, api, nativeChat, samplerEnvelope, model-or-ids). Per-route advertised tiers with written trust rules. A catalog mirror with identity in it (`canonical_slug`, `alias_target`, `aliasOf`). Discovery for OpenRouter, openai-compatible endpoints, llama.cpp, LM Studio and Google. `factsModel` on the wire. And a plan/send split already used by three axes: `structured/`, `explicitCachePlan` (`backends/wire/cache-control.ts:21`) and `image-normalize`. `applied-effort` is a read-back, not a planner; the reasoning policy lives in `funnel/resolve-chat.ts`.

The package, and the home each axis must respect:

| directory | owns | what an axis respects |
| - | - | - |
| `registry/` | wire-to-backend dispatch, the provider span, abort flattening | the one dispatch point, keyed on the selected route entry's wire; no `(api, source)` matrix |
| `backends/<wire>/` | one implementation per wire; no per-provider code | a provider is data, a wire is code |
| `backends/v4/` | `wrapFetch` under every hosted SDK: no redirect follow, capped and scrubbed errors, scrubbed capture | every hosted route goes through it; a second route may not bypass it |
| `backends/wire/` | shared builders: effort, cache markers, history, openai body, provider metadata, image normalise | the route's spelling lives here, beside its feature block |
| `backends/http/` | classify, retry, rate-limit, response cache | a route changes behaviour through features, never by forking retry |
| `funnel/` | the upper API of knobs: resolve-chat, resolve-embed, resolve-side-gen, effective-knobs, resolve-cache | a new axis gains a stage here; the effort policy lives here |
| `roles/` | the task-level clients: chat, side-gen, structured turn, executor | the one upper API a task calls |
| `structured/` | the structured-output planner and reply normaliser | a route's structured mode feeds it; no per-provider branches |
| `capability/` | synthesis, family floor, advertised/curated/measured sources | the ladder and the whitelist |
| `catalog/` | detect, endpoint, keys, listing, mirror, openrouter, rows | identity, the mirror key, per-row decoding |
| `resolve/` | resolve-task, coherence, behave-as, heal, reads, history-budget | where the route is chosen and the fit is computed |

## Decisions

Each decision names its reason, so a later author can overturn it knowingly.

1. **Two keys: model and route.** The same weights behave differently per protocol — OpenRouter's chat endpoint refuses a Sonnet 5.5 thinking-off request that its Messages endpoint accepts, while its catalog strips sampler knobs direct Anthropic keeps (`capability/sources/measured/openrouter.ts:77`). A fact is either model-intrinsic or route-scoped; conflating them leaks in both directions.
2. **A router's upstream is not a key.** We never dial it, it can change per request, and a provider-by-upstream table would be a second catalog with no verification. The aggregate is labelled on the fact and in explain; a pin is a per-request fact.
3. **The connection offers its server's route entries and resolves exactly one `(wire, api, model)` per request; it stores no chosen route.** One vLLM server speaking chat, responses and an Anthropic format would otherwise need two rows, two connections and the same key entered twice. Bindings rely on one resolved `(wire, api, model)` tuple. The pin is the existing `connection.api` override; a router-upstream pin, if it ever exists, is a request field, not a connection field.
4. **The row holds the server-level features; each route entry holds its wire, dialect and api features.** `detectServer`, `modelInfoApi`, `sleep`, `tokenizeApi`, `rerankPath` describe the server and set the catalog mirror key, so they live once on the row. `prefill`, `betaChatPath`, `responsesReasoningStream`, `reasoningKeys`, `thinkingOff`, `samplerKeys` describe how one wire spells a request, so they live on its entry and are shared by the apis in it.
5. **Detection states facts, never routes.** The route list and task ceiling come from the registered row; no probe exists that knows a server's protocols, and a resolve-time guess refuses saved connections (a custom row declaring `responses` was refused once detection identified its server).
6. **The cross-route stage is generation-only and whitelisted.** Embedding capability is hashed into the persisted generation id, so a copied value or an estimation mark would move a live vector space; rerank owns no generation and no vector; `dtype` and `onnx` are deployment data. Generation may copy `contextTrained` (never the synthesized or served window), the maximum input, an output cap only from a model-level source (never a router's `top_provider`), and modalities only onto a row that is not `auth: endpoint` — a deployment's vision projector is that deployment's fact, not the model's.
7. **A user's model change may move a space; nothing else may.** `EmbedSpaceChangePreview` and `reindexNeedsConfirm` warn and name what re-indexes. The one exception is this plan's own identity migration: stored ids re-derive once and the boot log states it (4659). After that, no copied value, estimation mark or cold mirror may move the hash; the canonical model key never enters `connectionFingerprint`, `embedSpaceOf` or the space tag.
8. **One source, below `curated`.** The persisted `catalog:openrouter` snapshot is the only source; no ranking inside the stage because there is one source. A vendor cite outranks a router's statement; the stage stands in only where both the route and the curated patterns are silent.
9. **Planner at the top, sender below.** `structured/` is the exemplar: the planner is pure, returns the one request or every reason, and backends spell nothing. A backend that spells a shape is the defect; so is a per-provider operation. Only axes with a send-side spelling get a planner — limits and price are data.
10. **The record is the source; the value shape is a generic projection of it, never a second home.** A non-fresh patch assigns structurally and a `Pick` of `output` still carries the structured fields, so the whitelist is one declared tuple of leaf paths, checked both ways at `tsc`: a path that is not a leaf of the schema fails, and a schema leaf missing from the tuple fails. That one tuple serves three jobs — the whitelist, `valuesOf(facts)` producing the value shape consumers already read, and `explainOf(facts)` producing the per-leaf explanation. Both functions are a single generic walk; **a per-leaf switch inside either is the defect this decision forbids**, because that is a second place to maintain and it would make the shape crunchy. The stored `declared` patch and plugin manifest stay as they are. The `*Estimated` booleans and the five post-fold passes (`withInputLimit`, `withDeclaredLimits`, `withTurnsProvenance`, `withDeclaredNoTools`, the family floor) die in the same change: an estimate is a fact's tier or its derivation, not a mark riding on the value.
11. **Discovery writes facts, never routes, and never invents a limit.** Per-row decode, a persisted snapshot, no fabricated cap. The comparison found two invented answers for a missing limit in another implementation (a large default for a config-declared model, and zero read as infinity), and our own advertised tier invented an output cap (4642); all three are the same defect.
12. **Price is route-owned.** A router's rate on a direct turn is another vendor's bill, and the route price shape is `tokenPricingSchema` inside `features` (`contracts/src/inference/usage.ts:46`, `features.ts:324`). Context tiers are a property of that route price, not the model: a direct OpenAI request above its threshold is charged more for the whole request.
13. **The leaf set is fixed before the record maps it.** Any shape that adds, removes or reshapes a capability leaf lands before the per-leaf record (4667); otherwise the record is written against a set that immediately changes.

## The target shape

```
SERVER      provider row: baseUrl · auth · catalog · ONE key
            serverFeatures: detectServer · modelInfoApi · sleep · tokenizeApi · rerankPath
            route entries: [{ wire, dialect, apis, serves?, apiFeatures }]
   │
ROUTE KEY   (provider, wire, api, nativeChat, samplerEnvelope) — what the endpoint DOES
   │
FACTS       per leaf, per kind: { value, tier, sourceRoute, cite, derived }
            one entry per leaf, not a nested patch and not a separate *Estimated boolean
   │
RESOLVED    valuesOf(facts) — the value shape every consumer reads — plus every attempt
   │
PLANNERS    one per axis with a send-side spelling: the one request or every named reason
   │
SELECTOR    asks the planners which route entry carries the need; provider order; pin overrides; refuse named
   │
BACKEND     sends the plan; spells nothing of its own
```

## The axes and what shifts

One upper-level API per axis; the provider shifts the spelling underneath. A higher statement overrides only what it states, and a route axis never moves up to the model.

| axis | the upper-level API | what shifts underneath | key |
| - | - | - | - |
| sampling | `generation.sampling` — one stated set of knobs with ranges; absent means not honoured; a stated set replaces whole | `features.samplerKeys` (rename, e.g. `bad_words`), aliases, envelope, order, banned strings, the typed `exclusive` pair | route |
| tools | `generation.tools` as one block + the task's demand | the api (Responses vs chat), reasoning-off requirements, an assistant-after-tool cell where a route needs one | route |
| structured | the structured shapes a route carries (schema, json-object, tool-forced, prompted) + `structuredLimits` + the task's demand | `features.structuredMode`, `strictJson`, per-provider limits, the reply normaliser | route |
| reasoning | `generation.reasoning` — mode, effort levels, budget, mandatory, summary | `features.effort`, `thinkingOff`, `reasoningKeys`, `reasoningBudgetField`, the effort policy in the funnel, measured spellings | route |
| turns | `turns` — mid-conversation system, role floor, prefill | `features.prefill` modes, `betaChatPath`, curated wire rules | route |
| cache | `CachePolicy` — action (`none`, `markers`, `automatic-request`), format, TTL, retention, depth, breakpoint budget. A named-resource action is a fourth member only if the owner lifts the Google park below | the route's marker spelling and limit, implicit caching, a request key, the cache read/write price | route |
| limits | `context.window`, `context.maxInputTokens`, `output.maxTokens` | the served and settable window, the output-cap spelling, the derivation | model; served window deployment-scoped |
| modalities | `generation.input`, `output.modalities` | image size tiers and aspects, media placement on a deployment | model; route for a deployment's own input |
| price | none — a route statement | `tokenPricingSchema` in `features`, the advertised rate, context tiers | route |
| embedding / rerank | their own capability shapes | `dtype`, `onnx`, batch limits, local text encoding | deployment |

**Sampling, drawn.** The upper API is one set; every provider is a spelling under it.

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
        ├── google       implicit cache only; an explicit cachedContents resource is
        │                owner-parked (`curated/google.ts:18`), so no policy member names it
        ├── deepseek     automatic disk cache, no markers
        ├── vllm/llama   automatic prefix cache, no markers
        └── openrouter   forwards a content-part marker to Anthropic only, drops a
                         message-level one; an unknown ttl answers 200 and drops the block
```

The user chooses the policy, never a wire position. Response caching (replaying a stored answer) is a different axis with its own control.

**The one rule.** The generic is a default; the specific is a statement. A fact moves up to the model only when it is the same on every route. Sampling, tools, structured, reasoning, turns, cache and price are the route's.

## Work breakdown and order

The leaf set is fixed before the record maps it; each stage's data is written in the previous stage's shape.

1. **Routes on the row** (4651) — the schema transform, `provider_rows` migration, plugin manifests, the server/entry feature split, and the non-chat selector only. Api selection is 4641's.
2. **Identity** (4666) — model key and route key in one home, the alias fold, every dialect- and pattern-keyed site reading it. The canonical key never enters embedding identity.
3. **The leaf set** (4660, 4661, 4662, 4663) — structured shapes, stop/tool ceilings, the two write-only fields, images aspect/seed. `n` and `logprobs` wait for a surface (4664 blocked); direct Google's named-resource cache is decided against, not built.
4. **The fact record** (4667) — per-leaf `{value, tier, sourceRoute, cite, derived}` as the fold's only output; one leaf-path tuple; `valuesOf` and `explainOf` as a single generic walk each; the `*Estimated` booleans and the post-fold passes deleted with it; the external patch stays.
5. **The cross-route stage** (4668) — generation-only, one source, below `curated`, marks out of the hash; it adds the `sibling-route` tier.
6. **Planners for reasoning and turns** (4669) — the funnel effort policy and the backend spellings into wire tables.
7. **The Responses route** (4672) then **the selector** (4641) — the OpenAI row declares `responses` and the curated cells state which api carries tools, before a selector can choose it.
8. **Explain from the record** (4670) — every kind, every axis, route and cite, including the maximum input the explainer still names as the total window.
9. **Discovery polish** (4671) — conditional refresh and digest before publish.
10. **Price** (4638) — context tiers as a route price feature.
11. **Residual defects** (4653, 4654, 4658, 4659) — the Agent SDK window, the OpenRouter measured-row key, unknown modalities, the upgrade re-index note. Dated snapshot cache rows are 4666's, not a fix of their own.

## Stored data and upgrade

- **`provider_rows`** gains the route shape in one numbered migration; the flat columns are read and transformed, never rewritten in place without the migration. Plugin claims key on `(id, definitionHash)`, so admin and plugin rows are rehashed at boot, not only plugin rows. A flat plugin manifest still parses as one entry. The admin editor reads the flat spelling and writes entries; rollback is the previous definition hash, which the old code accepts.
- **`user_connections.declared`** (`DeclaredCapability`) and `prompt_cache` keep their shapes; new leaves are additive. No user row is rewritten for the fact record.
- **Embedding identity.** `connection.model` is in `EMBED_SPACE_FIELDS`; the model key may not change the string that enters `connectionFingerprint`, `embedSpaceOf` or the space tag. The identity migration re-derives stored ids once, and the boot log names the spaces (4659).
- **Catalog snapshots** keep `aliasOf`; the raw `canonical_slug` is not a column today, and the identity work derives the key from the persisted alias rather than adding a column unless the fold needs one.

**What this moves, measured.** The value shape consumers read does **not** move: `Capability` keeps its leaves, so the files that read them, the 122 server files and the 82 client files that import the contract, and every signature in `contracts/src/inference/capability/reads.ts` are untouched. What changes is the fold and its post-pass set — fourteen files across `contracts/src/inference/capability/` and `inference/src/capability/` — plus about twenty production files and twenty-five test files that mention an `*Estimated` boolean, most of them deleting the boolean and its guard. There is no compatibility layer and no alias: the record replaces the post-fold passes rather than shadowing them, and a leaf-path tuple checked both ways is the only list either shape has.

The expensive change in this plan is **not** the record. It is the identity (4666): seven spellings of one idea — `factsModel`, `factsModelFor`, `sameModelId`, `normalizeModelId`, `canonical_slug`, `alias_target`, `aliasOf` — across sixty-four sites, with `connection.model` sitting inside the embedding fingerprint. That change collapses them into one name; it must not add an eighth.

## Status

- **Landed:** 4636 (GPT-6.2 inherits its generation), 4639 (input leaf), 4640 (6.2 cache rows), 4642 (no invented output cap), 4643 (window vs maximum input), 4644 (per-row decode), 4646 (typed exclusivity), 4647 (no unsent inputs), 4648 (per-modality estimation), 4649 (turns in explain), 4650 (detection facts-only), 4652 (vLLM responses), 4655 (marks out of the hash), 4656 (Anthropic rows name their provider).
- **In flight:** 4651.
- **Open:** 4638, 4641, 4653, 4654, 4658, 4659, 4660–4663, 4666–4672.
- **Blocked:** 4664 (no surface asks for `n` or logprobs).
- **Decided, not carried:** direct Google's named-resource cache (see Rejected — the reference half is built, the lifecycle is not worth owning yet).
- **Folded, not separate items:** the maximum-input explain fact is 4670's; dated-snapshot cache rows are 4666's.

## Rejected

Adopting models.dev at runtime (a third-party read-time dependency, one trust tier, no vendor cite, its own documented default leak). A per-model curated row. A connection that stores a chosen route. A third capability level per router upstream. A probe that decides protocols. A `Pick` as the whitelist. A per-leaf switch inside the value projection or the explainer. Per-provider code in a builder. Invented limits in either direction. Copying a value or an estimation mark into a hashed embedding field with no user action. Service tiers, video generation, realtime and transcription until a surface can consume them; `audio` and `file` are already declarable and unsent, and that pile does not grow. A named-resource cache action for direct Google: the reference half is built and validated (`backends/google/options.ts:14-35`), Google's implicit cache is on (`curated/google.ts:14`), and Gemini through OpenRouter already has explicit markers (`curated/google.ts:431-432`). What is missing is creating, renewing and deleting a remote resource with a TTL and a storage bill — a lifecycle subsystem, not a request field — so no policy member names it until a surface needs one.

## Test plan

- A generation fact only a router states resolves on a direct route that lists no window, after a restart with a cold mirror, with its source named; the same fact on the router's route uses the advertised value; a curated cite outranks it.
- An embedding connection's generation id is identical with the mirror warm and cold and across a mark-only catalog edit; a real model change still produces the confirm; the canonical key does not change the space tag.
- A route's output cap is never taken from `top_provider`; an upstream cap is labelled as the upstream's.
- Modalities do not cross onto an `auth: endpoint` row.
- A server with two route entries serves chat on one and an Anthropic format on another through one connection and one key; a route the deployment lacks fails at send with its name; a flat plugin manifest still parses; the connection stores no chosen route.
- Every planner returns a plan or named reasons, and each wire's mapping is pinned; a new wire fails `tsc` in every `Record<Wire, …>`.
- A tool task on an OpenAI model that states tools only on Responses sends there once 4672 has added the route and the cell.
- Explain reports route, tier, cite and derived per leaf for every kind.
- Identity folds dotted and dashed spellings and a dated snapshot, and refuses to merge a free variant with its paid model or a preview with its GA id.
- A malformed catalog row is skipped with a reason, and an unchanged refresh publishes nothing.

## Open questions

- Should a connection expose a router-upstream pin at all, and if so, where — the connection or the request?
- Does a mid-conversation effort update need to freeze the top-level effort to protect a cache prefix, as OpenCode's `resolveEffortUpdates` does?
