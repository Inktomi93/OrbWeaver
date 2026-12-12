---
kind: plan
status: active
updated: 2026-12-08
rank: 21
---

# Model-keyed capability facts, routes, and the axes above them

The shape this plan designed is built. The package's goal, standards, boundary and the shapes that build them are law in `docs/law/inference-model-facts-detail.md`, "What is inference, and what is not". The axes, dispatch, resolution and invariants are law in `docs/law/Tier-3b-Providers.md`. The SDK surface at our pins is `docs/law/ai-sdk-surface.md`. This file keeps the decisions, each with its reason, so a later author can overturn one knowingly. The open follow-up items for the package are in `docs/plans/inference-flow/tasks.md`.

## Goal

A fact about a model is stated once and read by every route that serves it, with its source shown. A route states only what differs about that route. A provider is data, a protocol is a table row, and an axis with a send-side spelling is a pure planner that proposes the spellings a route can carry. The next provider, model, route or axis is a data change, never a new branch.

**In:** chat with tools per api, structured output, reasoning, prompt cache, image generation, embeddings, rerank, the local-light tier, the agent-SDK wire, price with provenance, token counting with its mechanism named, and logprobs where a route returns them. **Out, deliberately:** service tiers, video, speech, transcription, realtime and batch; a router-upstream pin; direct Google resource caching; `n`. Each has its reason in Rejected.

**Every stated thing has a witness: carried, or refused by name; every reported thing has a reader.** A system that cannot tell "not asked for" from "asked for and lost" renders the second as the first. That is why the record keeps every attempt, why a refusal carries its kind, why an unmodelled frame warns (decision 18), why the SDK's warnings are forwarded, and why a capability leaf with no reader is deleted instead of kept as a promise.

## Decisions

1. **Two keys: model and route.** The same weights behave differently per protocol: OpenRouter's chat endpoint refuses a thinking-off request its Messages endpoint accepts (`packages/inference/src/capability/sources/measured/openrouter.ts`), and its catalog advertises sampler knobs the upstream strips (`packages/inference/src/capability/sources/advertised/openrouter.ts`). A fact is either model-intrinsic or route-scoped; conflating them leaks both ways.
2. **A router's upstream is not a key.** We never dial it, it changes per request, and a provider-by-upstream table would be a second catalog with no verification. It is labelled on the fact. No connection exposes an upstream pin: forcing an upstream is the router's own configuration, and a stored pin would be wrong the moment the router re-routes. If a surface needs one it is a request field, never a column.
3. **The connection offers its server's routes and resolves exactly one `(wire, api, model)` per request; it stores no chosen route.** One server speaking chat, responses and an Anthropic format would otherwise need several rows, connections and copies of one key. The pin is the `connection.api` override.
4. **The row holds the server-level features; each route holds its wire, dialect, path and api features.** `detectServer`, `modelInfoApi`, `catalogReader`, `sleep` and `rerankPath` describe the server and set the mirror key; `serverFeaturesOf` in `packages/contracts/src/inference/providers.ts` is their one reader. `prefill`, `responsesReasoningStream`, `reasoningKeys`, `thinkingOff`, `samplerKeys`, `tokenizeApi`, `toolCarriage` and `pricing` describe how one endpoint spells a request. Two routes of one api differ by `path`, and `auto` offers each in row order. Each api's protocol default (`PROTOCOL_DEFAULT_FEATURES` in `packages/contracts/src/inference/features.ts`) is the fold's lowest layer, and no planner reads it.
5. **Detection states facts, never routes.** The route list and task ceiling come from the registered row; no probe knows a server's protocols.
6. **The cross-route stage is generation-only and whitelisted.** Embedding capability is hashed into the persisted generation id, so a copied value would move a live vector space; rerank owns no generation; `dtype` and `onnx` are deployment data. Generation may copy the model's context window from a model-level source (the router's model-level `context_length`, never a served window), the input modalities, and a maximum input or an output cap only from a model-level source (never a router's `top_provider`); the OpenRouter catalog states neither of the last two at model level, so the stage copies neither. It writes neither the window nor modalities onto an `auth: endpoint` row, whose window is whatever that deployment serves. An output modality is never copied, because a copied `image` would claim generation the direct route may not serve.
7. **A user's model change may move a space; nothing else may.** `EmbedSpaceChangePreview` warns and names what re-indexes. No copied value, mark or cold mirror moves the hash, and the canonical model key never enters `connectionFingerprint`, `embedSpaceOf` or the space tag.
8. **One cross-route source, below `curated`.** The persisted `catalog:openrouter` snapshot is the only source, so the stage ranks nothing. A vendor cite outranks a router's statement; the stage stands in only where the route and the curated rows are silent.
9. **Planner at the top, sender below.** A planner is pure and returns candidates or every reason; a backend spells nothing. A backend that spells a shape is the defect, and so is a per-provider operation. Only axes with a send-side spelling get a planner: limits and price are data, and token counting is a planner because the mechanism is the route's.
10. **The record is the source; the value shape is a projection, and a leaf is a key, never a string.** No leaf is named by a dotted path (type law 8 in `docs/law/Spine-TypeScript-and-Patterns.md`). The record's shape, its three riders and the two tests that enforce it are in `docs/law/inference-model-facts-detail.md`, "The record's exact shape".
11. **Discovery writes facts, never routes, and never invents a limit.** Per-row decode, a persisted snapshot, no fabricated cap: a large default for an unstated limit and zero read as infinity are the same defect.
12. **Price is route-owned.** A router's rate on a direct turn is another vendor's bill. The route price shape is `tokenPricingSchema` inside `features`. Context tiers are a property of that route price. The same schema is the stored parser for `message_variants.cost_details.pricing` and the client's editable price leaves.
13. **A leaf change is one change.** A shape that adds, removes or reshapes a leaf changes the record, its projection test and the client row together; a new leaf fails `tsc` until all three agree.
14. **Cut over; never stage.** No compatibility layer, no `@deprecated` alias, no second reader of one fact, no flag that flips a shape, no `TODO` standing in for the second half. A wide mechanical edit is a codemod (`.claude/skills/codemod/SKILL.md`), not an alias. Data outside the repo is converted where it enters.
15. **One inference package.** `@orb/inference` is the only inference workspace package. No second package, parity harness or gate row for one is kept.
16. **A user-visible bug lands in the package that serves it**, so the tree is correct at every push.
17. **One provider SDK for OpenRouter, not two.** OpenRouter runs on the `openai-compat` wire with `dialect: "openrouter"` over `@ai-sdk/openai-compatible`; the body shaping is ours. `ai` stays for the middleware seam.
18. **No frame may be swallowed.** The ruling and its three verdicts are standard 6 in `docs/law/inference-model-facts-detail.md`, "What is inference, and what is not".

## Shape

The layers, and what each may know: a server row states the routes it speaks; a route key names one endpoint (`RouteKey` in `packages/contracts/src/inference/route-key.ts`); a fact per leaf carries its own attempts; the projection `valuesOf` is what every consumer reads; a planner per axis proposes; compose and the route selector choose; the backend sends a plan it did not invent. Each layer's home is in `docs/law/inference-model-facts-detail.md`.

## Rejected

- Adopting models.dev at run time: a third-party read-time dependency, one trust tier, no vendor cite.
- A per-model curated row: a row per generation goes stale and cannot be discovered from the provider. Curated rows describe a family or a route.
- A connection that stores a chosen route, and a third capability level per router upstream.
- A probe that decides protocols.
- A `Pick` as the statable-leaf whitelist, and a per-leaf switch inside the projection or the explainer.
- Per-provider code in a builder.
- Invented limits in either direction.
- Copying a value or a mark into a hashed embedding field with no user action.
- Service tiers, video generation, speech, realtime, transcription and `n`, until a surface can consume them.
- A named-resource cache action for direct Google: the reference half is built (`packages/inference/src/backends/google/options.ts`), while the missing half is a remote resource lifecycle with a TTL and a storage bill.
- A compatibility layer or alias for the record, a second capability version, or a dual write.
- Freezing a conversation's effort to protect a cache prefix: effort never enters the prompt, and the reasoning replay is the fact that can move a prefix.
- A generic multiplexer, a planner registry or a constraint solver: a runtime registry would end the "new axis fails `tsc`" property.

## Coupled sites

- `docs/law/inference-model-facts-detail.md`: the law this plan's decisions serve; it changes with any decision.
- `docs/law/Tier-3b-Providers.md`: the axes, dispatch and invariants.
- `docs/law/ai-sdk-surface.md`: the SDK surface ledger.
- `docs/adr/0015-every-importable-module-directory-module.md`: the `plan/` grouping area.
- `docs/law/Spine-TypeScript-and-Patterns.md`: type law 8.
- `tests/support/README.md` and `docs/law/Spine-Testing.md`: the testkit doors and the law every case follows.
- `tooling/src/mutation-run/lib/targets.ts`, `vitest.stryker.config.ts`, `knip.ts`, `.dependency-cruiser.ts` and `eslint.config.ts`: the gates that name inference files by hand.

## Test plan

- Every planner and backend case runs two servers on one wire and api that state different features, and asserts each gets its own answer. A matrix over apis alone cannot fail on a fact keyed by api.
- A witness table per seam, walked by a case per wire (`docs/law/inference-model-facts-detail.md`, "Witness tables").
- The record: mutual assignability per block, one case per granularity class and the runtime leaf walk.
- The properties: identity, the projection round-trip, explain coverage, compose completeness and the monotone labelled count. Each, with its test, is in `docs/law/inference-model-facts-detail.md`, "The build rules".
- Test kinds, mirror paths and determinism follow `docs/law/Spine-Testing.md`. A mutation target is added in the same landing as the file it names.
