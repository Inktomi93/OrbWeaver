---
kind: plan
status: active
updated: 2026-12-04
rank: 21
---

# Model-keyed capability facts, routes, and the axes above them

**Read these too, or you will rebuild the wrong thing.** This file is the rulings and the order. The detail they rest on is in `docs/law/inference-model-facts-detail.md` — the record's exact type shape and the failed probe, the per-axis inventory and the three drawn axes, the package layout and every gate a second workspace must join, what the tree has today, the stored-data measurements, the divergence register and the cases each item owes. The SDK surface at our pins is in `docs/law/ai-sdk-surface.md`, and it is where 4690 lands. Every paragraph below that leans on a number cites the file that holds it, so follow the link instead of guessing from the summary.

## Goal

A fact about a model is stated once and read by every route that serves it, with its source shown. A route states only what genuinely differs about that route. A provider is data, a protocol is a table row, and an axis with a send-side spelling is a pure planner that proposes the spellings a route can carry — so the next provider, model, route or axis is a data change, never a new branch.

The work is a rebuild of `packages/inference` **beside** the current one, swapped whole when parity is proven. It spans too many sessions to do in place without leaving a half-migrated package in the live path, and decision 14 forbids hiding that behind a flag.

**In:** chat with tools per api, structured output, reasoning, prompt cache, image generation, embeddings, rerank, the local-light tier, the agent-SDK wire, price with provenance, token counting with its mechanism named. **Out, deliberately:** service tiers, video, speech, transcription, realtime and batch; a router-upstream pin; direct Google resource caching; `n` and logprobs until a surface asks — each with its reason in Rejected.

## The one shape this plan deletes

Every defect this plan found is the same defect from one of two ends: **a caller states something and nothing carries it**, or **a provider states something and nothing reads it**. In both, the system cannot tell **"not asked for"** from **"asked for and lost"**, and a surface renders the second as the first, because silence looks like success.

It recurs because every layer's default is to ignore what it does not model: the contract's `strip()`, the SDK's `unknown_chunk` catch-all, the backend's `aspectRatio: undefined`, the planner's absent field, and the `valuesOf` that drops an absent fact. None of those is wrong alone. Together they guarantee that a stated intent can vanish with no witness anywhere.

The rule is one sentence: **every stated thing has a witness — carried, or refused by name; every reported thing has a reader.** That is why the record keeps every attempt, why a refusal carries its kind, why an unmodelled frame fails loudly (decision 18), why the SDK's warnings are forwarded rather than discarded, why a vendor's block reason is read (4692), and why a capability leaf with no reader is scheduled for deletion (4662) instead of being left as a promise.

**Rigor is a table per seam, not a reminder.** Where a seam can drop something, the list of what it can state is derived from the type and the verdict is a total `Record`: the request's fields against what each wire does with them, a vendor's reported metadata against who reads it (4692), and a stream's frame kinds against mapped-or-refused (decision 18). A new field fails the `Exclude` check, a new wire fails the `Record`, and a case per wire walks the table. **The check is a case per wire, not a lint rule**, because no linter can see that a returned warning was ignored two layers down. The worked witness table is in `inference-model-facts-detail.md`.

## Standing authorizations, and what you must not re-invent

**The owner granted these standing; a later author does not ask again.** Live provider calls with the operator's probe keys, on the cheapest listed model, a handful of tokens, read-only — a live observation is a primary source for the parity harness's `expected` column. The local engines on this box, for tokenize, chat and stream probes. Read-only probing of a provider's API shape whenever a documented field is in doubt. **Not granted:** pushing, `pnpm sync`, spending beyond probe cents, or changing anything in a provider account.

**One key reader, and one rule about keys.** `tooling/src/floor/process/operator-keys.ts` holds `readMainEnv`, `operatorKey` and `PROVIDER_KEY_NAMES_BY_PROVIDER`; nothing there prints a value and neither does anything you write. Tag a live case `@live`, read through that reader, and skip on absence — a suite reading `process.env` directly skips in silence in a worktree with no env file. Every operator key answers its provider, so a direct OpenAI cell can be measured beside the OpenRouter one, and a 401 or 403 is treated as *"key unusable"* rather than a product failure. The full statements are in `inference-model-facts-detail.md`.

**Do not hand-roll these; each has one home.** The list — a scripted provider reply, an operator key, an outbound request, a cache plan, image byte normalisation, a folded knob set, a closed set with total dispatch, a planned move, the work board, a dead-member sweep, a tree inventory, a session's own tool use, a property generator — is in `inference-model-facts-detail.md` with the existing thing beside each.

**Before writing a helper, search for it.** If it exists, call it. If it exists and is wrong, fix it there. A second implementation is the defect this plan keeps finding — the silent drop with the knowledge split across two homes.

## Vocabulary

- **Server** — a provider row: base URL, auth, catalog, one credential, the server-level features, and the **route entries** it offers.
- **Route entry** — one wire on the row: `{ wire, dialect, apis, serves?, apiFeatures }`. A server that speaks several protocols is several route entries, and each `api` in one entry shares that entry's api features.
- **Wire vs api** — a **wire** is the transport family and the code (`openai-compat`, `anthropic-messages`, `google-generative-ai`, `agent-sdk`, `local-light`); an **api** is the endpoint inside it (`chat-completions`, `responses`, `agent-sdk`, `anthropic-messages`, `google-generative-ai`). Four of the five wires carry one api whose value repeats the wire name; only `openai-compat` has two, and that is the only place the distinction does work.
- **Route key** — `(provider, wire, api, nativeChat, samplerEnvelope)`: what one endpoint does, and the key every route-scoped fact is stored under.
- **Model key** — what the model *is*, independent of any route: canonical id with dotted, dashed and dated spellings folded, and an alias resolved to its target for facts while the alias id still resolves.
- **Fact** — one capability leaf for one model and route: its value and **every attempt** that touched it in the order they were tried (`{source, step, value, outcome, won}`), an outcome being `stated`, `estimated`, `catalog-miss` or `absent` (a guess is an outcome, not a source: decision 10). A derived value is an attempt whose source is a derivation stage; `step` groups one patch's or one stage's attempts. Reached by **key or selector, never a dotted path**.
- **Tier** — the evidence ladder: `declared > measured > advertised > curated > sibling-route > kind-floor`. A price tier is a different word. The rebuilt package has no family floor: the curated Claude row states every leaf for every Claude id, so a stage that ORs the same leaves back in could only override a higher tier. `EVIDENCE_TIERS` keeps `family-floor` for the shipped package, and `sibling-route` is 4668's addition.
- **Planner and selector** — a planner is a pure function per axis returning **the candidate spellings this route can carry, or every named reason it cannot**; the selector is the same search one level up, compose per route entry, and the first route in provider order that yields a plan.
- **Serving** — a router's choice of upstream for one request. **Not a key.**

## Where the package is going, and why it is built beside

The revamp adds four things the current tree has no home for: a model key, a route entry with a selector, a planner per axis, and the fact record. Adding them beside nine existing areas is how one package becomes eleven siblings that import each other. It is a second workspace package, `@orb/inference-next`, renamed to `@orb/inference` at the swap (decision 15); **ADR 0015 names that temporary package** for the length of the build, so it never sits outside the ruling that governs package layout.

**The filing rule is three tiers, not a ladder**: `SHELL roles > resolve > route > catalog`, then a cut, `WIRE backends`, another cut, and `FLOOR plan > capability > identity > contract`. The shell may import the wire and the floor, the wire may import the floor only, and the floor imports kit, contracts and itself. That is why the target is built beside rather than moved inside: in a fresh package the order is green from the first commit, and the two edges that need removing are never written. The layout itself and the gate rows a second workspace must join are in `inference-model-facts-detail.md`.

**A package is born inside its rules, not linted later.** The scaffold's first commit adds the new package to *every* rule that names packages by hand while the tree is still empty, so every rule is green at zero and the first file is written under all of them. It inherits **no exemption from the old package**, which is missing knip's entry-export read and classifies two of nine areas; inheriting either would reproduce the hole precisely where nobody is looking.

**`plan/` is a grouping directory**, and ADR 0015 is amended to say so: a caller names the planner it needs, so the file is the door and adding an axis edits no list. A `plan/index.ts` barrel would instead become a hand-maintained list of planners.

- **Where the work goes.** The layout, the gate rows a second workspace must join, what the tree has today and which dependencies are decisions rather than inheritance are in `inference-model-facts-detail.md`.

**The SDK surface is a law doc, not this plan.** `docs/law/ai-sdk-surface.md` holds the per-call options at our pins, the vendor debugging surface and the hand-roll ledger, and four facts from it bind this plan: **the factory is a route fact** (4689), **the error taxonomy is necessary, not a hand-roll**, **rerank is a plain POST**, and **`inputExamples` is authored and then dropped by every non-Anthropic wire** (4688). Each, with its evidence, is in that doc.

Our capture is better than a vendor echo and it exists. Three gaps separate "we can debug" from "we can debug in an hour": the switch is server-wide rather than per route (4693), refusal metadata is unread (4692), and an unmodelled frame disappeared in silence (decision 18, 4691).

## What is inference, and what is not

**The test:** inference answers *"can this route carry this, and how does it spell it."* The domain answers *"what should be sent."* Everything the domain decides arrives at inference as data; everything inference decides is a fact or a plan. One question settles a borderline case: **would a different model change this line?** If no, it is not inference's.

**The rule:** a thing moves down toward the data, never up toward the caller. When a move looks natural and the graph forbids it, the answer is a new home for the *caller*, not an exception for the import.

The eleven concepts that stay outside the package — turns as content, the history fit, tool execution, the connection lifecycle, memory, the buddy's shell, the token estimate, the preset axis, plugin authoring, the embedding identity hash — each with its home and the reason it is not inference's, are in `inference-model-facts-detail.md`. So are the three that stay close by for a dependency reason: `contracts`' capability readers and grammar engine, `kit`'s display matcher, and `contract/chat.ts`'s `ToolChoice`.

## Picking this up cold

- **State.** Stages 0 and 1 are closed. Stage 2 holds the matrix, the register and the old column. Stage 3's port is complete in structure — floor, shell, every wire, both folds, the real door — and its test body is a COPY of the old suites, kept as the parity net, not as this package's suite.
- **Two vendor facts a live probe settled.** 4694 was misdiagnosed: LiteRouter reports **no usage on a streamed reply**, so `null` totals and `costProvenance: "unrecorded"` are correct and the live case asserts them. Its image list now carries `dreamshaper-xl`, not `sdxl-turbo`.
- **Next.** The authored suite a copy cannot supply: the witness table per wire, then the record's two tests, the harness's new column, and the swap. There is no local-encoder counter today, so 4686 covers two mechanisms.
- **The decisions that bind every later choice.** 10 (the record's shape and why a leaf is a key), 14 (cut over, never stage), 15 (built beside, and exactly what that does *not* isolate), 16 (a commit may be red, a push may not; the freeze on pushing stands), 18 (no frame may be swallowed).
- **The one test for a placement question.** Would a different model change this line? If not, it is not inference's.

## Decisions

Each names its reason, so a later author can overturn it knowingly.

1. **Two keys: model and route.** The same weights behave differently per protocol — OpenRouter's chat endpoint refuses a Sonnet 5.5 thinking-off request its Messages endpoint accepts (`capability/sources/measured/openrouter.ts:77`), and its catalog advertises sampler knobs the upstream strips (`capability/sources/advertised/openrouter.ts:8`). A fact is either model-intrinsic or route-scoped; conflating them leaks both ways.
2. **A router's upstream is not a key.** We never dial it, it changes per request, and a provider-by-upstream table would be a second catalog with no verification. It is labelled on the fact; **no connection exposes one and this plan adds none** — forcing an upstream is the router's own configuration, and a stored pin would lie the moment the router re-routes. If a surface ever needs one it is a request field, never a column.
3. **The connection offers its server's route entries and resolves exactly one `(wire, api, model)` per request; it stores no chosen route.** One vLLM server speaking chat, responses and an Anthropic format would otherwise need two rows, two connections and the same key entered twice. Bindings rely on one resolved tuple; the pin is the existing `connection.api` override.
4. **The row holds the server-level features; each route entry holds its wire, dialect and api features.** `detectServer`, `modelInfoApi`, `sleep`, `tokenizeApi` and `rerankPath` describe the server and set the mirror key. `prefill`, `betaChatPath`, `responsesReasoningStream`, `reasoningKeys`, `thinkingOff`, `samplerKeys` and `pricing` describe how one wire spells a request.
5. **Detection states facts, never routes.** The route list and task ceiling come from the registered row; no probe knows a server's protocols, and a resolve-time guess once refused a saved connection.
6. **The cross-route stage is generation-only and whitelisted.** Embedding capability is hashed into the persisted generation id, so a copied value or an estimation mark would move a live vector space; rerank owns no generation; `dtype` and `onnx` are deployment data. Generation may copy `contextTrained` (never the synthesized or served window), the maximum input, an output cap only from a model-level source (never a router's `top_provider`), and input modalities. It writes neither the window nor modalities onto an `auth: endpoint` row, whose window is whatever that deployment serves. An output modality is never copied, because a copied `image` would claim generation the direct route may not serve.
7. **A user's model change may move a space; nothing else may.** `EmbedSpaceChangePreview` and `reindexNeedsConfirm` warn and name what re-indexes. 4655 stopped hashing estimation marks, so stored ids re-derive once at boot with no legacy path (4659, live); after it, no copied value, mark or cold mirror may move the hash, and the canonical model key never enters `connectionFingerprint`, `embedSpaceOf` or the space tag.
8. **One source, below `curated`.** The persisted `catalog:openrouter` snapshot is the only source, so the stage ranks nothing. A vendor cite outranks a router's statement; the stage stands in only where both the route and the curated patterns are silent.
9. **Planner at the top, sender below.** `structured/` is the exemplar: pure, candidates or every reason, backends spell nothing. A backend that spells a shape is the defect; so is a per-provider operation. Only axes with a send-side spelling get a planner — limits and price are data, token counting is a planner because the mechanism is the route's (4686).
10. **The record is the source; the value shape is a projection, and a leaf is a KEY, never a string.** Nowhere is a leaf named by a dotted path — the general law is type law 8 in `docs/law/Spine-TypeScript-and-Patterns.md`, and this is its first application. The record mirrors the capability's nesting with a fact at each leaf, so the projection is derived and nothing has to be named; its exact shape is below. Three riders:
    Three riders bind it, and each has its reason in `inference-model-facts-detail.md`: **the statable-leaf whitelist is the patch schema** (a `Pick` or a second list would be a rival to it, and the generation patch is a strip document, so "it refuses an undeclared leaf" is true for `declared` and false for a generation override); **a fact carries every attempt**, because the eleven resolver stages are not the six evidence tiers and collapsing an attempt to a tier would drop five sources and the catalog-miss note silently, and an attempt carries its own guess as the `estimated` outcome, because one source can state the same leaf as a fact or as a guess: the advertised tier states a server's `contextLength` window and guesses its `contextFloor` one (`capability/sources/advertised/openai-compat.ts`), and OpenRouter's tier states a listed input or guesses `text` (`capability/sources/advertised/openrouter.ts`); and **two tests are the enforcement**, because a type can be believable and still wrong — a runtime walk over the zod leaves and a mutual-assignability type test.
    The **ten** mark leaves die with the record, and the five post-fold passes go with them, each a derived fact the fold could not keep. Both lists are in `inference-model-facts-detail.md`.
11. **Discovery writes facts, never routes, and never invents a limit.** Per-row decode, a persisted snapshot, no fabricated cap. Two invented answers for a missing limit were found elsewhere (a large default for a config-declared model, zero read as infinity), and our own advertised tier invented an output cap (4642); all three are one defect.
12. **Price is route-owned.** A router's rate on a direct turn is another vendor's bill, and the route price shape is `tokenPricingSchema` inside `features`. Context tiers are a property of that route price: several vendors charge more for the whole request once a prompt passes a threshold. The same schema is the stored parser for `message_variants.cost_details.pricing` and the client's editable price leaves, so a tier is a stored-parser and client change (4638 checks whether any shipped route tiers).
13. **The leaf set is fixed before the record maps it, with one stated exemption.** Any shape that adds, removes or reshapes a leaf lands before 4667 — 4660, 4661, 4662, 4663, 4675, 4682 and 4686 are that work, five of them things this plan found half-built. The exemption is the record's own ten marks: they die *with* the record, because a tier replaces them and the limit-source accessors cannot answer without it.
14. **Cut over; never stage.** The work order is sequencing, not permission to leave anything half-built: no compatibility layer, no `@deprecated` alias, no second reader of one fact, no flag that flips a shape, no `TODO` standing in for the second half. **A wide mechanical edit is a codemod, not an alias** — `tooling/src/codemods/<name>/` with fixtures, run through `pnpm codemod`; `move-module-files` for a planned move, `rewrite-import-specifiers` for an exact map. Data outside the repo is converted where it enters. The procedure's four binding rules — assert mode, the census is the proof, close the loop at zero, hand-edit only where files differ in judgment — are in `.claude/skills/codemod/SKILL.md`.
15. **Build beside, swap whole.** In place, this spans dozens of sessions and leaves a half-built package in the live path. The new package is built whole, consumes the same contracts, and has no production consumer until the swap; parity is measured by a harness; the swap is one commit and deletes the old package in it. **The exemption from decision 14 is stated, because it exists**: the second package's gate rows and the parity harness exist only for the build and are repointed or deleted at the swap; a stage after it that still needs them means the swap was incomplete. **What the isolation does not cover**: a contracts change that reshapes a leaf or widens a union breaks the live package the moment it lands, because the old package reads that same contract. So the ported package projects **today's** `Capability`, marks included, until the swap. **The package's internals are isolated; its contract is not.**
16. **Nobody uses this yet.** **A red tree between commits is allowed; a red tree at push is not** — a stage is measured by what it leaves at a push boundary. **Throwaway work is worse than a red window**, but **a user-visible bug is not a tidy-up**: a P2 a user can see lands in place, in the package that serves it, so the tree is correct at the push boundary and not merely after the swap. **The freeze is on pushing, not on fixing**: nothing is pushed until the buddy work and this plan are complete. **Stored dev rows are not a compatibility obligation** — a reshape may convert them in the swap's migration or discard them, and the migration is still written and run because CI boots the schema from the migrations.
17. **One provider SDK for OpenRouter, not two.** OpenRouter runs on the `openai-compat` wire with `dialect: "openrouter"` (`builtin-providers.ts:23-26`); the body shaping is already ours and `createOpenRouter` is called only to attach two headers and a base URL (`openai-compat/model.ts:235-246`). So `@openrouter/ai-sdk-provider` is dropped **when parity holds**, and parity is narrow and testable: the referer and title headers, the fetch wrapper, and any OR-only routing field. `ai` stays for the middleware seam. The port keeps the provider until the case passes, then removes the package and its manifest line in the same commit.
18. **No frame may be swallowed.** The SDK's stream union is not exhaustive over what vendors send, and the repository already paid for this once: DeepSeek streams `response.reasoning_text.delta/done`, content-index-addressed, which `@ai-sdk/openai`'s catch-all turns into `unknown_chunk` and ignores, so the reasoning vanishes with no error and no deltas. **A wire that receives something it cannot model never drops it in silence, and never fails a turn the user can still be given.** Three verdicts, by what the unread thing can hold:

- **Mapped**: a table row says what it is and where it goes.
- **Witnessed**: an unknown extra field on a frame we otherwise read, or an unknown frame or item type, is passed over with a warning whose payload names the key and the route. It is logged once per route and key, and the wire capture holds the bytes. The turn goes on. A vendor adding a field must never break a route.
- **Refused**: the turn fails naming the frame and the route when the unread thing is the answer. That covers a turn that ends with no content after an unmodelled frame or item arrived, and a frame whose channel the fold recognises but whose terminal it never sees.

A new vendor spelling becomes a table row once a witness shows it.

## Shape

The layers, and what each may know: a server row states the routes it speaks, a route key names one endpoint, a fact per leaf carries its own attempts, the projection is what every consumer reads, a planner per axis proposes, the selector composes, and the backend sends a plan it did not invent.

```
SERVER      provider row: baseUrl · auth · catalog · ONE key
serverFeatures: detectServer · modelInfoApi · sleep · tokenizeApi · rerankPath
route entries: [{ wire, dialect, apis, serves?, apiFeatures }]
│
ROUTE KEY   (provider, wire, api, nativeChat, samplerEnvelope) — what the endpoint DOES
│
FACTS       per leaf, per kind: { value, attempts }
each attempt { source, step, value, outcome, won } — the resolver's own stages,
not the evidence ladder; one entry per leaf, never a nested patch and
never a separate *Estimated boolean
│
RESOLVED    valuesOf(facts) — the value shape every consumer reads — plus every attempt
│
PLANNERS    one per axis with a send-side spelling: candidate spellings, or every named reason
│
SELECTOR    compose per route entry; the first route in provider order that yields a plan;
pin overrides; a refusal names the collision
│
BACKEND     sends the plan; spells nothing of its own
```

## The record's exact shape

The record mirrors the capability's nesting with a fact at every leaf: `{ outcome: "stated", value, attempts } | { outcome: "absent", attempts }`, an attempt being `{source, step, value, outcome, won}` in the order it was tried, its outcome `stated`, `estimated`, `catalog-miss` or `absent`, absence a union outcome rather than a missing key. A derivation stage is a source; one total `Record` over the sources names them. Each of the ten marks reads the winning attempt of the leaf it marks. Granularity is **semantics, not shape**, so it cannot be derived from the type: `LEAF_GRANULARITY` declares it once in contracts, keyed by **tuples typed against the block**, and the fold, the record, the explainer and the client's editor rows all read it. A key no row names is one atomic fact, so the required blocks whose fields are each a fact (`reasoning`, `output` and `context`) carry `perCell` rows beside `turns`. The table is in `packages/contracts/src/inference/capability/granularity.ts`.

The recursive `Facts<B>`/`Values<B>` pair **does not round-trip**. Compiled against `GenerationCapability` with the repo's flags it loses the source's optionality in both directions, so the declared retreat is **one small projection per block**, each proved by its own `.test-d.ts` — ten short types instead of one clever one, and a new leaf still fails `tsc` until the projection names it. The probe's three wrong claims, the stop-set's three behaviours, the four consequences that are not obvious and the enforcement that catches a wrong recursion are in `inference-model-facts-detail.md`.

## Rigor: what every axis gets

Every axis gets the same four things, or a stated reason it does not need them: **capability shape · planner or builder · request spelling · reply normalisation.** The old package's gap is that the discipline only reached the axes that already had a planner. Which axes have which is the planner table below; the axes with none are the work.

**Errors, warnings and logs are one vocabulary.** A provider's prose never reaches a user; the **kind** does. `PROVIDER_ERROR_KINDS` is a closed tuple of thirteen (`contract/errors.ts:24`) and already crosses into the app — the tRPC mapping, subscriptions, the credential revoke path, the buddy loop. `WARNING_CODE` is the same idea one notch quieter: a closed enum whose detailed members carry their own payload (`inference/warnings.ts:92,135,143-146`), so a dropped sampler knob names the knob, the partial value and the cause. Three rules follow: **an error refuses and names its kind**, which is the code the client maps to copy and the retry and credential guard act on, never a string a user will see; **a warning means the request went**, states the deviation with its payload, and never reads as a refusal; and **a log carries the kind, the route key and the turn id**, with the provider's own words going to the capture (4693) scrubbed by value. The one deliberate exception is context overflow, where a 400's only signal is prose — a named parse in `error-classify.ts:107-152`, not a pattern to copy.

**An area that grows a second verb splits.** `resolve/` is twelve files after the fold and carries one verb — "what does this task resolve to" — which is fine. `funnel/` at six files with no direction is exactly what this rebuild undoes. `plan/` is exempt by construction and `backends/` is exempt by wire.

**Effort is per request; nothing is frozen.** The prefix caches we use are keyed on prompt content, and effort is a request parameter that never enters the prompt, so freezing a conversation's effort would only make the product lie. What can move a prefix is the **reasoning replay**, already a per-route fact (`generation.reasoning.replay`) belonging to the planner. If a shipped route is later measured to include effort in its cache key, `features.effort` gains that fact and the planner defers the change to the next turn boundary. The argument against freezing is in `inference-model-facts-detail.md`.

## What a planner is, and what compose does

A planner is **pure**, takes the resolved connection, and returns **its candidate spellings for this route, or every named reason it cannot**. It reads only the folded capability and features, puts every wire difference in a `Record<Wire, …>` so a new wire fails `tsc`, and the backend **emits the plan and spells nothing**. **Three real planners exist** — `planStructuredFor`, `explicitCachePlan` with `automaticCachePlan`, and `createImageNormalizer` — **seven more are named** (tools, reasoning, turns, sampling, media, tokens, and compose itself), and two things stay exactly as they are: `effectiveKnobReadings` is a knob stage that refuses nothing, and `effortWordOf` is a read-back that proves a backend emitted what the planner chose. The full inventory, file by file with its destination, is in `inference-model-facts-detail.md`.

**`plan/compose.ts` is the new piece, and without it "one planner per axis" is a fiction.** A turn can need tools *and* a schema *and* a reasoning level at once, and each planner reasons as if it were alone. Today the only cross-axis link is `requiresReasoningOff`, and it lives in a backend. **Order-independence is the requirement, because a fixed order is a policy nobody can read**: if reasoning runs first, its answer is something tools can only override, and the outcome is decided by who ran first rather than by a ruling.

So the contract is **candidates, not decisions**, and compose chooses:

1. **Each planner returns its candidate spellings**, each tagged as what the ask demanded or a fallback — reasoning `[high, medium, low, none]`, tools `[forced choice, auto]`, structured `[native schema, tool carrier]`. A spelling the route cannot carry is a named refusal, the same rule as today.
2. **Compose enumerates the combinations.** Seven axes at one to four options each is a small product; brute force is cheap and fully deterministic, so there is no solver and no ordering rule.
3. **The conflict table filters illegal combinations**, each row naming the axes it covers — "forced tool choice × effort: none on chat-completions" — as data, so a new wire or axis fails `tsc`.
4. **Pick the best survivor**: every hard requirement holds, then the soft preferences maximise one fixed priority list, ties breaking deterministically by option order.
5. **Nothing surviving is a refusal naming the collision** — "structured × prefill: this route cannot do both" — not one generic sentence.
6. **The selector is the same loop one level up.** Compose runs per route entry and the first route in provider order that yields a plan wins, so route choice and axis choice are one search over route × axes and the selector is not a second decision procedure.

Two things fall out for free: **every fallback becomes a visible warning with a payload**, because the chosen combination diffs against the requested one ("reasoning high → low: a forced tool choice required it") — the witness rule applied to the axis layer; and **property 4 becomes trivially checkable** by enumerating the product instead of sampling a space whose edges nobody can see.

**Not built:** a generic multiplexer, a planner registry or a constraint solver. A runtime registry would also kill the "new axis fails `tsc`" property, so axes stay a closed `as const` tuple with a `Record` of planners.

**Typing and testability are build rules, not style**, and three of them bind every file: **a key is branded or structured and never a string** (`ModelId` for the model, a structured record of branded members for the route, a key tuple typed against its block for every leaf); **the seam injects what a test must control** (`fetch`, `now`, `ids` and the stream source, with `finiteReplies` refusing past the end and refusing a leftover reply); and **a change should be one edit** — every wire difference is a table row, every axis one file, every leaf one entry, so a change needing two files in two areas has one of them in the wrong place. The full statements, including the gates that forbid the alternatives, are in `inference-model-facts-detail.md`.

## Where a lane will shortcut, and the bar that stops it

A lane optimises for "done". Every bar below is written so the cheap reading fails a check rather than a review.

| the cheap reading | the bar that catches it |
| - | - |
| "it compiles, so it's complete" | each stage names its own artefact — a passing case, a count, a diff — and that artefact is the completion claim |
| a gate row added, nothing proving it applies | **negative control**: remove the row, watch the gate stop seeing the package, put it back. That is the acceptance for 4683 |
| a parity harness that compares shapes | compare **captured wire bodies and resolved values** over a **declared matrix**, driven by the conformance fixtures that already exist; every difference is fixed or listed with a reason |
| a property that cannot fail | every property fails on a **planted break** before it lands, and no surface is covered only by a property |
| one-way assignability for the record | mutual assignability **plus** one assertion per granularity class **plus** the runtime leaf walk |
| a rule "on" with a baseline | the rule is on and the count is zero in the same commit; a baseline is a refusal, not a number |
| `@deprecated`, `TODO`, or an alias "for now" | the stage's done includes the search: `@deprecated`, `TODO`, `FIXME`, `as ` where a cast would be, and a second reader of the same fact — all empty |
| patching the old package to keep it green | the freeze covers **tidy-ups**: no commit after stage 0 restructures `packages/inference/` for its own sake. A **user-visible P2** may still land there (4694, 4688, 4691, 4692), and so may a change whose readers are only the package being deleted. Every such landing states which exemption it is using |
| a feature sneaking into the port | the port's **contracts diff is empty**; a shape change there belongs to another stage |
| a string route key "for simplicity" | the key is branded or structured; a concatenated string fails a named case |
| logging a deviation and continuing | a deviation is a **warning with a payload** or a refusal; a silent log is a defect |
| a case dropped wherever it fits | mirror path, correct suffix, and the presence rule per module — all three, not any one |

## Parity is a regression net, not an oracle

A harness that compares old against new proves we **lost nothing**. It proves nothing about whether the old one was right, and it will happily certify a bug twice. Three columns, not two:

| column | where it comes from | what it settles |
| - | - | - |
| **old** | the package being replaced | the behaviour we are leaving |
| **new** | the rebuilt package | the behaviour we are adopting |
| **expected** | a primary source — the vendor's documented field, the SDK's own type or behaviour, or a live observation recorded with its date | what the route *should* say |

Where an `expected` value exists, it wins: both implementations are asserted against it. Where no primary source exists, the case says **"parity only, unverified"** rather than inventing an expectation — a made-up oracle is worse than none, because it launders a guess into a certified fact.

**The divergence register is the deliverable**, and it is how we find what we got wrong without knowing: every defect this plan already suspects becomes a fixture whose *expected* value is the correct one, and the case asserts that **old differs and new matches**. The register — seven fixtures, from the `json_object`-only route that cannot hold a schema to the route that states 8 of the 33 sampler knobs — is in `inference-model-facts-detail.md`. If parity **passes** on any of them, the rebuild inherited the bug and the case is wrong; that is the check that stops a faithful copy of a mistake from being certified as complete.

## Work order

The order below is the one the code allows, and it is not the obvious one. Three facts force it: **a push may not be red, but a commit may** (decision 16), so a stage is judged by its push boundary; **a contracts change that reshapes a leaf or widens a union breaks whichever package reads it immediately**, so such a change lands with the swap and the old package is red until it is deleted; and **the build-beside isolates the package, not the contract**.

0. **The leaf-set fixes, in place, on the live package** (4660, 4661, 4662, 4663, 4675, the capability half of 4682, 4686). They are live defects, and fixing them first means the port carries **one definition** rather than a ported one that is then reshaped. Each carries its readers and the stored-shape conversion the schema needs — 4660 above all, because the client writes `structured: true` into `declared` and `declaredCapabilitySchema` derives from the same block. That conversion is correctness, not a compatibility promise: there are no users to keep working, but the schema still has to parse what the client writes.
   0b. **`0046`** (4673) — landed, with the rehash and the install/activation conversion its `done` names.
   0c. **The route that carries tools** (4672, then one line of `selectRoute`) — in place. The row declares `responses` and the cells state tools there; the `auto` branch filters its candidates through `requirementMet` before taking the first route serving the kind, which is the predicate that already exists used one step earlier, not a second decision procedure. That is enough for the buddy to work on a 6.2 model. **4641 does not land here**: the real selector is compose run per route entry, and a selector written twice is the thing decision 14 bans — 4641 replaces this branch later, with the same predicate plus the planners.
1. **The scaffold, gates before files** (4683) — one commit adds the second package to **every** rule that names packages by hand, at the strictest setting and with **no exemption inherited from the old package**, while the tree is still empty. It carries 4681's rows; that item stays open for the classification test its `done` also asks for, which the scaffold did not land. The named lint lists, cake rows, mirror rows and manifest are in `inference-model-facts-detail.md`.
2. **Parity first** (4684) — the harness before the port, so every area is compared as it lands rather than after everything has moved.
3. **The port, one leg per area** — the floor and the shared backend layers (`plan`, `wire`, `v4`, `http`), then `roles`, then backends wire by wire (`agent-sdk`, the six loose root modules into it, `anthropic-messages`, `google`, `openai-compat`, `http`, `local-light`, `v4`, `wire`), then `catalog`, `capability`, `roles`, `resolve` with `funnel` folded in, `structured` becoming `plan`, `registry` becoming `backends/dispatch.ts`. **No new features in this stage.** **One deliberate non-merge**: the port keeps `contract/chat.ts`'s prompt model, because adopting the SDK type mid-build reaches six server files or needs a shim, and either breaks a condition of this stage. **And one rule protects the board**: every open inference item that names a file this stage ports is fixed in it or re-pointed to the file's new home before the leg is called done. Both are expanded in `inference-model-facts-detail.md`.
4. **Identity** (4666) — inside the new package.
5. **The record, internal** (4667) — the record and its two tests. The marks are **derived from the attempts**, so the new package still projects today's `Capability` including the mark fields, and parity continues to hold. Nothing about the record crosses the door yet.
6. **The cross-route stage** (4668) — `sibling-route` is added to the tuple **inside the new package** until the swap; adding it in contracts now would widen the live package's `FoldTier` and stop it compiling.
7. **Planners** (4669), then the two axes that never had one — the token count (4686's planner half) and image generation (4682's planner half).
8. **Space-fact selection** (4676) — beside the leaf set, possible once the record exists.
9. **Discovery polish** (4671) and **price** (4638) as a recorded audit unless the price sheets say otherwise.
10. **Residuals** (4653, 4654, 4658).
11. **The swap** (4685), and with it the work that cannot land anywhere else: the mark deletion and the eight server readers that name a mark, `factsSchema` on the wire, the client's typed leaf keys (4677) and the rows reading a leaf's source (4674), and explain (4670). Everything else that crosses the contract lands **earlier, in place, with its readers** — 4672 at stage 0c, the leaf shapes at stage 0 — because a swap that also carries half the plan is the big-bang this design exists to avoid. What genuinely stays is the half whose only consumer is the record. **The new package's internals are isolated; a contract change lands where its readers are.**
12. **After the swap** — the parity harness's fate (deleted, or kept only where its fixtures document a shape), and nothing else; a stage that still needs a row for the old package means the swap was incomplete.

## Stored data and upgrade

Five stored shapes move or must not move, and the reasoning behind each — including why the plugin manifest has one conversion and is not rewritten, the embedding fields that may not gain the model key, and what the record actually changes — is in `inference-model-facts-detail.md`. The rulings:

- **`provider_rows` stores `routes` as one JSON document** and drops `wire`, `dialect`, `apis`, `serves` and their checks (4651). Every stored row rehashes at boot, so the migration's stale definition hashes repair themselves.
- **The flat spelling has one conversion**, `providerDefSchema` and the `splitEndpointFeatures` it runs, and install, activation, every stored-manifest read and the stored-row read all go through it. The migration holds no copy of the feature key sets: it copies a flat row's whole block onto the row and its route, each level's strip-mode parse keeps its own leaves, and the boot rehash rewrites the row canonical. An empty level is absent on both spellings, so the stored row hashes equal to its manifest's parse.
- **`plugins.manifest` keeps the flat form it was stored in.** Activation re-parses the bundle bytes (`parseInstalledBundle`), and every read of the column parses through `storedPluginManifestSchema`, so no reader sees the flat form unconverted and no hash is taken from the stored manifest.
- **`user_connections.declared` and `prompt_cache` keep their shapes**; new leaves are additive and no user row is rewritten for the record.
- **`connection.model` is in `EMBED_SPACE_FIELDS`, and the model key may not change the string** that enters `connectionFingerprint`, `embedSpaceOf` or the space tag. The re-derive in flight is 4655's; nothing here may cause a second one.
- **Catalog snapshots keep `aliasOf`**; the raw `canonical_slug` is not a column.

The value leaves do not move. What changes is the fold and its post-pass set, the mark-reading accessors, and every site that mentions one of the **ten** marks — and because `capabilitySchema` reaches the client through the strict `resolvedConnectionViewSchema` output parser, the marks leaving and the client read that follows them land in the same release. The expensive change is not the record: it is the identity (4666), seven spellings across sixty-four sites, with `connection.model` inside the embedding fingerprint.

## Coupled sites

Outside its own package, so a change here never lands alone:

- **`docs/plans/buddy/design.md`** — the buddy is the case that proves 4672 and 4641; its model role needs a route that carries tools.
- **`docs/adr/0015-every-importable-module-directory-module.md`** — amended for the `plan/` grouping and for naming the temporary package.
- **`docs/law/Spine-TypeScript-and-Patterns.md`** — type law 8 (a location is derived from the shape) is this plan's rule, promoted.
- **`docs/law/Team-*/Tier-3b-Providers.md`** — the provider tier doc owns the vendor facts the rows cite.
- **`docs/law/inference-model-facts-detail.md`** — the detail this plan cites at the point of use; it changes in the same commit as any ruling it serves.
- **`docs/law/ai-sdk-surface.md`** — the SDK surface ledger this plan reads; 4690 corrects it.
- **`tests/support/README.md`** and **`docs/law/Spine-Testing.md`** — the testkit doors and the law every case here follows.
- **`tooling/src/mutation-run/lib/targets.ts`**, **`vitest.stryker.config.ts`**, **`knip.ts`**, **`.dependency-cruiser.ts`**, **`eslint.config.ts`** — the gates that name packages and files by hand.

## Rejected

Adopting models.dev at runtime (a third-party read-time dependency, one trust tier, no vendor cite, its own documented default leak). A per-model curated row — a row per generation goes stale, cannot be discovered from the provider, and is the onesie-twosie the family patterns replace; curated rows describe a *family or a route*. A connection that stores a chosen route. A third capability level per router upstream. A probe that decides protocols. A `Pick` as the whitelist. A per-leaf switch inside the projection or the explainer. Per-provider code in a builder. Invented limits in either direction. Copying a value or a mark into a hashed embedding field with no user action. Service tiers, video generation, realtime and transcription until a surface can consume them. A named-resource cache action for direct Google, whose reference half is built and validated (`backends/google/options.ts:14-35`) while the missing half is a remote resource lifecycle with a TTL and a storage bill. A compatibility layer or alias for the record, a `Capability` v2, or a dual write. A second package that outlives the swap.

**The one exception**: `audio` and `file` attachments are pending work, because 4114 asks for that surface. Nothing else joins them without a named consumer.

Five questions, closed, whose answers live where they are used: a router-upstream pin (no connection exposes one and this plan adds none), effort freezing to protect a cache prefix (not done — the replay mode is the fact that can move a prefix), `n` and logprobs (not carried until a surface asks), the string rule's home (type law 8, beside the variant half), and ADR 0015's phantom layout gate (amended, not built). Each answer, with its reason, is in `inference-model-facts-detail.md`.

## Test plan

Both instruments carry a hand-maintained registration, so deciding now is the difference between them covering the new package and silently skipping it.

- **Property tests (`fast-check`)** — six suites use them today and the arbitraries live in `tests/support/node/arbitraries/{kit,server,buddy}.ts`. **There is no inference module**, so the scaffold's gate commit adds `arbitraries/inference.ts`, under the law's shape (one module per package, the pinned seed, every property failing on a planted break before it lands). Five properties earn their place, because each covers a space a table cannot: **identity is idempotent and canonical**, with the negative half — a `-free` variant never colliding with its paid model — being the valuable one; **the projection round-trips at runtime**, from a generated capability whose value *is* the expected one; **explain covers every leaf**, exactly one fact per schema leaf and none for something the declaration does not name; **compose is complete and enumerable**, walking the whole product with a plan or a named refusal for every combination; and **the count is monotone and labelled**. Each statement, and why a generated expectation does not trip `no-subject-derived-expected`, is in `inference-model-facts-detail.md`.
- **Mutation (`pnpm test:mutation`)** — `vitest.stryker.config.ts` already refuses an unclassified project at config load, so a new test tree is classified for free. What is not automatic is the target list: `tooling/src/mutation-run/lib/targets.ts` names files by path with a reason. **A target is added in the same landing as the file it names, and its score is reported in that landing's report** — never a batch at the end. The port repoints `resolve-task.ts` if it renames it and adds the floor as each floor file lands: `capability/synthesize.ts`, `capability/record.ts`, `plan/compose.ts`, the identity fold. It does **not** add the backends, where a fetch wrapper or an SDK adapter is mostly equivalent mutants. Only killed mutants count.

**What the law requires, because it decides where each case lives.** Kinds are suffixes and the suffix owns the compiler world (`tooling/src/floor/testing/test-kinds.ts`): `.test.ts` Node unit, `.int.test.ts` Node integration, `.contract.test.ts` Node contract, `.test-d.ts` Node type-only **compiled by `pnpm typecheck` and never run**, `.dom.test.ts` DOM declarations without a DOM runtime, `.ct.tsx` rendered. A test sits in the directory that mirrors the source it covers and its filename names the behaviour; one feature suite beats a file per module. Every module with an emitted export needs a unit, integration or contract case, and the parity harness is not a substitute. Determinism is a correctness property: the frozen clock and seeded ids, never `Date.now`, `Math.random` or an unseeded `typeid`. An absence assertion needs a positive control in the same wiring. An expected value may not be produced by the subject under test (`orb/no-subject-derived-expected`), which is what makes a differential harness legal and a copied oracle illegal. `expect.requireAssertions` is on.

The cases the work order assumes — eleven of them, from a router-stated fact resolving after a cold restart to the differential harness comparing captured bodies over a stated matrix — are in `inference-model-facts-detail.md`, each under the item whose `done` owns it.

A module lands **with** its mirrored case, or the package is already behind the presence rule, and the first module sets the mirror — so the scaffold names the test tree in the same gate commit as the lint rows.
