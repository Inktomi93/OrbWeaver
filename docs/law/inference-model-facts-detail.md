---
kind: law
status: active
updated: 2026-12-08
---

# Inference model facts: the shapes, the record, the axes and the boundary

What the inference package is for and where it ends. This doc is the one home of the package's goal, its standards, its boundary and the typed shapes that build them, followed by the fact record, the per-axis planners and the package layout. `docs/law/Tier-3b-Providers.md` holds the axes, dispatch, resolution and the invariants. "Decisions" below gives the reason behind each shape, and "Settled questions" lists what was rejected.

## What is inference, and what is not

### The goal

The compiler does the work. Code never branches on a vendor, server, wire or api name: it reads a fact, and a new member of any union fails `tsc` at every table that handles it. A true Custom OpenAI-compatible endpoint is fully user-declared: the user states its routes, its server type, its samplers and its parameters, and no code asks which server it is.

A fact about a model is stated once and read by every route that serves it, with its source shown. A route states only what differs about that route. A provider is data, a protocol is a table row, and an axis with a send-side spelling is a pure planner that proposes the spellings a route can carry. The next provider, model, route or axis is a data change, never a new branch.

Every stated thing has a witness: carried, or refused by name. Every reported thing has a reader. A system that cannot tell "not asked for" from "asked for and lost" renders the second as the first. So the record keeps every attempt, a refusal carries its kind, an unmodelled frame warns (standard 6), the SDK's warnings are forwarded, and a capability leaf with no reader is deleted instead of kept as a promise.

### The standards

1. **Every seam has one contract and one total `Record` keyed by a union.** Examples: `BACKEND_DEFS` and `WIRE_DIAGNOSTICS` by wire, `TASK_METHOD` by task, the route-address tables by api and by wire, `NATIVE_CHAT_DEFS` by native chat api, `SAMPLER_MEANINGS` by knob, `PROTOCOL_DEFAULT_FEATURES` by api. A switch or an if-chain over a union ends in a `never` check, never in an `else` that absorbs the next member. A `Partial<Record>` is not a total table.
2. **Code reads facts, never names.** `docs/law/Tier-3b-Providers.md` §11, invariant 14, states the rule and its checker.
3. **An unknown server gets the protocol standard, never one server's defaults.** `PROTOCOL_DEFAULT_FEATURES` (`packages/contracts/src/inference/features.ts`) is the feature fold's lowest layer. `customEndpointRows` (`packages/inference/src/capability/sources/curated/local-servers.ts`) give a Custom row, and an authored row on the `openai-compat` wire, the OpenAI chat standard sampler set. A named server's extras arrive only through its own row, a server-type pick or detection.
4. **The connection says what the server can do; the preset says what the user wants.** A setting belongs to the connection when it is the same for every preset on that server, and to the preset when the user would change it between presets on one server. The planner clamps every preset number to the connection's limit (`clampRange` in `packages/inference/src/plan/reasoning.ts`). A connection fact edited from the preset screen is saved on the connection and labelled with its name, never stored in the preset.
5. **On a true Custom row the user's declaration wins, and curated rows only pre-fill.** `declared` is the top evidence tier (`docs/law/Tier-3b-Providers.md` §8). A server-type pick borrows a built-in row's routes and features, and the connection's own statements fold over them. On a row that declares its turns, a shipped row's turn cells only suggest (`declaresTurns` in `packages/contracts/src/inference/providers.ts`). One exception is the served window: on a route whose native chat sends no window (`sendsWindow` false in `NATIVE_CHAT_DEFS`), a window the server states beats the declared one, and the server's default floor stays a lower bound that a declared window beats (`servedWindowOf` in `packages/inference/src/resolve/fact-fold.ts`).
6. **An unknown field or frame warns and never breaks a turn.** A wire gives everything it receives one of three verdicts. Mapped: a table row says what it is and where it goes. Witnessed: an unknown extra field on a frame the wire reads, or an unknown frame or item type, is passed over with an `unmodelled_wire_field` warning naming the key and the route (`WARNING_CODE` in `packages/contracts/src/inference/warnings.ts`, raised by `packages/inference/src/backends/wire/unmodelled-witness.ts`), logged once per route and key, and the wire capture holds the bytes. Refused: the turn fails naming the frame and the route only when the unread thing is the answer, such as a turn that ends with no content after an unmodelled frame. A new vendor spelling becomes a table row once a warning shows it.
7. **A closed vocabulary is declared once.** It is one `as const` tuple, and its union types every list, set, prefix and table over it. A second schema, id list or option shape is derived from the first (`z.infer`, `.extend`, `.pick`, a mapped type), never re-listed, so a new member cannot reach one copy and miss the other.
8. **A key is spelled once.** A request body key, a span or log event name, an env name or a label separator lives in one constant, and every writer and reader imports it. A built-in provider id is a constant or a literal typed by `BuiltinProviderId` (`packages/inference/src/capability/sources/rows.ts`), so `tsc` checks it. Narrow the package's own error classes with `instanceof`, never by their `name`.
9. **No silent default.** A value the input does not state is refused or recorded absent, never invented: no `?? 0` score, no fallback device, no fallback permission. A guess is an `estimated` attempt that names itself. A large default for an unstated limit and a zero read as infinity are the same defect.
10. **A rule two backends share is one function.** Each backend calls it and never carries a copy: the 403 rule, the compose ask and the role floor are each one home (see "The shapes, as built").

The connection and preset split, setting by setting:

| Setting | Home |
| - | - |
| Context window and output ceiling; which samplers the server takes; each sampler's hard range, off value, special values, value format and wire name; the suggested slider range; this server's parameter definitions | Connection |
| Context used and reply length; sampler values; this server's parameter values | Preset |

### The boundary

**The test:** inference answers "can this route carry this, and how does it spell it". The domain answers "what should be sent". Everything the domain decides arrives at inference as data; everything inference decides is a fact or a plan. One question settles a borderline case: would a different model change this line? If no, it is not inference's.

**The rule:** a thing moves down toward the data, never up toward the caller. When a move looks natural and the graph forbids it, give the caller a new home; never add an exception for the import.

**History:** chat owns a history's content: which rows exist, what they say, every injection, each speaker name and the posture. Inference never builds a history. It enforces only the route's floor (the role floor step above) and its spelling: how each backend lays rows out on its wire, and how the agent-sdk path splits a history into seed frames and a prompt (D177).

| concept | where it lives | why it is not inference |
| - | - | - |
| turns, as content | `packages/server/src/domain/chat/assembly/` | this decides who speaks and what they say; inference receives an assembled history |
| turns, as capability | `generation.turns` in contracts, `packages/inference/src/plan/turns.ts` and `packages/inference/src/plan/role-floor.ts` | this is what the route accepts (a mid-conversation system row, prefill, a role floor) and the spelling of each is the route's |
| the history fit | `packages/server/src/domain/chat/assembly/history-budget.ts` and `packages/server/src/domain/chat/assembly/budget.ts` | how much to send is the chat domain's policy; inference supplies the numbers and the count (`packages/inference/src/plan/tokens.ts`) |
| tool execution | `packages/server/src/domain/tool-use/` | running a tool and holding an approval is a domain; the tools capability and request are inference's |
| the connection lifecycle | `packages/server/src/domain/connection/` | a user's server, key, bindings, admin rows and boot rehash are app state; inference is handed a resolved connection |
| memory | `packages/server/src/domain/chat/memory/` | digest and recall are features; "memory" never means context compaction |
| the buddy's shell | `packages/workbench/` | a permission-locked child process (D363), server-only, injected through `InferenceDeps` (`packages/inference/src/contract/runtime.ts`) |
| the token estimate | `packages/kit/src/tokens/` | labelled, never billing truth; the count planner is inference's because the mechanism is the route's |
| the preset axis | `packages/contracts/src/preset/` | postures are product settings; a route says whether it honours a knob, never which posture to want |
| plugin authoring | `packages/plugin-sdk/`, `packages/plugin-toolchain/`, `packages/showcase-plugins/`, `packages/default-content/` | authoring and shipped content, not a request |
| the embedding identity hash | `packages/server/src/primitives/embedding-generation/` | the row and the re-derive stay with the database |

A capability function stays in contracts only when the client or contracts itself reads it, because the client may import contracts and nothing above it. `requirementMet`, the limit-source readers and the run rules in `packages/contracts/src/inference/capability/reads.ts` stay there, with the grammar engine in `packages/contracts/src/inference/wire-limits.ts` and `packages/contracts/src/inference/wire-subset.ts`. A function only inference runs lives in `packages/inference/src/` (`packages/inference/src/capability/reads.ts`, `packages/inference/src/plan/reads.ts`, `packages/inference/src/plan/wire-limits.ts`). A function only the server runs lives in the server. `docs/law/Core-0-Architecture-and-Structure.md` states what contracts holds. `packages/kit/src/model-name/` is a display matcher on which nothing routes, resolves or persists, so the model key never folds into it. `packages/inference/src/contract/chat.ts` owns the request's tools and tool choice while `toolsCapabilitySchema` lives in contracts: the client is shown what a route accepts, and only the server builds a request.

### The shapes, as built

- **Backends are typed by wire.** `Backend<W>` (`packages/inference/src/contract/backend.ts`) has exactly the methods `WireMethods[W]` names: the tasks its wire serves (`TASK_METHOD` over `WIRE_DEFS[wire].serves`) and the diagnostics `WIRE_DIAGNOSTICS[wire]` lists. `BackendRegistry` is a mapped type keyed by `Wire`. `runTask` and `backendMethod` in `packages/inference/src/backends/dispatch.ts` look a method up by type, and `MethodOfEvery<W>` lets a dispatch on a union of wires name only a method every member implements.
- **`Resolved<T>` is a union over the wires that serve `T`.** `Resolved<T>` is `ResolvedOn<WiresServing<T>, T>` (`packages/inference/src/contract/resolved.ts`): one `WireAddress` member per wire. `routeAddress` in `packages/inference/src/resolve/route-address.ts` narrows a folded route to its member once, at resolve, through one total table per chat api and one per wire. `baseUrl` is typed by the wire: a string on an HTTP wire, `null` otherwise (`WireBaseUrl` in `packages/contracts/src/inference/wires.ts`).
- **A row with no server URL is refused at resolve.** `routeAddress` throws `NoServerUrlError` for an HTTP route that names no URL. A list read shows the row as unavailable with the `endpoint-unreachable` cause (`packages/inference/src/resolve/availability.ts`), and the capability read answers `no-server-url` (`packages/inference/src/roles/runtime-reads.ts`), so the row never fails a list. *(test-time: `tests/server/domain/connection/verbs/no-server-row-readout.int.test.ts`.)*
- **The role floor step.** `roleFloorTurnOf` in `packages/inference/src/plan/role-floor.ts` makes any transcript history legal for the route's resolved turn facts. It folds a system row the level or the model does not take into user text, inlines each speaker name into its row, and makes a same-role run one turn. Only this step mints the `FlooredHistory` brand (`packages/inference/src/contract/role-floor.ts`). Every transcript backend lays out the history `floorHistoryOf` returns and builds its ask with `composeAskOf` (`packages/inference/src/plan/compose.ts`), so a buddy step, a side generation and a forced round meet the same floor as a chat turn. *(test-time: `tests/inference/plan/role-floor.int.test.ts`.)*
- **Same-role carriage is stated per role.** Each backend states how its converter carries a same-role run as `SameRoleCarriage`, `{ user, assistant }`, each `wire` (the converter groups the rows itself), `parts` (one message of every row's parts) or `text` (the run's text joined). The carriage is a fact of the converter, which no route or server changes.
- **The shared run rules live in contracts.** `sameRoleRuns` and `systemRowFolds` (`packages/contracts/src/inference/capability/reads.ts`) decide which rows form a run and which system rows fold. SHAPE (`packages/server/src/domain/chat/assembly/shape.ts` and `packages/server/src/domain/chat/assembly/role-squash.ts`) and the role floor step both call them, so a history SHAPE built passes the step untouched. *(test-time: `tests/server/domain/chat/engine/role-floor-parity.int.test.ts`.)*
- **Sampler records.** `SAMPLER_MEANINGS` (`packages/contracts/src/inference/capability/generation.ts`) states one meaning per knob: its off value, its special values and the value formats it may take. A route's `samplerSpellings` states how its server spells each meaning. `packages/inference/src/plan/sampling.ts` translates the preset's value into the server's spelling, and the route feature `samplerKeys` names the body key.
- **Body-key owner tables.** `packages/contracts/src/inference/modelled-knobs.ts` names who holds a request body key: the wire (`BELT_OWNED_BODY_KEYS` in `packages/contracts/src/inference/features.ts`), the planner (`PLANNED_BODY_KEYS`), a preset knob under any spelling, or a declared parameter. A declared parameter or a sampler's sent-as name on a key another owner holds is refused (`paramKeyOwner` in `packages/server/src/domain/connection/substrate/modelled-knobs.ts`, `samplerKeyOwner`). The user's custom body stays the one override of a computed field (`docs/law/Tier-3b-Providers.md` §10, item 10).
- **Custom declared fields.** `declaredCapabilitySchema` (`packages/contracts/src/inference/capability/override.ts`) carries `ownRoutes`, the protocols the server answers, which replace the row's routes (`withOwnRoutes`); `serverType`, the built-in endpoint row the user says runs behind the URL, which outranks detection; and `params`, typed parameters beyond the modelled vocabulary, which a turn sends as body fields under the preset's values (`packages/inference/src/plan/server-params.ts`). The server feature `declaredTurns` makes the connection's own turn cells the truth on its row (`declaresTurns` in `packages/contracts/src/inference/providers.ts`).
- **Fix from a refused turn.** A refusal yields a `ServerFactFix` (`packages/contracts/src/inference/server-fact.ts`) only from a structured 4xx: a body's `param` naming a field the request sent, or a classified error spelling (`packages/inference/src/backends/openai-compat/server-refusals.ts`). Every fix tightens what the connection states and none loosens it: it stops a sampler, states that the server takes no `parallel_tool_calls`, or raises the role floor. `connection.applyServerFix` (`packages/server/src/domain/connection/verbs/server-fix.ts`) saves the fix through the ordinary update, and a fix the connection already states writes nothing. *(test-time: `tests/server/domain/connection/verbs/server-fix.int.test.ts`.)*
- **The executor is the one 403 rule.** `judgesTheKey` (`packages/inference/src/backends/http/error-classify.ts`) decides whether a refusal judges the key. A 403 on a route whose `forbiddenIsNotCredentialVerdict` feature is set judges it only with a structured credential code. The executor applies the rule for every task and alone strikes a credential (`packages/inference/src/roles/executor.ts`); a refusal that judges nothing fails in the service's words. The model-list reads apply the same rule. *(test-time: `tests/inference/roles/refusal-strike.int.test.ts`.)*
- **Bounds hold at write doors only.** A schema's read shape parses what is stored. Its write shape adds the bounds a create, update or save meets (`declaredCapabilityWriteSchema`, `declaredParamsWriteSchema` and `declaredParamValuesWriteSchema` in `packages/contracts/src/inference/capability/override.ts`). A tightened bound never fails a stored row: a turn clamps a stored value into its control, else sends the default (`declaredParamValueOf` in `packages/inference/src/plan/override.ts`).

## The record's exact shape

The record mirrors the capability's nesting with a fact at each leaf. Its depth follows the merge, never optionality: an optional block the merge recurses into is recursed into by the record, and a required block the merge treats as one value is one fact. A required leaf is never `absent`, and `tools` has one absence spelling.

Granularity is semantics, not shape, so it cannot be derived from the type. `LEAF_GRANULARITY` in `packages/contracts/src/inference/capability/granularity.ts` declares it once, keyed by tuples typed against the block (type law 8 in `docs/law/Spine-TypeScript-and-Patterns.md`). The fold, the record, the explainer and the client's editor rows all read it. A key no row names is one atomic fact. `sampling` is in no row: a stated set replaces whole. Atomic means one fact; field-merged means one fact whose value merges per field; per-cell and per-member mean each cell or member is a fact, which keeps per-member provenance for `turns` and `input`. That provenance changes behaviour: a guessed turn cell is read by `isTurnEstimated` in `packages/contracts/src/inference/capability/reads.ts`.

A leaf is `{ outcome: "stated", value, attempts } | { outcome: "absent", attempts }`. An attempt is `{ source, step, value, outcome, won }` in the order it was tried, its outcome `stated`, `estimated`, `catalog-miss` or `absent`. A derivation stage is a source, and one total `Record` over `FACT_SOURCES` (`packages/contracts/src/inference/capability/facts.ts`) names them. What a mark says is the winning attempt of the leaf it marks.

**Derive the record with one projection per block, never one generic recursion.** A generic `Facts<B>` mapping with a `Values<B>` projection, compiled with `strict`, `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess`, loses the source's optionality, so neither type is assignable to the other. A projection per block is a mapped type that names its optional keys, and a new leaf fails `tsc` until the projection names it. `kind` is never a fact, so `capability.kind === "generation"` still narrows. `valuesOf` crosses the wire as `capabilitySchema` through the strict `resolvedConnectionViewSchema` output parser, and per-leaf sources cross as `factsSchema`, derived by mapping each leaf through `LEAF_GRANULARITY`.

Assignability alone cannot catch a depth error, because a wrong recursion round-trips perfectly. `tests/inference/capability/record.test-d.ts` asserts mutual assignability per block and one case per granularity class, and `tests/inference/capability/record.test.ts` walks the zod leaves at run time and asserts the record supplies exactly those.

**The statable-leaf whitelist is the patch schema**, not a `Pick` or a second list. `capabilityOverrideSchema` is a strip document for generation, and `declaredCapabilitySchema` is the narrower strict form (`packages/contracts/src/inference/capability/override.ts`). "It refuses an undeclared leaf" is therefore true for `declared` and false for a generation override.

**A fact carries every attempt.** The resolver stages in `FACT_SOURCES` are not the evidence tiers: `endpoint-posture`, `server-tool-choice`, `trained-window`, `served-window` and `route` are stages, not tiers. The client reads the winner and the catalog-miss note off the attempts, so collapsing an attempt to a tier would drop sources and the miss silently.

**No capability block carries a mark leaf.** Whether a limit is guessed or declared reads off the winning attempt of its leaf, through `outputLimitSource`, `contextLimitSource` and `isTurnEstimated` in `packages/contracts/src/inference/capability/reads.ts`, and `isWindowGuessed` in `packages/contracts/src/inference/capability/reads.ts`. The `input-limit` derivation is an attempt inside the fold, and a preset window that replaces a guessed one is a `preset-window` attempt from `windowForPreset`. A stored mark key reads as no key.

## The axes and their planners

Every axis gets the same four things, or a stated reason it does not need them: capability shape, planner, request spelling and reply normalisation. The generic is a default; the specific is a statement. A fact moves up to the model only when it is the same on every route. Sampling, tools, structured output, reasoning, turns, cache and price are the route's.

A planner is pure, reads only the folded capability and the resolved route's features, and returns its candidate spellings for this route or every named reason it cannot. A backend sends the plan and spells nothing of its own: a backend that spells a shape is the defect, and so is a per-provider operation. Only an axis with a send-side spelling gets a planner. Limits and price are data. Token counting is a planner because the mechanism is the route's. A `Record<Wire, …>` holds only what is the same for every server on that wire; a fact that can differ between two servers on one wire or api is a route feature or a curated row.

| axis | planner | role |
| - | - | - |
| sampling | `packages/inference/src/plan/sampling.ts` | where each resolved sampler rides on the route and under which name, and the drop warning for a sampler carried nowhere; the knob stage that picks values is `packages/inference/src/plan/request.ts` |
| tools | `packages/inference/src/plan/tools.ts` | the tool choice offered tools ride under, a forced choice's `auto` fallback, the withdrawal of an uncarried offered set with a warning, and the parallel tool-call switch |
| structured output | `planStructuredFor` in `packages/inference/src/plan/structured.ts`, with `packages/inference/src/plan/target.ts` and `packages/inference/src/plan/reply.ts` | the one carrier the route can take, from its `structuredMode`, its api and its capability, and the reply normaliser |
| reasoning | `packages/inference/src/plan/reasoning.ts` | the reasoning policy and one speller per reasoning channel the route states |
| turns | `packages/inference/src/plan/turns.ts` and `packages/inference/src/plan/role-floor.ts` | how a trailing assistant row and an authored chain of thought ride, and the role floor |
| cache | `resolveCachePolicy` in `packages/inference/src/plan/cache.ts`; placement in `packages/inference/src/backends/wire/cache-control.ts` | the effective `CachePolicy` (`packages/contracts/src/inference/cache-policy.ts`): a prefix action of `none`, `markers` or `automatic-request`, the implicit cache and response replay |
| token count | `planTokenCount` in `packages/inference/src/plan/tokens.ts` | the route's tokenize endpoint where it states one, else the labelled estimate with each cause |
| image generation | `planImageRequest` in `packages/inference/src/plan/media.ts` | the one image request the wire can carry, or every named reason |
| several axes at once | `packages/inference/src/plan/compose.ts` | the one composer: every planner's candidates, the conflict rows, and the first legal combination in `COMPOSE_AXES` order |
| limits, modalities, price | data | the record; price is a route feature (`tokenPricingSchema`) |
| failure | `PROVIDER_ERROR_KINDS` (`packages/inference/src/contract/errors.ts`) and `WARNING_CODE` (`packages/contracts/src/inference/warnings.ts`) | an error refuses and names its kind; a warning means the request went and carries its payload |

`effectiveKnobReadings` (`packages/inference/src/resolve/effective-knobs.ts`) is a knob stage that refuses nothing, and `effortWordOf` (`packages/inference/src/backends/wire/applied-effort.ts`) is a read-back that shows a backend emitted what the planner chose.

**Compose chooses; no planner decides alone.** Each planner returns candidates tagged as demanded or fallback. Compose enumerates the combinations, drops each one a conflict row matches, and keeps the first legal one. Nothing surviving is a refusal naming the collision: a turn no route composes is `uncomposable`, its routes and rows as data (`uncomposableDetail` in `packages/server/src/domain/connection/substrate/uncomposable.ts`). Every fallback is a warning with a payload. The route selector (`packages/inference/src/route/select.ts`) is the same search one level up: compose per offered route, in order. Axes are a closed tuple with a `Record` of planners, never a runtime registry, so a new axis fails `tsc`.

**Route features are the route's facts.** Each `EndpointFeatures` key (`packages/contracts/src/inference/features.ts`) is classed below. A refusal that a model's own API makes on every route that serves it is a model fact. It lives in a capability leaf, read beside the route feature that states the same refusal for a server.

| class | keys | why |
| - | - | - |
| server | `modelInfoApi`, `catalogReader`, `diagnostics`, `detectServer`, `declaredTurns`, `keyCheckPath`, `forbiddenIsNotCredentialVerdict`, `rerankPath`, `rerankRequest`, `sleep`, `concurrency`, `embedBatch`, `requestTimeoutMs`, `responseReplay`, `creditsPath`, `creditsReply`, `errorSpellings`, `upstreamEcho`, `imageEmbedApi`, `documentUpload`, `keepAlive`, `numBatch`, `listGated` | how the server is reached, listed, checked and paced; no model changes them |
| route spelling | `prefill`, `strictJson`, `structuredMode`, `effort`, `outputCapField`, `images`, `nativeChat`, `tokenizeApi`, `responsesReasoningStream`, `reasoningKeys`, `effortMaxLiteral`, `serviceTierStandard`, `samplerKeys`, `samplerAliases`, `samplerOrderSpelling`, `bannedStringsSpelling`, `samplerEnvelope`, `antislop`, `phraseBan`, `thinkingOff`, `reasoningBudgetField`, `toolInputExamples`, `upstreamRouting`, `reasoningChannel`, `samplerCarriage`, `parallelToolControl`, `structuredCarrier`, `toolCarriage`, `reasoningItemReplay`, `providerItemReplay`, `thinkingBudgetAddsToCap`, `outputCapRequired`, `verbosityField`, `mergesExtras`, `contextCompression`, `toolChoiceForms`, `thinkingReads`, `imageSpelling` | the vocabulary and carriage of the route's request; the same model spells them differently on another route |
| route behaviour | `prefillWithTools`, `prefillSuppressesThinking`, `pricing` | what the server does with a request: vLLM's chat template empties a thinking reply under a prefill, and a price is per serving |
| route refusal, measured per route | `forcedToolRefusedByManualThinking`, `prefillRefusedWhileThinking` | the Messages wire refuses both; OpenRouter's chat route answers 200 to both for the same Claude model and runs no thinking (`model-matrix-anthropic.md`, Combinations) |
| route refusal with a model twin | `forcedToolNeedsReasoningOff` (twin `tools.forcedNeedsReasoningOff`), `nativeFormatRefusedByPrefill` (twin `turns.formatRefusedWithPrefill`) | a server states the route key; a model whose own API refuses on every route states the twin, and `ROUTE_FACT_HOLDS` in `packages/inference/src/plan/compose.ts` reads either. OpenRouter's chat route relays Claude's 400 for a prefill beside a response format (same table) |

**The one deliberate prose parse** is context overflow, where a 400's only signal is prose: `overflowsContext` in `packages/inference/src/backends/http/error-classify.ts`, a named parse and not a pattern to copy.

### Witness tables

Where a seam can drop something, the list of what it can state is derived from the type and the verdict is a total `Record`: carried, dropped with the primary source that shows the wire has no channel, or refused. A new field fails the `Exclude` check, a new wire fails the `Record`, and a case per wire walks the table. The tables are `IMAGE_WITNESS` in `packages/inference/src/plan/media.ts`, `packages/inference/src/backends/wire/chat-request-witness.ts` and `packages/inference/src/backends/wire/vendor-metadata-witness.ts`, over the vocabulary in `packages/inference/src/contract/wire-vocabulary.ts`. The check is a case per wire, not a lint rule, because no linter can see that a returned warning was ignored two layers down.

## The package layout and the gates it must satisfy

`createInferenceRuntime(deps)` in `packages/inference/src/index.ts` is the door and the composition root; the file holds re-exports and wiring only. Each area under `packages/inference/src/` has one job:

| area | tier | job |
| - | - | - |
| `roles/` | shell | task-level clients, the executor, the side-gen loop and the mirrors, warms and id-taking reads the root wires |
| `resolve/` | shell | task to resolved connection: the binding fold, coherence, the fact fold, availability and the route address |
| `route/` | shell | the route selector over a connection's offered routes |
| `catalog/` | shell | discovery: server detection, model lists and their readers, the mirror |
| `backends/` | wire | one directory per wire, plus the shared seams `http/`, `wire/` and `language-model/`, and `dispatch.ts` |
| `plan/` | floor | one file per axis, the composer and the request resolver |
| `capability/` | floor | the record, the synthesis, the capability floor, explain and the evidence sources |
| `identity/` | floor | the model key and the route key |
| `contract/` | floor | the types a floor tier needs; a wire's own contract sits in its `backends/<wire>/contract.ts` |

The shell may import the wire and the floor, the wire may import the floor only, and the floor imports kit, contracts and itself. `INFERENCE_TIERS` in `tooling/src/floor/shared-facts/inference-tiers.ts` lists every area, top tier first, with its module shape. `LAYER_DIRECTION` in `.dependency-cruiser.ts` builds one `inference-<area>-below-<area>` rule per area from it. Dep-cruiser rule `inference-area-classified` refuses an import of an inference file outside a listed area and the door, and dep-cruiser rule `no-own-ancestor-door` refuses the door from inside the package. Each module is one door: dep-cruiser rule `inference-sibling-door` refuses an import, relative or aliased, of another module's internals, and dep-cruiser rule `inference-loose-file-sibling-door` applies the same to a file directly under a grouping area. `backends/http/` is the transport floor of the shared seams: `backends/wire/` and `backends/language-model/` import it through its door, and dep-cruiser rule `inference-backends-http-below-wire` refuses any import from it into another backends module. `tests/tooling/native-inference-area-classification.test.ts` fails a directory the table does not list and a listed area the tree no longer holds.

- Policy `package-parent-climb` lets a relative import inside a package's `src` climb one directory; deeper is `#src/` or the module's front door. Policy `package-subpath-crossing` refuses an aliased `#src/` import into anything but a grouping file or an `index.ts`. In inference a relative import obeys the same door: one edge has one verdict, whatever its spelling.
- `plan/` is a grouping area (D15): a caller names the planner it needs, so adding an axis edits no list. A barrel file in `plan/` would become a hand-maintained list of planners.
- `TEST_CONSTANT_HOMES` and `SUBPATH_LEAF_IMPORTERS` in `.dependency-cruiser.ts` are per-file admissions naming paths. A moved file needs its row repointed, a deleted one needs its row deleted, and a row names exactly the symbols its tests import.

## The build rules

**A key is branded or structured; a string is neither.** The model key returns a `ModelId` (`packages/inference/src/identity/model-key.ts`). The route key (`RouteKey` in `packages/contracts/src/inference/route-key.ts`) is a structured record of branded members, so there is nothing to parse and nothing to mis-split. Every leaf is addressed by a key tuple typed against its block. `orb/no-raw-id` and `orb/no-unsafe-cast` refuse an `as` at a boundary.

**The seam carries what a test must control.** `InferenceDeps` injects `fetch`, `now`, `ids` and the stream source, so a real wire runs against a scripted reply plan with no network and no clock. `finiteReplies` (`tests/support/iso/finite-replies.ts`) refuses past the end, refuses a plan with replies left, and rethrows its refusal at disposal. The `CLOCK_SYNTAX` entry in `eslint.config.ts`, `orb/sole-env-reader` and `orb/no-raw-egress` refuse the alternatives.

**A change should be one edit.** A difference shared by every server on a wire is a table row; a difference one server states is a route feature or a curated row; every axis is one file in `plan/`; every leaf is one entry in the record. A change that needs two files in two areas has one of them in the wrong place.

**Mutation targets.** `tooling/src/mutation-run/lib/targets.ts` names files by path with a reason. A landing runs only the targets it touched, and a zero-kill exit is a violation.

**The properties.** Each covers a space a table cannot, and each fails on a planted break:

1. Identity is idempotent and canonical: folding an id twice is folding it once, every dotted, dashed and dated spelling of one model lands on one key, and a `-free` variant or a preview never merges with its paid or GA id (`tests/inference/identity/model-key-properties.test.ts`).
2. The projection round-trips: `valuesOf(restate(floor, source, v))` deep-equals `v` for a generated capability (`tests/inference/capability/record.test.ts`).
3. Explain covers every leaf: the walk yields exactly one fact per schema leaf under `LEAF_GRANULARITY` (`tests/inference/capability/explain.test.ts`).
4. Compose is complete: for every combination of axis candidates, a plan satisfies each stated requirement or the refusal names an unmet axis (`tests/inference/plan/compose.int.test.ts`).
5. The count is monotone and labelled: a longer prompt never counts fewer tokens, and every count names its mechanism (`tests/inference/plan/token-count-properties.int.test.ts`).

The arbitraries are in `tests/support/node/arbitraries/inference.ts`.

**Every planner and backend case runs two servers on one wire and api that state different features, and asserts each gets its own answer.** A matrix over apis alone cannot fail on a fact keyed by api. A mutation target lands in the same change as the file it names.

## Decisions

Each ruling carries its reason, so an author can overturn it knowingly.

- **A fact is model-intrinsic or route-scoped, and the two are never conflated.** The same weights behave differently per protocol: OpenRouter's chat endpoint refuses a thinking-off request its Messages endpoint accepts (`packages/inference/src/capability/sources/measured/openrouter.ts`), and its catalog advertises sampler knobs the upstream strips (`packages/inference/src/capability/sources/advertised/openrouter.ts`). Conflating them leaks both ways.
- **The connection offers its server's routes and resolves exactly one `(wire, api, model)` per request. It stores no chosen route.** One server speaking chat, responses and an Anthropic format would otherwise need several rows, connections and copies of one key. The pin is the `connection.api` override.
- **The row holds the server-level features; each route holds its wire, dialect, path and api features.** `detectServer`, `modelInfoApi`, `catalogReader`, `sleep` and `rerankPath` describe the server and set the mirror key; `serverFeaturesOf` in `packages/contracts/src/inference/providers.ts` is their one reader. `prefill`, `responsesReasoningStream`, `reasoningKeys`, `thinkingOff`, `samplerKeys`, `tokenizeApi`, `toolCarriage` and `pricing` describe how one endpoint spells a request. Two routes of one api differ by `path`, and `auto` offers each in row order. Each api's protocol default (`PROTOCOL_DEFAULT_FEATURES` in `packages/contracts/src/inference/features.ts`) is the fold's lowest layer, and no planner reads it.
- **Detection states facts, never routes.** The route list and task ceiling come from the registered row; no probe knows a server's protocols.
- **Discovery writes facts, never routes, and never invents a limit.** It decodes per row, persists a snapshot and fabricates no cap.
- **The cross-route stage is generation-only and whitelisted.** Embedding capability is hashed into the persisted generation id, so a copied value would move a live vector space. Rerank owns no generation, and `dtype` and `onnx` are deployment data. Generation may copy the model's context window from a model-level source (the router's model-level `context_length`, never a served window), the input modalities, and a maximum input or an output cap only from a model-level source (never a router's `top_provider`). The OpenRouter catalog states neither of the last two at model level, so the stage copies neither. It writes neither the window nor modalities onto an `auth: endpoint` row, whose window is whatever that deployment serves. An output modality is never copied, because a copied `image` would claim generation the direct route may not serve.
- **A user's model change may move an embed space; nothing else may.** `EmbedSpaceChangePreview` warns and names what re-indexes. No copied value, mark or cold mirror moves the hash.
- **One cross-route source sits below `curated`.** The persisted `catalog:openrouter` snapshot is the only source, so the stage ranks nothing. A vendor cite outranks a router's statement; the stage stands in only where the route and the curated rows are silent.
- **Price is route-owned.** A router's rate on a direct turn is another vendor's bill. The route price shape is `tokenPricingSchema` inside `features`, and context tiers are a property of that route price. The same schema is the stored parser for `message_variants.cost_details.pricing` and the client's editable price leaves.
- **A leaf change is one change.** A shape that adds, removes or reshapes a leaf changes the record, its projection test and the client row together. A new leaf fails `tsc` until all three agree.
- **Cut over; never stage.** No compatibility layer, no `@deprecated` alias, no second reader of one fact, no flag that flips a shape, no `TODO` standing in for the second half. A wide mechanical edit is a codemod (`.claude/skills/codemod/SKILL.md`), not an alias. Data outside the repo is converted where it enters.
- **`@orb/inference` is the only inference workspace package.** No second package, parity harness or gate row for one is kept.
- **A user-visible bug lands in the package that serves it**, so the tree is correct at every push.

## Dependencies

`@huggingface/transformers` is the `local-light` wire (D39): in-process transformers.js and ONNX behind a worker, the embedder and cross-encoder reranker every install is seeded with. OpenRouter runs on `@ai-sdk/openai-compatible`: the router frames middleware in `packages/inference/src/backends/openai-compat/router-frames.ts` reads what the compatible schema strips. `ai` stays for `wrapLanguageModel` and `extractReasoningMiddleware`. `@ai-sdk/provider` is the abstraction every wire implements. `pnpm knip` owns "declared but unused" for every workspace.

## Stored data

- **`provider_rows`** stores `routes` as one JSON document. Every stored row rehashes at boot.
- **The flat provider spelling has one conversion**, `providerDefSchema` (`packages/contracts/src/inference/provider-schema.ts`). Install, activation, every stored-manifest read and the stored-row read go through it. `plugins.manifest` keeps the flat form it was stored in: activation re-parses the bundle bytes, every read of the column parses through `storedPluginManifestSchema`, and no hash is taken from the stored manifest.
- **`user_connections.declared`** (`DeclaredCapability`) holds the server's own features in `server` and each route's own statements in `routes`, keyed by `DeclaredRouteKey`: features, a capability patch, `extras` and the request-body pair. It also holds the Custom declared fields above.
- **Embedding identity.** `connection.model` is in `EMBED_SPACE_FIELDS`, and the model key never changes the string that enters `connectionFingerprint`, `embedSpaceOf` or the space tag. A second spelling of a model identity is never added.
- **Catalog snapshots** keep `aliasOf`; the raw `canonical_slug` is not a column.

`capabilitySchema` reaches the client through the strict `resolvedConnectionViewSchema` output parser, so a change to what the record carries and the client read that follows it land in the same release.

## Settled questions

- **A router-upstream pin.** No connection exposes one. Forcing an upstream is the router's configuration, and a stored pin would be wrong the moment the router re-routes. The upstream changes per request and is never dialled, so it is labelled on the fact and is not a key. A provider-by-upstream table would be a second catalog with no verification. A surface that needs a pin makes it a request field, never a column.
- **Effort is per request; nothing is frozen.** The prefix caches are keyed on prompt content, and effort never enters the prompt. The reasoning replay (`generation.reasoning.replay`) is the fact that can move a prefix, and it is the planner's.
- **`logprobs` rides every route that returns them**, and a route that returns none drops the ask with a warning (`packages/inference/src/plan/request.ts`). `n` is not carried.
- **The string rule's home** is type law 8 in `docs/law/Spine-TypeScript-and-Patterns.md`.
- **Out of scope until a surface can consume them:** service tiers, video generation, speech, realtime, transcription and `n`.
- **Rejected:**
  - Adopting models.dev at run time: a third-party read-time dependency, one trust tier, no vendor cite.
  - A per-model curated row: a row per generation goes stale and cannot be discovered from the provider. Curated rows describe a family or a route.
  - A connection that stores a chosen route, and a third capability level per router upstream.
  - A probe that decides protocols.
  - A `Pick` as the statable-leaf whitelist, and a per-leaf switch inside the projection or the explainer.
  - Per-provider code in a builder.
  - Invented limits in either direction.
  - Copying a value or a mark into a hashed embedding field with no user action.
  - A named-resource cache action for direct Google: the reference half is built (`packages/inference/src/backends/google/options.ts`), while the missing half is a remote resource lifecycle with a TTL and a storage bill.
  - A compatibility layer or alias for the record, a second capability version, or a dual write.
  - A generic multiplexer, a planner registry or a constraint solver: a runtime registry would end the "new axis fails `tsc`" property.

## Testing helpers

| need | the existing thing |
| - | - |
| a scripted provider reply | `finiteReplies` (`@orb/testkit/iso`) |
| an operator key | `readMainEnv` and `operatorKey` (`tooling/src/floor/process/operator-keys.ts`) |
| an outbound request | `wrapFetch`; `orb/no-raw-egress` refuses a bare one |
| a cache plan | `explicitCachePlan` and `automaticCachePlan` |
| image byte normalisation | `imageNormalizerFor` |
| a folded knob set | `effectiveKnobReadings` |
| a closed set with total dispatch | an `as const` tuple, a mapped `Record` and `assertNever` |
| a planned move, an import rewrite | the `move-module-files` and `rewrite-import-specifiers` codemods |
| a property generator | `tests/support/node/arbitraries/` |

**The operator key.** `readMainEnv()` parses the main checkout's env file. `operatorKey(name, mainEnv)` takes the value with the process env winning and an empty string counting as absent, and `PROVIDER_KEY_NAMES_BY_PROVIDER` is the provider-to-name table. Never print a value. Tag a live case `@live`, read through the operator reader, and skip on absence: a suite that reads `process.env` directly skips in silence in a worktree with no env file.

**An unusable key is not an absent one.** Every operator key answers its provider, so a direct-key cell can be measured beside the OpenRouter one. `skipIf(KEY === null)` does not skip an expired key, so a live suite treats a 401 or 403 as "key unusable" and skips with that reason.
