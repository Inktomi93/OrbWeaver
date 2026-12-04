---
kind: plan
status: active
updated: 2026-12-03
rank: 21
---

# Model-keyed capability facts

## Goal

A fact about a model — its context window, maximum input, output cap, modalities — is stated once and read by every route that serves it, with the source shown. A route states only what genuinely differs about that route.

The motivating case (`gpt-6.2-sol` on a direct OpenAI connection falling to an estimated 8192) was a curated-pattern gap and is fixed. A full read of the inference surface and an adversarial review then narrowed the structural answer: the cross-route read is **generation-only**, and the provider row's growth to several routes is a real migration, not a schema tweak.

## Shape

**What already exists (do not rebuild it).** The evidence ladder (`contracts/src/inference/evidence.ts`), every statement partial, applied lowest-first (`capability/synthesize.ts`). `EndpointFeatures` folded from provider, behaved row and the connection's declared block. Route-keyed cells (`provider, wire, api, nativeChat, samplerEnvelope, model-or-ids`). Per-route advertised tiers with written trust rules. A catalog mirror with identity (`canonical_slug`, `alias_target`, `aliasOf`). Discovery for OpenRouter, openai-compatible endpoints, llama.cpp, LM Studio and Google. And `factsModel` (`resolve/resolve-task.ts`), already on the wire, used by the curated lookup and the prompt-cache decision.

**The package's shape.** Axes do not live only in capability fields; each has a home in the package, and the plan names the home so a change lands once:

| directory | owns | what an axis must respect |
| - | - | - |
| `registry/` | wire-to-backend dispatch, the provider span, abort flattening | **the one dispatch point**: it keys on the selected route's wire, never a `(api, source)` matrix |
| `backends/<wire>/` | one implementation per wire; no per-provider code | a new provider is data, a new wire is code |
| `backends/v4/` | `wrapFetch` under every hosted SDK: no 3xx follow (a key never chases a redirect), capped and scrubbed error bodies, scrubbed wire capture | every hosted route goes through it; a second route may not bypass it |
| `backends/wire/` | shared request builders: effort, cache markers, history, openai body, provider metadata, image normalise | the route's **spelling** lives here, beside the feature block |
| `backends/http/` | classify, retry, rate-limit headers, response cache | a route changes behaviour through its features, never by forking retry |
| `funnel/` | the upper API of knobs: resolve-chat, resolve-embed, resolve-side-gen, effective-knobs, resolve-cache | a new axis gains a stage here, not a branch in a backend |
| `roles/` | the task-level clients: chat, side-gen, structured turn, executor | the "one upper-level API" a task calls |
| `structured/` | the structured-output engine: plan, target, reply | a route's structured mode feeds it; it does not grow per-provider branches |
| `capability/` | synthesis, the family floor, and the advertised/curated/measured sources | the ladder and the whitelist |
| `catalog/` | detect, endpoint, keys, listing, mirror, openrouter, rows | identity, the mirror key, per-row decoding |
| `resolve/` | resolve-task, coherence, behave-as, heal, reads, history-budget | where the route is chosen and the fit is computed |

**The plan/send split is the house pattern.** `structured/` is the exemplar: `structured/plan.ts` states that *the plan is the one request this endpoint can carry, or every reason it cannot*, that it is pure, and that *backends send the plan and spell nothing of their own*. Its target reads only the folded capability and features (`structuredMode`, `strictJson`), and its provider differences are wire-level tables (`NATIVE_CARRIER`, `COMPILED_CARRIER`, `SENDS_TOOLS`, each a `Record<Wire, …>` so a new wire fails `tsc`). The reply half normalises once for every provider. The same split already carries other axes: `explicitCachePlan` (`backends/wire/cache-control.ts`), `applied-effort`, `image-normalize`, and `funnel/effective-knobs`.

So the rule for every axis is: **a planner at the upper layer, a sender below it.** A provider is data (a row and its features); a protocol is a table entry, and a new one fails `tsc`. A backend that spells a shape itself is the defect, and a per-provider operation in code is the same defect with a vendor's name on it. The selector (4641) asks the same planners which route can carry the request and refuses by name when none can — it does not guess.

**The change, in five parts.**

1. **Build on `factsModel`, do not add a fourth spelling.** Persist `canonical_slug` (today it is not in the stored row), let `aliasOf`/`baseIdsBySlug` feed the existing field, and make the curated lookup and the cache decision read one identity. `sameModelId` and `normalizeModelId` stay at their own boundaries or call this one; none may drift. **Two keys:** the model key names what the model IS; the route is the capability cell's own match tuple `(provider, wire, api, nativeChat, samplerEnvelope)`. A router's upstream provider is a serving choice, not a key.

2. **A cross-route fact may fill an embedding or rerank leaf only when it cannot move the space silently.** The capability is hashed into the persisted generation id, and a user changing the model is *supposed* to move it: `EmbedSpaceChangePreview` plus `reindexNeedsConfirm` warn before anything is re-indexed, and that stays. What must never happen is the hash moving with no user action — from a copied value, an `*Estimated` mark, or a cold mirror after a restart — because that reindexes a corpus behind the user's back. So: never `dtype` (deployment data, repaired after synthesis), never `onnx`, never an estimation mark into the hash. In practice that leaves the stage carrying **no embedding or rerank leaf at all**: an identical value is a no-op, and a differing value is a space change, which is a user action through the confirm, never a fact copy. For generation, the stage may copy `contextTrained` (the trained total, never the synthesized or served window), the maximum input, the output cap **only from a model-level source** (never OpenRouter's `top_provider`, which is one upstream's serving cap), and input modalities **only onto a row that is not `auth: endpoint`** (a deployment's vision projector is its own fact). One source: the persisted OpenRouter snapshot. There is no ranking inside the stage because there is one source.

3. **The fold gains one stage, below `curated`:** declared → measured → advertised on this route → curated → **model fact from another route** → family floor → kind floor. A cross-route statement never outranks this route's own advertised row or a curated vendor cite; it stands in only where both are silent — an id newer than every pattern, on a route whose list states no window. `family-floor` keeps its OR semantics.

4. **Reachability, stated plainly.** The OpenRouter mirror is process memory until a warm; the warmers are an OpenRouter-dialect resolve, the daily refresh and the manual verb. A direct-only install reads null after a restart. The read must come from the persisted snapshot (`catalog:openrouter` in the settings KV) on demand, and the case must prove the read after a restart, not only after a warm.

5. **The row is a server, and `features` has two levels.** A row grows `routes: [{wire, apis, serves?, features}]`, and each route's features split into **server-level** (`detectServer`, `modelInfoApi`, `sleep`, `tokenizeApi`, `rerankPath`, key-check paths — one copy on the row, because they describe the server and set the catalog mirror key) and **api-level** (`prefill`, `betaChatPath`, `responsesReasoningStream`, `reasoningKeys`, `thinkingOff`, `samplerKeys` — because one openai-compat route can carry chat-only and responses-only quirks). `baseUrl`, auth, catalog and the server-level block stay row-level; the connection stays one server, one model, one key, one pin; one credential serves every route (the AAD binds `providerId`). Non-chat routes need a selector of their own: `connection.api` cannot pick an embed, rerank or image route (`resolveApi` returns null off the generation kind).

**The migration, named.** `provider_rows` stores wire, dialect, apis, serves and features as CHECKed columns; its key is `(id, definitionHash)` and plugin claims hold a foreign key to it; the boot rehash covers plugin rows only; plugin manifests parse a flat provider through `providerDefSchema`. So: the schema accepts the flat shape as an input spelling and transforms it to one route (shipped rows need no edit, a flat plugin manifest still parses), the stored columns migrate in one numbered migration, admin and plugin rows are rehashed, and the dialect-keyed sites in `resolve-task.ts` re-key to the row. Seven curated Anthropic rows match on `wire: "anthropic-messages"` with no `provider`; they gain one before an OpenRouter Messages route can exist, or that route inherits direct measurements.

**Attribution.** The explain contract covers six generation facts, has no maximum input and no modalities, and carries only a tier enum — no route, no cite. The stage's promise ("stated by OpenRouter's catalog") needs those fields and those facts added; until then the row cannot say where a cross-route number came from.

**Invariants.** Compatibility stays route-keyed: a request field is the route's, never the model's. Detection states facts, never routes or the task ceiling — the route list is the registered row's, and no probe exists that knows a server's protocols, so the editor asks the user and a route the deployment lacks fails at send, named. A curated row is a pattern over a generation, never a row per model. Vendor data is discovered or cited, never invented; an unreadable entry is skipped and reported. Every shown fact names where it came from. The estimate stays labelled and overridable; the floor is not raised to hide a gap.

## The axes and what shifts under them

Each axis has **one upper-level API** the product speaks, and a provider/model layer underneath that shifts the spelling and states the exceptions. The rule is the same one the ladder already uses: a higher statement overrides only what it states, and an axis that belongs to the route never moves up to the model.

| axis | the upper-level API | what shifts underneath | key |
| - | - | - | - |
| sampling | `generation.sampling` — a stated set of knobs with ranges; absent means not honoured; a stated set replaces whole | `features.samplerKeys` (rename per server, e.g. `bad_words`), aliases, envelope (a nested bag), order, banned strings and antislop, and the `exclusive` pair | route |
| tools | `generation.tools` as one block, and the task's own demand (`buddy` requires tools) | the api (Responses vs chat), `assistantAfterTool`, reasoning-off requirements, and measured provider constraints | route |
| structured | `output.structured` and `structuredLimits`, and the task's demand | `features.structuredMode` (`hosted-common`, `guided-decoding`, `strict-compatible`), `strictJson`, and the per-provider limits table | route |
| reasoning | `generation.reasoning` — mode, effort levels, budget, mandatory, summary | `features.effort`, `thinkingOff`, `reasoningKeys`, `reasoningBudgetField`, and the measured spellings (adaptive vs effort vs budget) | route |
| turns | `turns` — mid-conversation system, role handling floor, assistant prefill | `features.prefill` (four modes), `betaChatPath`, and the curated wire rules | route |
| cache | `CachePolicy` — action `none`/`markers`/`automatic-request`, format, TTL, retention, depth | the route's marker spelling, its breakpoint limit and lookback, whether it caches implicitly at all, and its cache read/write price | route |
| limits | `context.window`, `context.maxInputTokens`, `output.maxTokens` | the served and settable window, the output-cap spelling, and the derivation (window − output) | model, with the served window deployment-scoped |
| modalities | `generation.input`, `output.modalities` | image size tiers and aspect ratios, media placement on a deployment | model, route for a deployment's own input |
| price | none — it is a route statement | `features.pricing`, the catalogue's advertised rate, context tiers | route |
| embedding / rerank | their own capability shapes | `dtype`, `onnx`, batch limits, local text encoding | deployment |

**Sampling, drawn.** The upper API is one set the product can reason about; every provider is a spelling under it.

```
 generation.sampling  { temperature, topP, topK, frequencyPenalty,
                        presencePenalty, repetition, minP, seed }   ← stated set, ranges
        │
        ├── features.samplerKeys   { bannedStrings: "bad_words", ... }   (vLLM)
        ├── features.envelope      a nested bag a server wants            (some local servers)
        ├── features.order         the order a wire emits                (measured)
        ├── aliases                two names for one knob
        └── exclusive              a pair that cannot be sent together   (typed)
```

A route's catalog that lists a knob is a *name*, not a range; the ranges live in the upper API and the measured tier outranks the list when a route strips a knob upstream. That is why OpenRouter's advertised `temperature` for Claude does not survive into the request, and why the measured `sampling: {}` replaces the whole set.

**Tools and structured, drawn.** The upper API is one block each, and the provider decides how it is spelled and whether it is available at all.

```
 generation.tools        { parallel, requiresReasoningOff, ... }     ← one block
 output.structured       { ... } · output.structuredLimits          ← one block + limits
 task.requires           { tools: true } for buddy, structured for summarize
        │
        ├── api              Responses carries tools for GPT-6; chat carries them only
        │                    with reasoning off (6.0) or not at all (6.1/6.2)
        ├── features         structuredMode (hosted-common | guided-decoding |
        │                    strict-compatible), strictJson, assistantAfterTool
        └── measured         a route that strips a knob, or a tool flag an api drops
```

**Caching, drawn.** Some routes cache a prefix automatically, some need a marker at a position the app chooses, some need a request key — and one router forwards a marker only from certain places. The upper API is a policy; the route supplies the spelling.

```
 CachePolicy   action: none | markers | automatic-request
               format: cache-control | openai-breakpoint
               ttl: 5m | 1h · retention: in_memory | 24h · depth: 1..20
        │
        ├── anthropic    cache_control on the last blocks, the system prompt marked first;
        │                up to four breakpoints; lookback ~20 blocks; 5m/1h; writes priced higher
        ├── openai       automatic prefix cache, plus an optional prompt_cache_key
        ├── google       implicit cache on 2.5 and newer, plus explicit cached contents (parked)
        ├── deepseek     automatic disk cache, no markers
        ├── vllm/llama   automatic prefix cache, no markers
        └── openrouter   forwards a content-part marker to Anthropic only and drops a
                         message-level one; an unknown ttl answers 200 and drops the block
```

A route that caches implicitly takes no markers — sending one is noise, and the policy says `none` there. The user chooses the **policy** (on or off, TTL, depth), never a wire position; the placer turns depth into that route's spelling. Response caching, which replays a stored answer, is a different axis with its own control.

**The one rule.** The generic is a default; the specific is a statement. A fact moves up to the model only when it is the same on every route. Sampling, tools, structured, reasoning, turns, cache and price are the route's — they never move up, and the model-facts stage has no slot for them.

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

Six things to do before more data is written against the old shapes:

1. **Keys before facts.** The model key and the route key above, plus the server row with routes; the served window stays deployment-scoped. A key is the most expensive thing to change once rows exist.
2. **The fact record before more leaves.** Keep the stored `declared` patch and plugin manifest shape (a stable wire); replace the **internal** nested fold and the `*Estimated` bits with one typed per-leaf record. That is what makes estimation, attribution and a cross-route read one mechanism instead of three.
3. **A planner per axis before the next axis lands**, extracting reasoning and turns out of the backends into pure planners with `Record<Wire, …>` tables. Structured, cache, sampling and imaging are the pattern to follow.
4. **The selector on the planners** (4641): "can this route carry this need?" is a planner query, never a heuristic over capability fields.
5. **Explain from the record**, per kind: leaf, value, tier, source route, cite, derived. Not a parallel structure.
6. **Discovery writes facts, never routes**; per-row decode; a persisted snapshot with ETag/digest; no estimation mark inside a hashed identity.

Order: keys → fact record → planners → selector → explain → discovery polish. Each stage's data is written in the previous stage's shape; doing the selector first hard-codes reads the planners will contradict, and doing explain first grows the parallel structure the record exists to delete.

## Prerequisites

- **4650** — detection supplies the route list, through `resolveApi` and `behave-as.ts`; it must state facts only.
- **4651** — the row must carry several routes, with the feature split and the migration above.
- The identity work needs `canonical_slug` persisted, or the key is built from `aliasOf` alone.
- 4643 and 4644 have landed; the window leaf and per-row decoding are no longer blockers.

## Rejected

Adopting models.dev at runtime (a third-party read-time dependency, one trust tier, no vendor cite, its own 200k default leak). A per-model curated row. Copying a value or an estimation mark into a hashed embedding or rerank field with no user action — a model change may move the space, but only through `reindexNeedsConfirm`. A third capability level per router upstream; its cap is labelled, never folded as the model's. A probe that decides protocols: none exists, and a resolve-time guess refuses saved connections. A `Pick` as the whitelist: a non-fresh patch assigns structurally, and a `Pick` of `output` still carries the structured fields. **The stage's shape is an exact per-leaf record instead** — one entry per allowed leaf with its value, tier, route and cite, so a route-scoped key has no slot to land in; a case writes one and the type refuses it.

## Coupled sites

`packages/inference/src/catalog/` (identity, snapshot read); `resolve/resolve-task.ts` (`factsModel`, `advertisedFor`, the window read, the hydration path, the dialect-keyed sites); `capability/synthesize.ts` (the stage); `capability/sources/rows.ts`; `contracts/src/inference/evidence.ts`, `capability/explain.ts`, `capability/override.ts`; `resolve/reads.ts`, `history-budget.ts`; `primitives/embedding-generation` (the fingerprint, to prove it does not move); `db/src/schema/connection-bindings.ts` and the provider-row migration; `contracts/src/plugin/manifest.ts`; `builtin-providers.ts` (vLLM's responses, OpenRouter's formats) and the seven Anthropic rows; `client/.../connection-capability-fact-model.ts`.

## Test plan

- A generation fact only OpenRouter states resolves on a direct route that lists no window, after a restart with a cold mirror, with the source naming the catalogue; red on today's fold.
- The same fact on the catalogue's own route still uses that route's advertised value, and a measured statement still outranks both.
- A curated row with a vendor cite outranks a cross-route statement for the same leaf.
- **An embedding connection's generation id is identical with the OpenRouter mirror warm and cold, and across a catalog edit that changes only an estimation mark.** A real model change still produces `reindexNeedsConfirm`, and the confirm still names what re-indexes.
- A route's output cap is never taken from `top_provider`; an upstream cap is labelled as the upstream's.
- Modalities do not cross onto an `auth: endpoint` row.
- A multi-route row serves chat on one route and an Anthropic format on another through one connection and one key; a route the deployment lacks fails at send with its name.
- A flat plugin manifest still parses as one route.
- Identity folds dotted and dashed spellings and a dated snapshot, and refuses to merge `:free`, `-preview` and a GA id the catalogue keeps apart.
- A malformed catalogue row is skipped with a reason and the rest survives.
