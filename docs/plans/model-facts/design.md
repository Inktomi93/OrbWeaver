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
- **Wire, api, route key** — three different things, and the vocabularies overlap by history. A **wire** is the transport family and the code: `openai-compat`, `anthropic-messages`, `google-generative-ai`, `agent-sdk`, `local-light` (`contracts/src/inference/wires.ts:10`). An **api** is the endpoint inside it (`apis.ts:16`): `chat-completions`, `responses`, `agent-sdk`, `anthropic-messages`, `google-generative-ai`. **Four of the five wires carry one api whose value repeats the wire name**; only `openai-compat` has two, `chat-completions` and `responses`, and that is the only place the distinction does work. The wire names are historical — a family, a format, a vendor-plus-api, an SDK, a feature — and renaming one is a data change across rows, seeds and cells for no behaviour, so they stay and the route key carries the distinction instead.
- **Route key** — `(provider, wire, api, nativeChat, samplerEnvelope)`: what one endpoint does, and the key every route-scoped fact is stored under.
- **Model key** — what the model *is*, independent of any route: canonical id with dotted, dashed and dated spellings folded, and an alias resolved to its target for facts while the alias id still resolves.
- **Serving** — a router's choice of upstream provider for one request. **Not a key.** Labelled on the aggregate; a pin narrows a request, never a stored record.
- **Fact** — one capability leaf for one model and route: its value and **every attempt** that touched it in the order they were tried (`{source, value, outcome, won}`). A derivation is an attempt whose source is a derivation stage; there is no separate `derived` field. A fact is reached by **key or selector, never by a dotted path**: the record mirrors the capability's nesting.
- **Tier** — the evidence ladder (a price tier is a different word): `declared > measured > advertised > curated > sibling-route > family-floor > kind-floor`. `EVIDENCE_TIERS` carries the six that exist today (`contracts/src/inference/evidence.ts:16`); `sibling-route` is 4668's addition — a fact this route took from another route of the same model — and until it lands the ladder ends at `curated`.
- **Planner** — a pure function per axis that has a send-side spelling: the one request a route can carry, or every named reason it cannot.
- **Selector** — the per-request choice of route, made by asking the planners.

## What we have, verified

The evidence ladder and partial statements (`contracts/src/inference/evidence.ts`, `capability/synthesize.ts`). `EndpointFeatures`, folded from provider, behaved row and the connection's declared block. Route-keyed capability cells (`match`: provider, wire, api, nativeChat, samplerEnvelope, model-or-ids). Per-route advertised tiers with written trust rules. A catalog mirror with identity in it (`canonical_slug`, `alias_target`, `aliasOf`). Discovery for OpenRouter, openai-compatible endpoints, llama.cpp, LM Studio and Google. `factsModel` on the wire. And a plan/send split already used by three axes: `structured/`, `explicitCachePlan` (`backends/wire/cache-control.ts:21`) and `image-normalize`. `applied-effort` is a read-back, not a planner; the reasoning policy lives in `funnel/resolve-chat.ts`.

**Today's package**, and the home each axis must respect. This is the current shape, not the target; the next section is the target, and where the two differ the target wins:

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
| `resolve/` | resolve-task, availability, behave-as, coherence, heal, operation-capabilities, precedence | where the route is chosen and the fit is computed. The history budget is the chat domain's (`server/src/domain/chat/assembly/history-budget.ts`), not this package's |

## The package, and the shape it should have

The revamp adds four things the tree has no home for: a model key, a route entry with a selector, a planner per axis, and the fact record. Adding them *beside* the current areas is how a package ends up with eleven sibling directories that import each other. The target:

```
src/
  index.ts  deps.ts        the door and the composition seam
  contract/                internal types — the floor
  identity/   NEW          model key, route key, alias fold (4666); pure, kit only
  capability/              record.ts (4667), synthesize, floor, families, explain, sources/{advertised,curated,measured}
  catalog/                 discovery: detect, endpoint, google, keys, listing, mirror, openrouter, rows
  plan/       WAS structured/   one file per axis: structured, reasoning, turns, cache, sampling, media
  route/      NEW          route entries, api selection, the selector (4651, 4641)
  resolve/    ABSORBS funnel/  task to resolved request: task, chat, embed, side-gen, coherence,
  │                             precedence, availability, behave-as, heal, operation-capabilities, knobs, cache
  roles/                   task-level clients: chat, side-gen, structured turn, executor
  registry/                the one dispatch point and the backends table
  backends/<wire>/         one implementation per wire, spelling nothing of the axes
```

The rule, written so it can fail:

```
index/deps  >  roles  >  resolve  >  plan  >  capability  >  catalog  >  registry  >  backends
                                                 ^
              contract and identity are the floor: imported by anyone, importing nothing upward
```

Three edges violate that today, which is why the rule is worth writing down rather than assuming — and why the target is built beside the package instead of moved inside it (decision 15):

1. **`funnel/` and `roles/` import each other.** Folding `funnel/` into `resolve/` exposes the one file that reaches up; it moves to `roles/`.
2. **`structured/` and `roles/` import each other.** `plan/` must be pure, so that file moves to `roles/` and the edge becomes `roles → plan`.
3. **`catalog/` imports `backends/` in six files.** Legal once `backends` is the bottom, but a discovery probe reaching into a wire implementation deserves a look rather than a rule.

Two payoffs beyond tidiness. `capability/` is imported by five files in the whole package, so the record lands in a nearly leaf area — that is why 4667 is not the item its file count suggests. And a new axis becomes **one file in `plan/`**, not an eleventh sibling directory. There is no planner registry: a caller names the planner it needs, which keeps the one-dispatch-point rule intact.

The move is **one commit** — `git mv`, an import rewrite through the `rewrite-import-specifiers` codemod, and a dependency-cruiser rule that makes the order fail — and it lands before the stages, so no file moves twice.

Three existing rules decide the details, and they are not negotiable:

- **`package-parent-climb`** (`.dependency-cruiser.ts:2646`): inside a package's `src`, a relative import climbs **at most one directory**; anything deeper is named by `#src/` or its module's front door. **`package-subpath-crossing`** (`:2639`) then refuses an aliased `#src/` import into anything but a grouping file or an `index.ts`. So a non-grouping area exposes **exactly its `index.ts`** to its siblings. That is what makes `capability/index.ts` a real, small API: `record.ts` reaches other areas only by being re-exported there, and a file nested two deep (`backends/local-light/model-worker.ts`) must say `#src/capability/index.ts`, never a path into the area's internals.
- **`GROUPING_DIRS.inference` is `["backends", "contract"]`** (`:83`), and a grouping directory's files are importable individually while a non-grouping area's are not. **`plan/` therefore has to join that list** — otherwise every planner is reachable only through a `plan/index.ts`, and that barrel becomes a hand-maintained list of planners, which is the second list this plan keeps banning. As a grouping directory, **the file is the door**: a caller names `../plan/reasoning.ts` and adding an axis edits no list.
- **The order belongs in `LAYER_DIRECTION`** (`:277`), which today carries ui, client and server tiers and has no inference block. Inference gains one, in the same idiom, and `moduleShapes`' catch-all already makes a new non-grouping area "all internal" — the safe default.

The config bill is small, and worth stating because it is the part people assume is large: every one of the sixteen `TEST_CONSTANT_HOMES` inference entries names a file that survives (`catalog/*`, `contract/runtime.ts`, `backends/{http,v4,wire,openai-compat}/*`), all six `SUBPATH_LEAF_IMPORTERS` entries are under `backends/`, `MODULE_LOADER_RESOLVERS` names `backends/agent-sdk/executable.ts`, and `tooling-no-provider-families` names `inference/(backends|contract)/`. So the reorg edits **`GROUPING_DIRS` and adds the tier block**, and touches no path roster. `CAKE.inference` is package-level and unchanged.

## Decisions

Each decision names its reason, so a later author can overturn it knowingly.

1. **Two keys: model and route.** The same weights behave differently per protocol — OpenRouter's chat endpoint refuses a Sonnet 5.5 thinking-off request that its Messages endpoint accepts (`capability/sources/measured/openrouter.ts:77`), and its catalog advertises sampler knobs that the upstream strips (`capability/sources/advertised/openrouter.ts:8`). A fact is either model-intrinsic or route-scoped; conflating them leaks in both directions.

2. **A router's upstream is not a key.** We never dial it, it can change per request, and a provider-by-upstream table would be a second catalog with no verification. The aggregate is labelled on the fact and in explain; a pin is a per-request fact.

3. **The connection offers its server's route entries and resolves exactly one `(wire, api, model)` per request; it stores no chosen route.** One vLLM server speaking chat, responses and an Anthropic format would otherwise need two rows, two connections and the same key entered twice. Bindings rely on one resolved `(wire, api, model)` tuple. The pin is the existing `connection.api` override; a router-upstream pin, if it ever exists, is a request field, not a connection field.

4. **The row holds the server-level features; each route entry holds its wire, dialect and api features.** `detectServer`, `modelInfoApi`, `sleep`, `tokenizeApi`, `rerankPath` describe the server and set the catalog mirror key, so they live once on the row. `prefill`, `betaChatPath`, `responsesReasoningStream`, `reasoningKeys`, `thinkingOff`, `samplerKeys` describe how one wire spells a request, so they live on its entry and are shared by the apis in it.

5. **Detection states facts, never routes.** The route list and task ceiling come from the registered row; no probe exists that knows a server's protocols, and a resolve-time guess refuses saved connections (a custom row declaring `responses` was refused once detection identified its server).

6. **The cross-route stage is generation-only and whitelisted.** Embedding capability is hashed into the persisted generation id, so a copied value or an estimation mark would move a live vector space; rerank owns no generation and no vector; `dtype` and `onnx` are deployment data. Generation may copy `contextTrained` (never the synthesized or served window), the maximum input, an output cap only from a model-level source (never a router's `top_provider`), and modalities only onto a row that is not `auth: endpoint` — a deployment's vision projector is that deployment's fact, not the model's.

7. **A user's model change may move a space; nothing else may.** `EmbedSpaceChangePreview` and `reindexNeedsConfirm` warn and name what re-indexes. The one exception has already happened: 4655 (landed) stopped hashing estimation marks, so stored ids were minted under the old hash and are re-derived once at boot, with no legacy path and no `reindexNeedsConfirm` (4659, which is that landed change's notice and is therefore live now rather than late). After it, no copied value, estimation mark or cold mirror may move the hash, and the canonical model key never enters `connectionFingerprint`, `embedSpaceOf` or the space tag.

8. **One source, below `curated`.** The persisted `catalog:openrouter` snapshot is the only source; no ranking inside the stage because there is one source. A vendor cite outranks a router's statement; the stage stands in only where both the route and the curated patterns are silent.

9. **Planner at the top, sender below.** `structured/` is the exemplar: the planner is pure, returns the one request or every reason, and backends spell nothing. A backend that spells a shape is the defect; so is a per-provider operation. Only axes with a send-side spelling get a planner — limits and price are data.

10. **The record is the source; the value shape is a projection, and a leaf is a KEY, never a string.** The rule first, because it decides the shape: nowhere is a leaf named by a dotted path — not in the fold, not in the client's fact rows, not in a fixture. The record mirrors the capability shape with a fact at each leaf, so the projection is a recursive mapped type and nothing has to be named at all:
    ```ts
    type Facts<T> = T extends readonly unknown[] ? Fact<T> : T extends object ? { [K in keyof T]: Facts<T[K]> } : Fact<T>;
    type Values<T> = { [K in keyof T]: T[K] extends Fact<infer V> ? V : Values<T[K]> };
    ```
    `valuesOf(record)` and `explainOf(record)` each walk that tree once: no path, no switch, no cast, because the nesting itself says where a fact lives. **That is also the answer to granularity** — nothing has to declare `sampling`, `output.maxTokens`, `output.structuredLimits` or `context.settable` atomic: the fold writes one fact for a block because the block is one leaf of the record, and the first clause stops at arrays. A hand-written stop-set would have been a second list; this has none. **Stated absence is in the type, not a marker**: `Fact<T> = { outcome: "stated"; value: T; attempts } | { outcome: "absent"; attempts }`, which is how `tools: null` (a patch-only form, `override.ts:62`) becomes a fact the projection omits rather than an `undefined` written under `exactOptionalPropertyTypes`. One union, no per-leaf branch.
    - **the statable-leaf whitelist is the patch schema.** `capabilityOverrideSchema` is `.partial()` and `.strip()`, and `declaredCapabilitySchema` is the narrower `.omit({…}).strict()` form (`capability/override.ts:52-111`). That is what a plugin or an admin row may state, and it is already enforced. A `Pick`, a tuple or a second list would be a rival to it, not a check on it.
    - **a fact carries every attempt.** The eleven resolver stages (`capability/explain.ts:28-40`) are not the six evidence tiers (`evidence.ts:16`): `endpoint-posture`, `server-tool-choice`, `trained-window`, `served-window` and `route` are not on the ladder, and the client reads both the winner and the catalog-miss note off the attempts (`client/src/features/credentials/lib/connection-explain-model.ts:49,147-151`). Collapsing an attempt to a `tier` would have dropped five sources and the miss note silently. An attempt's outcome reuses the words cost already uses for provenance — `measured`, `estimated`, `unrecorded` (`chat/token-provenance.ts`, reused at `inference/usage.ts:71`) — plus a stated absence, rather than coining a fourth vocabulary.
    - **a type can be believable and still wrong, so a test is the enforcement**: enumerate the leaves from the zod schemas at runtime, assert the record supplies exactly those, and assert no capability row names a leaf with a string.
    - **the marks die with the record, and the client is why it cannot be a quiet deletion.** The stored `declared` patch and plugin manifest stay as they are. The **ten** mark leaves go — `maxTokensEstimated`, `maxTokensDeclared`, `windowEstimated`, `windowDeclared`, `inputDerived`, `modalitiesEstimated` and `turnsEstimated` in generation, `windowEstimated` and `dimsEstimated` in embedding, `windowEstimated` in rerank — because a tier is what a mark was standing in for. The client's capability rows name those marks by untyped dotted path — `estimatedBy` and `derivedBy` are `string` on `FactLeaf` (`client/src/lib/fact-types.ts:89,93`), read through `readPath(capability, …)` returning `unknown` (`client/src/features/credentials/lib/connection-capability-fact-model.ts:167,169`) — so a deleted mark returns `undefined` and seven rows stop saying "assumed" and start reading as reported, with no `tsc` error and no runtime error. Those two fields are **deleted, not repointed**: the row reads the leaf's fact source, and `FactLeaf.path` becomes a typed key chain in the same change. The five post-fold passes go the same way: `withInputLimit`, `withDeclaredLimits`, `withTurnsProvenance`, `withDeclaredNoTools` and the family floor were each a derived fact the fold could not keep, and each becomes a fact with a derivation instead of a rewrite of the value.

11. **Discovery writes facts, never routes, and never invents a limit.** Per-row decode, a persisted snapshot, no fabricated cap. The comparison found two invented answers for a missing limit in another implementation (a large default for a config-declared model, and zero read as infinity), and our own advertised tier invented an output cap (4642); all three are the same defect.

12. **Price is route-owned.** A router's rate on a direct turn is another vendor's bill, and the route price shape is `tokenPricingSchema` inside `features` (`contracts/src/inference/usage.ts:46`, `features.ts:324`). Context tiers are a property of that route price, not the model: several vendors charge more for the whole request once a prompt passes a size threshold, so a tier belongs where the rate is. Whether any route we ship tiers is an open check (4638) — the code today is flat everywhere — and the same schema is the stored parser for `message_variants.cost_details.pricing` and the client's editable price leaves, so a tier is a stored-parser and client-surface change, not a features-only one.

13. **The leaf set is fixed before the record maps it, with one stated exemption.** Any shape that adds, removes or reshapes a capability leaf lands before the per-leaf record (4667) — 4660, 4661, 4662 and 4663 are that work. The exemption is the record's own ten mark leaves: they are deleted *with* the record, because the tier replaces them and the limit-source accessors in `capability/reads.ts` cannot answer without it. Deleting the marks first would leave those accessors nothing to read.

14. **Cut over; never stage.** The work order is *sequencing* — each stage consumes a shape the previous stage produced — and it is not permission to leave anything half-built. Nothing may exist in the tree only to be deleted by a later stage: no compatibility layer, no `@deprecated` alias, no second reader of the same fact, no flag that flips a shape, no `// TODO` standing in for the second half. **A wide mechanical edit is a codemod, not an alias**: `tooling/src/codemods/<name>/` with `codemod.yaml`, `scripts` and `tests`/`tests-tsx` fixtures, run through `pnpm codemod` (`ast-type-to-enum`, `derive-port-members` and `drop-proven-cast-id` are the worked examples). Renaming 64 call sites, or the 43 production and 31 test files that read an estimation mark, is one commit with a codemod and its fixtures. Where data outside the repo forces tolerance — an installed third-party plugin manifest — the tolerance is a **conversion at the boundary**: the old form is read once where it enters, converted, and the converted shape is the only thing stored or read afterwards. A stage is finished when nothing in its diff exists to be deleted later, and when a search for `@deprecated`, for a second reader of one fact, and for a temporary flag finds none. The procedure is the repo's own, `.claude/skills/codemod/SKILL.md`, and four of its rules bind this plan. **Assert mode**: a rewrite that changes a type appends a `[New] extends [Old]` check at each site and typechecks it, because a *wider* type compiles everywhere and a green typecheck proves nothing — the identity key and the fact type are exactly that kind of change. **The census is the plan and the proof**: count the sites before, rerun the count after, and give every surviving site a stated skip reason. **Close the loop at zero**: once a shape is gone, land a lint rule that fails if it returns — that is how the marks and the untyped leaf paths stop coming back. And **hand-edit where files differ in judgment, not in shape**: a codemod rewrites a rule, not an argument. A one-shot codemod is deleted in the commit that applies it; one whose fixtures document a shape stays.

15. **Build beside, swap whole.** This revamp spans too many sessions to do in place: a half-built package in `main`'s live path is exactly the crunch this plan exists to prevent, and the staging rule (decision 14) forbids hiding it behind a flag. So the target tree is built as a **second package** next to `packages/inference`, consumes the same `@orb/contracts`, and is swapped in when parity is proven. The condition that makes it honest rather than a fork: **nothing in the app imports the new package.** Its only consumer, until the swap, is the parity harness. There is therefore no dual path, no alias, no flag and no second reader in production — a build, not a migration. Parity is a claim with a test: the conformance fixtures under `tests/inference/conformance/` run against both packages, and a differential harness drives the same request through both and compares the resolved capability values and the captured wire body, because wire capture already exists (`backends/v4/`, `wire-capture.ts`). What parity cannot cover is what is *new* — the record's provenance, the selector, the planners — so those are proven by their own cases and do not need an old-package counterpart. The swap is one commit: delete the old package, rename the new one to it, move the harness's specifiers, and repoint the workspace rows. **Every application import says `@orb/inference` for the whole build** — before the swap it resolves to the old package, after the swap to the renamed new one — so the swap is a directory and a package name, never a specifier rewrite. If a swap ever needs a codemod over application imports, that is proof a production file reached the new package during the build and the condition above was already broken. A second package that outlives the swap is the dingleberry this decision is designed to avoid, so the swap deletes it in the same commit that adopts it.

## The target shape

```
SERVER      provider row: baseUrl · auth · catalog · ONE key
            serverFeatures: detectServer · modelInfoApi · sleep · tokenizeApi · rerankPath
            route entries: [{ wire, dialect, apis, serves?, apiFeatures }]
   │
ROUTE KEY   (provider, wire, api, nativeChat, samplerEnvelope) — what the endpoint DOES
   │
FACTS       per leaf, per kind: { value, attempts }
            each attempt { source, value, outcome, won } — the resolver's own stages,
            not the evidence ladder; one entry per leaf, never a nested patch and
            never a separate *Estimated boolean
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

One upper-level API per axis; the provider shifts the spelling underneath. A higher statement overrides only what it states — a nested block merges one level, while a whole-set leaf such as `sampling` replaces whole — and a route axis never moves up to the model.

| axis | the upper-level API | what shifts underneath | key |
| - | - | - | - |
| sampling | `generation.sampling` — one stated set of knobs with ranges; absent means not honoured; a stated set replaces whole | `features.samplerKeys` (rename, e.g. `bad_words`), aliases, envelope, order, banned strings, the typed `exclusive` pair — and the account of the 33-member `SamplerKnob` union against the 8 stated knobs (4675): each is a range, an envelope entry, or refused by name | route |
| tools | `generation.tools` as one block + the task's demand | the api (Responses vs chat), reasoning-off requirements, an assistant-after-tool cell where a route needs one | route |
| structured | the structured shapes a route carries (schema, json-object, tool-forced, prompted) + `structuredLimits` + the task's demand | `features.structuredMode`, `strictJson`, per-provider limits, the reply normaliser — and the **api picks the carriage** where a wire has more than one (`response_format` on chat, `text.format` on responses) | route |
| reasoning | `generation.reasoning` — mode, effort levels, budget, mandatory, summary | `features.effort`, `thinkingOff`, `reasoningKeys`, `reasoningBudgetField`, the effort policy in the funnel, measured spellings | route |
| turns | `turns` — mid-conversation system, role floor, prefill | `features.prefill` modes, `betaChatPath`, curated wire rules | route |
| cache | `CachePolicy` — action (`none`, `markers`, `automatic-request`), format, TTL, retention, depth, breakpoint budget. A named-resource action is not a member: direct Google's resource cache is decided against, below | the route's marker spelling and limit, implicit caching, a request key, the cache read/write price | route |
| limits | `context.window`, `context.maxInputTokens`, `output.maxTokens` | the served and settable window, the output-cap spelling, the derivation — and the count a fit runs on, which is a planner of its own (4686) | model; served window deployment-scoped |
| modalities | `generation.input`, `output.modalities` | image size tiers and aspects, media placement on a deployment | model; route for a deployment's own input |
| image generation | the request's own shape — prompt or edit, size or aspect, count, seed, quality — plus the task's demand (4682) | `features.images` wire choice (`chat-modalities` vs an images api), the per-wire parameter spelling, the reply's image payload and its usage fields | route |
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

The tables answer one question and no more: **does this wire have a native carrier at all.** They are `Record<Wire, …>`, so they cannot say which carriage *this api* uses — and that is not something to paper over, because a wire table that tried would have to know the api, and the api is route data. The planner must pick the carriage from the route's `structuredMode` and its api; the backend emits the plan and spells nothing. `openai-compat` is the case that proves it: one wire, two apis, two carriage spellings, and today the backend is the thing that tells them apart.

**Caching, drawn.** Some routes cache a prefix automatically, some need a marker at a chosen position, some a request key.

```
 CachePolicy   action: none | markers | automatic-request
               format: cache-control | openai-breakpoint
               ttl: 5m | 1h · retention: in_memory | 24h · depth: 1..20 · breakpoint budget
        │
        ├── anthropic    cache_control on the last blocks, system prompt first; a few
        │                breakpoints; lookback ~20 blocks; 5m/1h; writes priced higher
        ├── openai       automatic prefix cache plus an optional request key
        ├── google       implicit cache only; an explicit cachedContents resource is
        │                decided against (`curated/google.ts:18`), so no policy member names it
        ├── deepseek     automatic disk cache, no markers
        ├── vllm/llama   automatic prefix cache, no markers
        └── openrouter   forwards a content-part marker to Anthropic only, drops a
                         message-level one; an unknown ttl answers 200 and drops the block
```

The user chooses the policy, never a wire position. Response caching (replaying a stored answer) is a different axis with its own control.

**The one rule.** The generic is a default; the specific is a statement. A fact moves up to the model only when it is the same on every route. Sampling, tools, structured, reasoning, turns, cache and price are the route's.

## Work breakdown and order

The leaf set is fixed before the record maps it, and each stage lands complete (decision 14): the order is sequencing, not staging — no stage leaves a reader, an alias or a flag that a later stage deletes.

0. **The new package** — scaffold a second package with the target tree from "The package, and the shape it should have", its own `package.json` (`@orb/contracts` and `@orb/kit` only), and the workspace rows it needs: the depcruise cake and subpath list, `GROUPING_DIRS`, knip's workspace entry, and a `tests/<pkg>/` mirror. Then the tier rule inside it, where it is green from the first commit because there is no legacy to move. 4678 and 4681 still come first: a package built where knip cannot see its door exports, and with a grouping roster that is two of nine areas, is built blind.
1. **The identity notice** (4659) — stored embedding ids were minted under the old hash by the landed 4655 and are re-derived once at boot, silently, for every owner. The re-derive is already live; this item is the notice, not the re-derive.
2. **Routes on the row** (4651, 4673) — the schema transform, the `provider_rows` migration and the plugin-claim rehash in their own item, the server/entry feature split, and the non-chat selector only. Api selection is 4641's.
3. **Identity** (4666) — model key and route key in one home, the alias fold, every dialect- and pattern-keyed site reading it, the six duplicate names deleted. The canonical key never enters embedding identity.
4. **The leaf set** (4660, 4661, 4662, 4663, 4675) — structured shapes, stop/tool ceilings, the two write-only fields, images aspect/seed, and the sampler vocabulary reconciled against its 33 spellings. `n` and `logprobs` wait for a surface (4664 blocked); direct Google's named-resource cache is decided against, not built.
5. **The fact record** (4667, 4674, 4677) — attempts per leaf as the fold's only output; one mapped total type per kind; `valuesOf` and `explainOf` through one kit primitive; the ten mark leaves and the five post-fold passes deleted with it; the client's catalogues typed against their roots with `readPath` returning the leaf's own type. `sampling-knob-catalog.ts:9-30` is the precedent for the **derived key set**, not for a string path: its key set comes from a mapped type, and the row addresses the leaf by key. The runtime leaf cross-check test; the external patch stays.
6. **The cross-route stage** (4668) — generation-only, one source, below `curated`, with the `sibling-route` tier added.
7. **Planners for reasoning and turns** (4669) — the funnel effort policy and the backend spellings into wire tables. Open question 2 gates it.
8. **The Responses route** (4672) then **the selector** (4641) — the OpenAI row declares `responses` and the curated cells state which api carries tools, before a selector can choose it. This is a row-and-cell change, not a protocol: `/responses` has been in `openai-compat` all along, and vLLM (4652) and DeepSeek already serve that api.
9. **Space-fact selection** (4676) — the selection of space-defining facts moves beside the leaf set, which is only possible once the record exists (stage 5).
10. **Explain from the record** (4670) — every kind, every axis, the winning attempt per leaf plus the catalog-miss note, and the maximum input the explainer still names as the total window.
11. **Discovery polish** (4671) — conditional refresh and digest before publish.
12. **Price** (4638) — context tiers as a route price feature, if the price-sheet check finds a route that tiers.
13. **Residual defects** (4653, 4654, 4658) — the Agent SDK window, the OpenRouter measured-row key, unknown modalities. Dated snapshot cache rows are 4666's, not a fix of their own.
14. **The gates** (4678, 4679, 4680, 4681) — knip reading the door's exports, ADR 0015's missing layout gate, the side-gen rule's scope, and the grouping roster. 4678 and 4681 come before stage 0; the other two follow.
15. **Parity** (4684) — the conformance fixtures run against both packages, and a differential harness compares the resolved values and the captured wire body for the same request. What is new — the record, the selector, the planners — is proven by its own cases instead.
16. **The swap** (4685) — delete the old package, rename the new one to it, move the harness's specifiers, repoint the workspace rows, in one commit. Nothing in the app ever imported the new package, so nothing else changes.

## Placement, and what may not move

Three things sit outside the package and must stay there. None of them is an accident, and the reason is the dependency direction:

- **`contracts/.../capability/reads.ts`** is behaviour over capability — `outputLimitSource`, `contextLimitSource`, `requirementMet`, thirty accessors. It cannot move up into inference: contracts depends only on kit, contracts itself consumes it (`refinery/core.ts`, `features.ts`, `capability/generation.ts`), and the client may import contracts and nothing above it. The same is true of **`wire-limits.ts` + `wire-subset.ts`**, the grammar engine. An engine contracts calls cannot live above contracts.
- **`kit/src/model-name`** is a display matcher and says so: *"Nothing routes, resolves, or persists on this string."* The identity key (4666) must not fold into it. It reads three identifier shapes — a hosted route, an org/repo ref, and a local weights path — and it is deliberately lossy about all three.
- **`inference/src/contract/chat.ts`** owns `ToolChoice` and `WireTool` while `toolsCapabilitySchema` lives in contracts. That split is the boundary working: the client is shown what a route accepts, and only the server builds a request. `server/src/domain/tool-use/` is tool *execution*, a different axis, and it stays where it is.

The rule: a thing moves down toward the data, never up toward the caller. When a move looks natural and the dependency graph forbids it, the answer is a new home for the *caller*, not an exception for the import.

**The line, and the test for it.** Inference answers *"can this route carry this, and how does it spell it."* The domain answers *"what should be sent."* Everything the domain decides arrives at inference as data; everything inference decides is a fact or a plan. The test is one question: **would a different model change this line?** If no, it is not inference's.

| concept | where it lives | why it is not inference |
| - | - | - |
| **turns, as content** | `server/src/domain/chat/assembly/` — 19 modules: world info, macros, speaker cards and stamps, role squash, persona per turn, names, injections, sections, shape | this decides *who speaks and what they say*. Inference receives an **assembled** history (`inference/src/contract/chat.ts:41,237`), it never builds one |
| **turns, as capability** | `generation.turns` in contracts, and the turns planner (4669) | this is *what the route accepts*: a mid-conversation system row, prefill, a role floor — and the spelling of each is the route's |
| **the history fit** | `domain/chat/assembly/{history-budget,budget}.ts` | the policy of *how much to send* is the chat domain's; inference supplies the numbers it fits against (`context.window`, `context.maxInputTokens`, `output.maxTokens`) |
| **tool execution** | `server/src/domain/tool-use/` — contract, service, verbs, substrate | running a tool, holding an approval and looping is a domain; the tools *capability* and the tools *request* are inference's |
| **the connection lifecycle** | `server/src/domain/connection/` — credentials, bindings, admin rows, the boot rehash | a user's server, its key and its bindings are app state. Inference is handed a resolved connection |
| **memory** | `server/src/domain/chat/memory/` | digest and recall are app features; "memory" here never means context compaction |
| **the buddy's shell** | `packages/workbench/` | a permission-locked child process (D363), server-only, injected through `deps.ts`; inference never imports it |
| **the token estimate** | `kit/src/tokens` | an estimate that is labelled and never billing truth (A6) |
| **the preset axis** | `contracts/src/preset` | sampling postures and the side-gen table are product settings; a route says whether it honours a knob, never which posture to want |
| **plugin authoring** | `plugin-sdk`, `plugin-toolchain`, `showcase-plugins`, `default-content` | authoring and shipped content, not a request |
| **the embedding identity hash** | `server/src/primitives/embedding-generation/` | the *selection* of space facts belongs beside the leaf set (4676); the row and the re-derive stay with the database |

**"Floor" means three things here, and only one is inference.** The capability ladder's bottom — `kind-floor`, `family-floor` (`capability/floor.ts`, `sources/family-floor.ts`) — is inference. The layering rules `ui-lib-tokens-floor`, `client-lib-floor` and `tooling-shared-floor` are dependency-cruiser. And `tooling/src/floor/` is the repo's **verification floor**: testing, typescript, verdict, git, paths, host, process, instrument, artifacts, prose, variant-matrix — it is what a lane runs before it reports, and it has nothing to do with models. The word collides; the concepts do not.

## Stored data and upgrade

- **`provider_rows`** gains the route shape in one numbered migration, and that migration plus the plugin-claim rehash is its own item (4673) rather than a footnote to the schema transform: plugin claims key on `(id, definitionHash)`, so admin and plugin rows are rehashed at boot, not only plugin rows. A flat plugin manifest is **converted to one route entry where it enters** — at install — and the converted shape is the only one stored or read afterwards; the manifest's author is not ours to migrate, so the conversion lives at that boundary and nowhere else. The admin editor reads and writes route entries, never a flat spelling. Rollback is the previous definition hash, which the old code accepts.
- **`user_connections.declared`** (`DeclaredCapability`) and `prompt_cache` keep their shapes; new leaves are additive. No user row is rewritten for the fact record.
- **Embedding identity.** `connection.model` is in `EMBED_SPACE_FIELDS`; the model key may not change the string that enters `connectionFingerprint`, `embedSpaceOf` or the space tag. The re-derive already in flight is 4655's, not this plan's: it stopped hashing estimation marks, so stored ids are stale and re-derive once at boot with no legacy path (4659). Nothing in this plan may cause a second one; if a later item needs to, it says so and the user confirms.
- **Catalog snapshots** keep `aliasOf`; the raw `canonical_slug` is not a column today, and the identity work derives the key from the persisted alias rather than adding a column unless the fold needs one.

**What this moves, measured.** The value leaves do not move: `Capability` keeps its shape, every consumer that reads `context.window`, `output.maxTokens` or `generation.sampling` keeps its code, and the files importing `@orb/contracts/inference` (122 server, 82 client) do not change on account of the record. What changes is (a) the fold and its post-pass set, fourteen files across `contracts/src/inference/capability/` and `inference/src/capability/`, (b) the mark-reading accessors in `capability/reads.ts` — `outputLimitSource`, `contextLimitSource`, `isTurnEstimated` and the declared flags read a source instead of a boolean, thirteen mentions in one file — and (c) every site that mentions an estimation mark: 43 production files and 31 test files, an upper bound because some of those are the served-window flag and the explain value rather than the fold's marks. There is no compatibility layer and no alias: the record replaces the post-fold passes instead of shadowing them, and the statable-leaf whitelist is the patch schema that already exists. One thing makes it a **wire** change rather than an internal one: `capabilitySchema` reaches the client through the strict `resolvedConnectionViewSchema` tRPC output parser (`contracts/src/inference/resolved.ts:38-47`), so deleting the marks and the client read that follows them land in the same release.

The expensive change in this plan is **not** the record. It is the identity (4666): seven spellings of one idea — `factsModel`, `factsModelFor`, `sameModelId`, `normalizeModelId`, `canonical_slug`, `alias_target`, `aliasOf` — across sixty-four sites, with `connection.model` sitting inside the embedding fingerprint. That change collapses them into one name; it must not add an eighth.

## Status

- **Landed:** 4636 (GPT-6.2 inherits its generation), 4639 (input leaf), 4640 (6.2 cache rows), 4642 (no invented output cap), 4643 (window vs maximum input), 4644 (per-row decode), 4646 (typed exclusivity), 4647 (no unsent inputs), 4648 (per-modality estimation), 4649 (turns in explain), 4650 (detection facts-only), 4652 (vLLM responses), 4655 (marks out of the hash), 4656 (Anthropic rows name their provider).
- **In flight:** 4651.
- **Open:** 4638, 4641, 4653, 4654, 4658, 4659, 4660–4663, 4666–4681.
- **Blocked:** 4664 (no surface asks for `n` or logprobs).
- **Decided, not carried:** direct Google's named-resource cache (see Rejected — the reference half is built, the lifecycle is not worth owning yet).
- **Folded, not separate items:** the maximum-input explain fact is 4670's; dated-snapshot cache rows are 4666's.

## Rejected

Adopting models.dev at runtime (a third-party read-time dependency, one trust tier, no vendor cite, its own documented default leak). A per-model curated row — a row per generation goes stale, cannot be discovered from the provider, and is the onesie-twosie the family patterns exist to replace; curated rows describe a *family or a route*, never one model generation. A connection that stores a chosen route. A third capability level per router upstream. A probe that decides protocols. A `Pick` as the whitelist. A per-leaf switch inside the value projection or the explainer. Per-provider code in a builder. Invented limits in either direction. Copying a value or an estimation mark into a hashed embedding field with no user action. Service tiers, video generation, realtime and transcription until a surface can consume them; `audio` and `file` are already declarable and unsent, and that pile does not grow. A named-resource cache action for direct Google: the reference half is built and validated (`backends/google/options.ts:14-35`), Google's implicit cache is on (`curated/google.ts:14`), and Gemini through OpenRouter already has explicit markers (`curated/google.ts:431-432`). What is missing is creating, renewing and deleting a remote resource with a TTL and a storage bill — a lifecycle subsystem, not a request field — so no policy member names it until a surface needs one.

## Test plan

- A generation fact only a router states resolves on a direct route that lists no window, after a restart with a cold mirror, with its source named; the same fact on the router's route uses the advertised value; a curated cite outranks it.
- An embedding connection's generation id is identical with the mirror warm and cold and across a mark-only catalog edit; a real model change still produces the confirm; the canonical key does not change the space tag.
- A route's output cap is never taken from `top_provider`; an upstream cap is labelled as the upstream's.
- Modalities do not cross onto an `auth: endpoint` row.
- A server with two route entries serves chat on one and an Anthropic format on another through one connection and one key; a route the deployment lacks fails at send with its name; a flat plugin manifest is converted to one route entry at install and no reader accepts the flat form afterwards; the connection stores no chosen route.
- Every planner returns a plan or named reasons, and each wire's mapping is pinned; a new wire fails `tsc` in every `Record<Wire, …>`.
- A tool task on an OpenAI model that states tools only on Responses sends there once 4672 has added the route and the cell.
- Explain reports the winning attempt per leaf, with its source, cite and derivation, for every kind, and the catalog-miss note still appears when the model list was read and had no row.
- The record's keys equal the leaves enumerated from the zod schemas at runtime; a leaf added to a schema without a fact fails that test, and a set-valued leaf stays atomic.
- No capability fact row names an `estimatedBy` or `derivedBy` mark path: each reads its source from the record, so deleting a mark fails this test instead of quietly reading as reported.
- The `.strict()` patch schema still refuses a statable leaf it does not declare, so the whitelist is the schema and not a second list.
- Identity folds dotted and dashed spellings and a dated snapshot, and refuses to merge a free variant with its paid model or a preview with its GA id.
- A malformed catalog row is skipped with a reason, and an unchanged refresh publishes nothing.

## Open questions

- Should a connection expose a router-upstream pin at all, and if so, where — the connection or the request? (It does not gate the selector: an upstream is a serving choice the router makes, so no route's ability to carry a request depends on it.)
- Does a mid-conversation effort update need to freeze the top-level effort to protect a cache prefix, as OpenCode's `resolveEffortUpdates` does?
