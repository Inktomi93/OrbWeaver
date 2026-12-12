# Inference read 9: contracts, chunk A (admin-provider.ts through evidence.ts, plus word-lists)

Scope: every tracked file in `packages/contracts/src/inference/` that sorts up to and including `evidence.ts` (`git ls-files packages/contracts/src/inference | sort`): `admin-provider.ts`, `apis.ts`, `build-step.ts`, `builtin-providers.ts`, `cache-policy.ts`, all ten `capability/*.ts`, `catalog.ts`, `compose-axes.ts`, `connection-draft.ts`, `connection-ref.ts`, `connection.ts`, `connection-view.ts`, `embed-space-change-preview.ts`, `embed-space-facts.ts`, `evidence.ts`, and `packages/contracts/src/word-lists/index.ts`. About 5.2k lines, main at `d907c32e1e`. Every file read in full.

Law read in full: `.claude/rules/contracts-and-kit.md`, `.claude/rules/inference.md`, `docs/law/inference-model-facts-detail.md`, `docs/law/inference-door-exports-detail.md`, `docs/law/Spine-TypeScript-and-Patterns.md`, `docs/law/Tier-3b-Providers.md`, `docs/law/ai-sdk-surface.md`. ADRs cited by in-range headers: D17, D60, D68, D69, D288, D295, D310, D311, D358, D362, D372. The eight earlier `2026-12-11-inference-read-*` reports were read for overlap; nothing below repeats them.

## Verdict

GOOD TO GO for this chunk. No P1 or P2. The contracts are zod schemas with inferred types, the closed vocabularies are tuples with total `Record`s or `satisfies` mapped types, and the 22 contract test files pass. There are seven P3s. The one with user-felt effect is F1: the connection write door takes an inverted declared range, and every turn then clamps to the wrong end. The rest are lockstep seams, a shared two-member union, uncited vendor numbers and stale comments.

## Survey

- Export census: every `export` in range counted against `packages tests tooling scripts` with `rg -l -w`. Candidates with no outside reader went through `pnpm unwired hits UNLISTED_REASONS KeyNeed SourceRole SamplerMeaning GranularityMode DeclaredProtocol FoldRow SamplerRecordWrite AdminRouteMatch` (scanned=15008). Eight are types read only inside their file, and each names an exported function's parameter or return, so the export is the API. `UNLISTED_REASONS` has one outside reader, a test (F6).
- Second-home sweep: each in-range tuple's literal members grepped across `packages` (`--include=*.ts --include=*.tsx`). Only `"query" | "document"` (F2) and the rerank ONNX heads have a second spelling. The heads' second spelling, in `packages/inference/src/backends/local-light/model-cache.ts:503-504`, is held by `tsc`: `return { head: onnx.head, … }` at `:641` and `:661` stops compiling for a third head.
- Readers of `capabilityOverrideSchema`: `rg` over `packages` finds the row compiler (`packages/inference/src/capability/sources/rows.ts:23`) and nothing in `packages/contracts/src/plugin`, `packages/server` or `packages/showcase-plugins` (F5).
- Lint: `pnpm lint:eslint packages/contracts/src/inference/capability/embedding.ts packages/contracts/src/role-clients/index.ts packages/contracts/src/inference/connection-ref.ts` exits 0, so `orb/no-inline-union-alias` does not flag F2. Its selector needs three or more members (`tooling/src/eslint/general-policy.ts`).

## Checks run

| Command | Result |
| - | - |
| `pnpm test tests/contracts/inference` | 22 files, 185 tests passed |
| `pnpm lint:eslint` on the three files above | exit 0 |
| `pnpm unwired hits` (nine names) | as in the survey |
| Scratch probe 1 (`node` over the source, scratchpad, deleted): `strictTwin(connectionFieldsSchema)` | inverted ranges accepted; an undeclared generation leaf refused (`unrecognized_keys:declared.generation`) |
| Scratch probe 2: `spaceMoveOf`, `embedSpaceFactsOf` | the name seam and the image-route seam degrade as L1 and L2 say |
| `pnpm doc search` for each finding's words | no item, except 5302 for "logprob depth", which is report 3's logprob clamp and not F4 |

## Findings

### F1 [P3] The connection write door takes an inverted declared range, and every turn then clamps to the wrong end

- Where: `rangeSchema` (`packages/contracts/src/inference/capability/generation.ts:120`) is `{ min: number, max: number }` with no order check. `declaredCapabilityWriteSchema` (`packages/contracts/src/inference/capability/override.ts:517`) adds write bounds to `params` only. Its sibling `boundsIssue` (`override.ts:217-226`) refuses `min >= max` for a declared parameter but not for a declared sampler range or output cap.
- Producer: the Custom connection's sampler grid builds a range from two free `NumberField` cells with no order check (`rangeFrom`, `packages/client/src/features/credentials/components/connection-sampler-grid.tsx:202-204`, cells at `:257` and `:263`). Nothing in `packages/server/src/domain/connection/` checks the order. The other writer, `server-fact-actions.tsx:114`, guards `stated.min <= stated.max`, so the two writers disagree.
- Probe: `strictTwin(connectionFieldsSchema).safeParse` accepts `declared.generation.sampling.temperature = { min: 2, max: 0 }` and `output.maxTokens = { min: 5000, max: 10 }`. `clampRange` (`packages/inference/src/plan/reasoning.ts:74`) is `Math.min(Math.max(v, min), max)`, so a preset temperature of 1.0 is sent as 0. `resolveNumeric` (`packages/inference/src/plan/request.ts:69-77`) warns "the server takes 2 to 0". The output cap goes through the same clamp at `request.ts:351` with no warning.
- Grade: P3. The sampler case warns on every turn. The output case needs a stated `min` above the typed `max`, and the fact editor carries `min` over from the resolved value (`connection-capability-fact-model.ts:91-94`), which is usually 1.
- Fix: refine `rangeSchema` writes with `min <= max` on the declared write shape (`declaredGeneration` in `override.ts:112-121` and the sampling ranges). Leave the read shape alone, per "Bounds hold at write doors only".

### F2 [P3] `EmbedInputType` is an inline union with a second spelling

- Where: `packages/contracts/src/inference/capability/embedding.ts:43` declares `type EmbedInputType = "query" | "document"`. `:77` hand-lists the same keys in `inputTypes`. `packages/contracts/src/role-clients/index.ts:132` restates `inputType?: "query" | "document"` instead of importing it.
- Law: type law 2 and §7.5 ("ONE importable canonical union/tuple, no inline re-spelling"). The two-state exemption covers a one-off alias. This one is a shared axis read in `packages/inference/src/contract/resolve.ts:108`, `api.ts:40` and `roles.ts:68`.
- Scenario: a third retrieval side (say `classification`) added to the alias leaves the `RoleClients.embed` signature and the `inputTypes` word table on two members, and no compiler error points at either.
- Fix (a): `EMBED_INPUT_TYPES` tuple, `EmbedInputType` derived from it, `role-clients` imports the type, `inputTypes` built as a shape that `satisfies Record<EmbedInputType, …>`.

### F3 [P3] `unknown` in contract shapes where the closed type exists

- `EmbedSpaceScope.imageEmbedApi?: unknown` (`embedding.ts:107`). The comparison at `:156` is against `ImageEmbedRoute`, which is declared four lines above.
- `turnSuggestionOf` returns `value: unknown` (`packages/contracts/src/inference/capability/reads.ts:271`), though the cell is an `EstimableTurn` whose type is `TurnsCapability[EstimableTurn]`.
- `embedSpaceFactsOf` returns `Readonly<Record<string, unknown>>` (`embedding.ts:161`).
- Effect: no runtime fault. The typed producer (L2) is invisible to `tsc`. AGENTS.md "No escape hatches" names `unknown` to satisfy `tsc`.

### F4 [P3] Vendor numbers stated without a cite

- `LOGPROB_DEPTH_MAX = 20`: "OpenAI's, OpenRouter's, DeepSeek's and Gemini's `top_logprobs` … all stop at 20" (`generation.ts:561-563`). This is a value, and it caps `logprobDepthSchema`, which the preset reads (`packages/contracts/src/preset/index.ts`).
- `SETTABLE_WINDOW_FLOOR = 2048`: "the smallest default any Ollama release runs" (`reads.ts:59-61`).
- `builtin-providers.ts:249`: "gpt-5.x / o-series reject the SDK's `max_tokens`". The OpenAI row cites `docs/law/openai-api-surface-replies.md` on its neighbours but not here.
- Fix: one law-doc or vendor-URL cite each, as the rest of `builtin-providers.ts` does.

### F5 [P3] Stale header: capability override rows are described as also read from plugin and admin rows

- `packages/contracts/src/inference/capability/override.ts:1-2` says the schema is the shape for "a plugin's `capabilities: [...]` manifest entry". A plugin manifest's `capabilities` is the permission tuple (`PLUGIN_CAPABILITIES`, `packages/contracts/src/plugin/view.ts:79`), and `capabilityOverrideSchema` has one runtime reader, `rows.ts:23`, which serves the curated and measured tiers.
- `override.ts:7-8` says "Nothing checks that" a `match.model` compiles. `compileRows` (`rows.ts:35`) runs `new RegExp` on every curated and measured row at load, so a bad source throws at boot.
- Same class, outside the chunk: the curated headers say they are "Re-parsed at load through `capabilityOverrideSchema`, the schema plugin and admin rows use". The files are `packages/inference/src/capability/sources/curated/open-weights.ts:2`, `mistral.ts:1`, `openai.ts:1`, `qwen.ts:1`, `xai.ts:1` and `meta.ts:1`.

### F6 [P3] `UNLISTED_REASONS` is exported only for a test

- `override.ts:73`. Its one outside reader is `tests/inference/catalog/google-list.int.test.ts:170`, which compares a test table with the tuple (`pnpm unwired hits`: product read=1, the internal `z.enum`; test read=1).
- House rule: a production export only a test reads is either a missing production reader or the test reaching past the door. Either the picker shows the reason (find its reader), or the test reads the reason off a parsed row.

### F7 [P3] Free text crosses the workload bus in the catalog refresh result

- `catalogRefreshOutcomeSchema` `reason: z.string()` (`packages/contracts/src/inference/catalog.ts:149-150`) rides `WorkloadSucceededEvent.result` (`packages/contracts/src/workloads/events.ts:46-52`, through `workloads/views.ts:124`). The text is `scrubbedReason(err, secrets)` (`packages/inference/src/catalog/mirror.ts:173`), a provider's error words.
- The contracts rule names the chat bus only, and `refreshOutcomeOf` says an operator reads it (`packages/inference/src/catalog/listing.ts:82`). It is reported as the brief's "free text on a bus" case. The owner should rule whether the workload bus follows the chat-bus rule. The secret scrub holds, so it is not a leak.

## Lockstep hazards

Fix classes: (a) a type change `tsc` enforces, (b) an existing lint or depcruise rule extended, (c) a new rule, (d) only a test can hold it.

| # | Side A | Side B | What drifts | Fix |
| - | - | - | - | - |
| L1 | `EMBED_IDENTITY_FACTS` keys and the `fact === "api"` test, `packages/contracts/src/inference/embed-space-facts.ts:259-265,298` | the identity record `spaceFactsRecordOf` writes, `packages/server/src/primitives/embedding-generation/index.ts:124-130` | A renamed producer key, such as `endpoint` to `origin`, still compiles. The confirm then names the raw key with the generic reason (probed: `{"name":"origin","reason":"it is part of the encoder's configuration"}`). A renamed `api` also loses the sentinel fold, so a no-api route reads as a move. | (a) Export `type EmbedIdentityFact = keyof typeof EMBED_IDENTITY_FACTS`, type the producer's `identity` as `Readonly<Record<EmbedIdentityFact, unknown>>`, and compare `comparable` against an exported key constant. |
| L2 | `IMAGE_ROUTE = "imageEmbedApi"` and `connection.features[IMAGE_ROUTE]` on `Readonly<Record<string, unknown>>`, `embedding-generation/index.ts:38,49,76` | `EndpointFeatures.imageEmbedApi` (`packages/contracts/src/inference/features.ts`) and `EmbedSpaceScope.imageEmbedApi?: unknown`, `embedding.ts:107` | A rename of the feature fails `tsc` at `SPACE_FEATURES` (`:56`) but not at `IMAGE_ROUTE`. If the renamer fixes only the failing site, the scope reads `undefined`, `imageItem` leaves every image generation's identity (probed: `true` → `false`), and every image space's fingerprint moves. | (a) `const IMAGE_ROUTE = "imageEmbedApi" as const satisfies keyof EndpointFeatures`, type `EmbedSpaceScope.imageEmbedApi` as `ImageEmbedRoute \| undefined`, and type `features` as `Partial<EndpointFeatures>` (F3). |
| L3 | `V4_SAMPLER_KNOBS`, `packages/contracts/src/inference/capability/generation.ts:387` (and `BODY_SAMPLER_KNOBS`, its complement) | `standardSampling`, `packages/inference/src/backends/language-model/options.ts:15-21`, which hand-lists the V4 fields | A knob added to the V4 list leaves the body list, and nothing sends it unless `standardSampling` also gains a line. A line added to `standardSampling` for a knob not in the V4 list sends it twice on the compatible wire. `topK` is the documented exception (`generation.ts:394-396`). | (a) In inference, a `V4_SAMPLER_FIELD` table `as const satisfies Record<V4SamplerKnob, keyof LanguageModelV4CallOptions>` (export `V4SamplerKnob`). `standardSampling` maps over it, and `topK` is its own named line. |
| L4 | `EmbedInputType` and the `inputTypes` keys, `embedding.ts:43,77` | `packages/contracts/src/role-clients/index.ts:132` | F2. | (a) A tuple and an import from the one home. |
| L5 | `boundsIssue` order rule for declared params, `override.ts:217-226` | the declared ranges, which have no order rule (`generation.ts:120`, `override.ts:112-121`) | F1: two write-door rules for one shape, and one sibling is silent. | (a) One `orderedRangeSchema` on the declared write shape, which both the params check and the range fields use. |
| L6 | `EmbedSpaceTask = "embed" \| "imageEmbed"`, `embedding.ts:88` | `EmbeddingTask` in `packages/contracts/src/embeddings/accounting.ts` | Held. The caller passes an `EmbeddingTask` into `EmbedSpaceScope.via` (`embedding-generation/index.ts:75-76`), so a new member fails there. Listed because the header claims it and it holds. | None needed. |
| L7 | `BINDING_ACTOR_ARMS`, the hand-listed union arms, `packages/contracts/src/inference/connection-ref.ts:190-195` | `BINDING_ACTOR_KINDS` | Held by `tests/contracts/inference/binding-actor-arms.test-d.ts`. A derive in the shape of `connection.ts:121-122` would make the test-d redundant. | (d) exists; (a) optional. |

Repeated patterns, which are rule candidates:

- A loose `Record<string, unknown>` read by a string constant that names a typed key: L1 (`identity` keys), L2 (`features[IMAGE_ROUTE]`). Candidate (c): a rule refusing an element access on a `Record<string, …>` by a `const` string identifier when that string is a key of an imported interface. The rule would match `MemberExpression[computed=true]` whose property resolves to a string-literal `const` and whose object type has a string index signature. Simpler (b): extend `orb/closed-vocabulary` to same-name keys read through a computed constant.
- A two-member axis spelled inline in more than one file: `"query" | "document"` in `embedding.ts:43` and `role-clients/index.ts:132`, and the rerank side in `packages/inference/src/backends/local-light/tasks.ts:176` and `packages/inference/src/backends/openai-compat/rerank.ts:84`. Candidate (b): extend `orb/no-inline-union-alias` to two-member unions of string literals that appear in two or more files, or to every inline union in a parameter or property position (`role-clients` is a property, not an alias).
- Hand-parallel field lists against an SDK type that contracts cannot import (L3). This is the same shape report 8 found for warning feature names. Candidate: (a) per site, as above.

### Enforce now: (a) and (b)

- L1: `EmbedIdentityFact` key type, used by the producer.
- L2: `IMAGE_ROUTE satisfies keyof EndpointFeatures`, and typed `imageEmbedApi`.
- L3: `V4_SAMPLER_FIELD` table over `V4SamplerKnob`.
- L4 and F2: `EMBED_INPUT_TYPES` tuple, imported by `role-clients`.
- L5 and F1: ordered range on the declared write shape.
- (b): extend `orb/no-inline-union-alias` to shared two-member unions and to property positions.

## Suspicions (not reported)

- `withSamplerRecord` (`packages/contracts/src/inference/capability/sampler-record.ts:102-105`) moves the edited route entry to the end of `declared.routes`. The fold looks an entry up by key, so the order should not matter. No reader of the order was found.
- `ModelListing` `listed: false` `reason: z.string()` (`catalog.ts:123`) is free text to the client over tRPC, not a bus. It is out of the rule's scope.
- `admin-provider.ts:4` cites D17 for "a delegated admin's edit must never move them". D17 defines the delegated admin role and says nothing about endpoint fields. The cite supports the word "delegated" only. Tier-3b §11.13 is the ruling.

## Checked and clean

- Every in-range string axis is an `as const` tuple, except F2. Each per-member table is a total `Record` or a `satisfies` mapped type: `SYSTEM_ROW_PLACEMENT`, `SAMPLER_MEANINGS`, `TIER_SUGGESTS_TURNS`, `SOURCE_ROLES`, `EMBED_LEAF_DEFINES_SPACE`, `KEY_NEED`, `DECLARED_PROTOCOLS`, `AXIS_TRAITS`, the `prefixCacheSchemas`/`capabilitySchemas`/`connectionBindingSchemas` discriminated arms, and `importSkipCountsShape`.
- `REQUIREMENT_CLAUSES` hand-lists the modality cross product, but `missingModalities` (`reads.ts:611-613`) returns a template typed `RequirementClause`, so a new `Modality` fails `tsc`.
- The connection create door refuses an undeclared generation leaf through `strictTwin` (probe 1), as the model-facts law says `declared` does.
- `declared.serverType` is refused at write unless `serverTypeRowOf` names it (`packages/server/src/domain/connection/substrate/connection-patch.ts:77`).
- Word lists: `WORD_CUT_REASONS`, `WORD_ROUTES` and `WORD_IMPORT_SKIPS` have total client tables (`packages/client/src/lib/word-vocabulary.ts:65`). `NATIVE_BAN_LIMITS` has one home (report 2).

## Not verified

- The rendered effect of F1 in the sampler grid: whether the grid shows the inverted pair or a warning before save. That belongs to ux-reviewer.
- The vendor numbers in F4 are not re-checked against vendor docs. The finding is the missing cite, not a wrong number.
- L3's double-send case was traced from code. No turn was run against an echo server.
- Whole-tree typecheck and lint were not run (the owner's pre-push run holds the box).
