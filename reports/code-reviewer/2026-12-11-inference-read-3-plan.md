# Inference whole-package read, chunk 3: `plan/`, `route/` and the package door

Verdict: **GOOD TO GO** for this chunk. No P1 or P2 survived the six finding checks. Four P3 findings, one of them a law-doc row missing from a change landed today, and eleven lockstep hazards, all P3.

Tree: main at `3be2b845b8`, clean before and after. Nothing was planted in the repository; the one probe ran from the session scratchpad and was deleted.

## Scope and coverage

Read in full, header included: every file under `packages/inference/src/plan/` (cache, compose, json, media, preset-carriage, reasoning, reply, request, role-floor, sampling, server-params, structured, target, tokens, tools, turns, words), `packages/inference/src/route/index.ts`, `packages/inference/src/route/select.ts` and `packages/inference/src/index.ts`. 6,010 lines.

Law read in full: `.claude/rules/inference.md`, `docs/law/inference-model-facts-detail.md`, `docs/law/inference-door-exports-detail.md`, the D358 ADR. Read in part: `packages/contracts/src/inference/wire-subset.ts` (mode rows, `requireAllAsNullable`), `packages/contracts/src/inference/features.ts` (route defaults, spelling tuples), `packages/contracts/src/inference/compose-axes.ts` (trait tuples). Not read: `docs/law/Tier-3b-Providers.md`, `docs/law/ai-sdk-surface.md`, `docs/plans/model-facts/design.md` beyond what the detail doc and prior reviews quote (see "Not verified").

Prior verdicts were re-checked, not inherited: `reports/code-reviewer/2026-12-10-inference-full-read-verdicts.md` and `reports/code-reviewer/2026-12-10-blind-plan-resolve-core.md`. Item F of the first (agent-sdk `minimal` rides as `low` silently) is now fixed: `packages/inference/src/plan/reasoning.ts:936-943` warns `effortClamped`.

## Checks run

- `pnpm test tests/inference/plan tests/inference/route tests/inference/resolve/chat-knob-folds.test.ts`: 27 files, 315 tests passed, exit 0, 54.9 s. (`tests/inference/route/` does not exist; the selector's cases live elsewhere and import `chooseRoute`.)
- Door export census: every runtime value `packages/inference/src/index.ts` forwards, with a literal `rg -w` for readers outside the package. Every export has a production reader.
- Chunk export census: every `export` in `plan/*.ts` and `route/select.ts` with zero production readers outside its own file. The hits are signature types used in-file and constants or helpers that production uses in-file and tests import (the warning strings, `CONFLICT_ROWS`, `fallbackWarning`, `chooseRoute`, `routeRefusalError`, `planImageRequest`). Prior review adjudicated these as pinned strings; no dead runtime export found.
- Scratch probe through `resolveChat` (node strip-types over the source and `tests/support/iso`): finding F1.
- `pnpm doc search` for each finding: no existing item, except where cited.

## Findings

### F1 — P3 — a logprob depth past the route's ceiling is cut silently

- Site: `packages/inference/src/plan/request.ts:339` returns `Math.min(wanted, offered.maxDepth)` with no warning.
- Law: standard 9 of `docs/law/inference-model-facts-detail.md` ("No silent default"), and the sibling clamp in the same file, `resolveNumeric` at `packages/inference/src/plan/request.ts:69-77`, which names every clamped sampler with `sampling_knob_clamped`.
- Producer: one preset serves many connections. `logprobs: 20` saved against a route with `maxDepth: 20` (`packages/inference/src/capability/sources/curated/openai.ts:1027`) then runs on a route with `maxDepth: 5` (`:1032`). The preset control's range comes from the addressed route alone (`packages/contracts/src/preset/carriage.ts:129`).
- Probe: `resolveChat({ logprobs: 20, temperature: 1.5 }, …{ logprobs: { maxDepth: 5 }, sampling: { temperature: { min: 0, max: 1 } } })` returned `logprobs: 5` and exactly one warning, the temperature clamp. The depth cut was not named.
- Fix shape: push a `samplingKnobClamped` warning with `knob: "logprobs"` and the sent value when `wanted > offered.maxDepth`. A test in `tests/inference/resolve/chat-knob-folds.test.ts` beside the sampler clamp case, red against HEAD.
- Board: none (`pnpm doc search logprobs`: 0 items).

### F2 — P3 — `AGENT_SDK_PLUGIN_FILES` crosses the door with no reasons row

- Site: `packages/inference/src/index.ts:37`, read by `packages/server/src/infra/storage/user-runtime-dir.ts:22`.
- Law: `docs/law/inference-door-exports-detail.md`, "Rule for a new runtime export": "Add its row below in the same change." The table has no row for it; every other runtime export has one.
- Producer: commit `80893902e2` (today, "keep the agent-sdk runtime's host-context reminders off the wire") added the export and no row.
- Effect: none at runtime. The next author who asks why the value is on the door finds no ruling, and the law table no longer lists the door whole.
- Fix shape: one row naming `packages/inference/src/backends/agent-sdk/runtime-plugin.ts`, the reader above, and the reason (the server writes the plugin files into the runtime directory before any runtime call). Prose only.
- Board: none found under "door export".

### F3 — P3 — the inference rule file cites line numbers that no longer hold the facts it names

- Site: `.claude/rules/inference.md`, `backends/agent-sdk/` section, the tool-wire parallelism bullet. It cites `packages/contracts/src/inference/features.ts:855-862` for agent-sdk's `parallelToolControl: "none"`, and `:781`, `:822`, `:850` for `field-where-honoured`, `field` and `parallel-only`.
- Actual, at HEAD: `:857` `field-where-honoured`, `:899` `field`, `:928` `parallel-only`, `:941` and `:962` `none`. Line 781 is inside `DEFAULTED_ROUTE_FEATURES`; 822 is inside the same list.
- Law: `.claude/rules/comments.md`, Budgets ("Never cite a doc line number"), applied by `.claude/rules/writing.md` rule 8 to rule files. A line cite in the law that governs `plan/tools.ts` sends every reader of that rule to the wrong rows.
- Producer: last touched by `d2d2611cfe` (2026-12-10); `features.ts` moved since.
- Fix shape: replace the line cites with the symbols (`PROTOCOL_DEFAULT_FEATURES` and the per-wire default objects in `packages/contracts/src/inference/features.ts`). The test line cite to `tests/inference/resolve/router-model-facts.int.test.ts:287-292` is still correct today and has the same hazard.
- Board: none found.

### F4 — P3 — "does the model reason this turn" has two derivations

- Sites: `thinksThisTurn` at `packages/inference/src/plan/request.ts:183-186`, and `reasoningEnabledFor(...).on` at `packages/inference/src/plan/reasoning.ts:272-282`, whose comment calls itself "the one home for that question".
- Law: AGENTS.md posture, "One home per concept. A second copy of a shape or a helper is a defect."
- Producer of divergence: none found. I walked mandatory, default-off, effort-unset and level-less cases by hand; the only divergent input (mandatory with `defaultEnabled: false`, effort unset) is a contradictory capability no curated row states. Code CONFIRMED, effect UNPROVEN.
- Fix shape: `resolveSampling` reads the `on` the reasoning fold already computed (carry it on `ResolvedReasoning` or pass it beside it) and `thinksThisTurn` goes.

## Lockstep hazards

Things in this chunk that the compiler, Biome, ESLint and dependency-cruiser cannot see, and that drift when one side is edited. All P3: none is wrong at HEAD.

| # | Side A | Side B | What drifts, what breaks | Mechanical fix |
| - | - | - | - | - |
| L1 | `packages/inference/src/plan/compose.ts:85-89` (`THINKING_RUNS`, `CALLER_TOOLS`, `STAMPED`, `ANTHROPIC_THINKING`) | `packages/contracts/src/inference/compose-axes.ts:17,21,31` (the trait tuples) | Hand-picked subsets of a closed union. A new reasoning, tool or turn trait is in no subset, so every conflict row that should hold on it silently stops matching and compose sends a combination the vendor refuses. | One `as const satisfies Record<ReasoningTrait, boolean>` per subset (likewise `ToolTrait`, `TurnTrait`), with the lists derived from it. |
| L2 | `packages/inference/src/plan/compose.ts:843-848` (`prefillFitFor` tests `prefillWithTools === "honored"`) | `packages/inference/src/plan/compose.ts:107` (the row's fact tests `=== "refused"`) | The TSDoc promises the pipeline and compose agree. They agree only while `PREFILL_WITH_TOOLS` (`packages/contracts/src/inference/features.ts:240`) has two members. A third member makes the pipeline keep a stamp compose drops. | `prefillFitFor` calls `ROUTE_FACT_HOLDS["prefill-refused-with-tools"]` instead of restating the predicate. |
| L3 | `packages/inference/src/plan/reasoning.ts:445` (`reasoningChannel === "anthropic-thinking" ? ANTHROPIC_EFFORTS : undefined`) | `packages/inference/src/plan/reasoning.ts:905-907` (agent-sdk respells `minimal`) and `REASONING_SPELLERS` at `:949` | A channel's spellable levels are a name comparison on one member. A new channel with a narrow vocabulary gets "every level", so the mandatory clamp can name a level the wire then respells or drops. Agent-sdk already respells `minimal` and is absent here. | `CHANNEL_EFFORTS: { readonly [C in ReasoningChannel]: readonly EffortLevel[] \| undefined }` beside `REASONING_SPELLERS`. |
| L4 | `packages/inference/src/plan/sampling.ts:63-69` (`OPTION_KNOBS`) | `packages/inference/src/plan/sampling.ts:73-79` (`OPTION_VALUES` destructures `topK`, the penalties and `seed` by hand) | `OPTION_KNOBS` derives from `BODY_SAMPLER_KNOBS` and `MESSAGES_DROPPED_KNOBS`; `OPTION_VALUES` restates them. A knob added to either source changes what `knobRides` claims but not what the SDK is handed, so the selector ranks a route on a sampler the options never carry, or the SDK warns one off. | Build each `OPTION_VALUES` entry by picking `OPTION_KNOBS[set]` from the sampling (one generic pick over the tuple). |
| L5 | `packages/inference/src/plan/sampling.ts:56,60` (`RESPONSES_BODY_KNOBS`, `MESSAGES_DROPPED_KNOBS`) | the `@ai-sdk/openai` Responses and `@ai-sdk/anthropic` converters | Copies of SDK converter behaviour. An SDK bump that starts or stops warning a knob off leaves the table stale; a knob then rides twice or nowhere. | No type can see SDK runtime warnings. A conformance case that feeds every `SamplerKnob` through each converter and asserts the warned set equals the table. |
| L6 | `packages/inference/src/plan/structured.ts:44` (`STRICT_FORMAT_MODES`) | `WIRE_SUBSETS` mode rows, `packages/contracts/src/inference/wire-subset.ts:320-416` | A new `WireSchemaMode` (`:9`) is non-strict by omission; a grammar-enforced mode would send `strict: false`. The mode row is the law's home for a vendor's subset facts. | A `strictFormat: boolean` field on each `WIRE_SUBSETS` row, read here. |
| L7 | `packages/inference/src/plan/reasoning.ts:628-630` (`PRESERVE_REASONING_KWARG`, `THINKING_SWITCH_NONE`, `EFFORT_WORD_SWITCH`) | `THINKING_OFF_SPELLING` and `EFFORT_SPELLING`, `packages/contracts/src/inference/features.ts:334,343`; `ENABLE_THINKING_KWARG` in `packages/inference/src/contract/compose.ts` | Standard 8 ("a key is spelled once"). The two switch words are second spellings of contracts members; `tsc`'s no-overlap check catches a renamed member only while the comparison stays a direct `===`. `preserve_reasoning` has no home beside its sibling kwarg. | Import `THINKING_OFF_SPELLING.none`, `THINKING_OFF_SPELLING.reasoningEffort`, `EFFORT_SPELLING.reasoningEffort`; move `PRESERVE_REASONING_KWARG` next to `ENABLE_THINKING_KWARG`. |
| L8 | `packages/inference/src/plan/structured.ts:24` (`TOOL_EXAMPLES_PREFIX = "Input Examples:"`) | the `ai` package's `addToolInputExamplesMiddleware` default | A copied SDK string. Unverified against the installed `ai` build (its `dist/index.mjs` was not where I looked). Drift changes only prompt text. | A conformance case comparing against the middleware's output for one tool, or drop the claim of parity from the comment. |
| L9 | `packages/inference/src/plan/media.ts:49-50,69` (witness reasons pin `@ai-sdk/openai-compatible@3.0.100`) | `node_modules/.pnpm/@ai-sdk+openai-compatible@3.0.100_*` (also `3.0.75` installed) | A version in a reason string. True today; a bump makes the primary-source claim false with nothing failing. | Cite the SDK behaviour without the version, or a test that reads the installed version and fails on a mismatch. |
| L10 | `packages/inference/src/plan/reasoning.ts:162,383` (`MIN_THINKING_BUDGET = 1024`, `REASONING_ALLOWANCE_RANGE.max = 32_000`) | Anthropic's documented thinking range (`docs/law/anthropic-api-surface.md`) | Vendor numbers held as house constants, applied to every model that states no budget range. A vendor change does not reach them, and the law's "unknown server gets the protocol standard" rule is stretched by them. Documented intent at `:159-161,381-383`, so this is a placement question, not a defect. | Move the range to a curated or protocol-default fact the planner reads, or a test that pins it against the law doc's table. |
| L11 | `.claude/rules/inference.md` (line cites into `features.ts` and `router-model-facts.int.test.ts`) | `packages/contracts/src/inference/features.ts`, `tests/inference/resolve/router-model-facts.int.test.ts` | Already drifted: F3. | Symbol cites only; the cite test (`tests/tooling/doc/comment-path-citations.repo.int.test.ts`) resolves paths, not line numbers, so it cannot catch this. |

Also seen, already boarded: `packages/inference/src/plan/media.ts:16` and `packages/inference/src/plan/tokens.ts:8` import the `#contract` barrel; item 5161 owns that and its dependency-cruiser rule.

## Suspicions (not findings)

- S1. Compose resolves `knobs` once, for the demanded reasoning (`packages/inference/src/plan/compose.ts:537`). When a row picks the reasoning off fallback, the knobs still carry the reasoning-on sizing and the reasoning-on sampler and logprob withholding. On Anthropic budget mode with a native prefill (`prefill-with-thinking`), `knobs.maxOutputTokens` stays `min(visible, modelMax - budget)` (`packages/inference/src/plan/request.ts:111-112`), read by `packages/inference/src/backends/anthropic-messages/chat.ts:190`. That shortens a reply only when `visible + budget > modelMax`. The off-only samplers and the off-only logprobs live only on OpenAI direct rows (`openai.ts:748,1032,1037`), where no conflict row yields reasoning. No reachable producer shown.
- S2. `clampBudgetToOutput`'s warning says it keeps about 512 tokens for the answer, but a range minimum above the headroom runs a budget at or above the cap (`packages/inference/src/plan/reasoning.ts:194`). The tiny-cap case is pinned deliberately by `tests/inference/resolve/chat-knob-folds.test.ts` ("never under the model's least"), so only the message text overstates. Copy text, not boarded.
- S3. `normalizeStructuredText` keeps a fenced reply's bytes when nothing changed but re-serializes it when `nullMeansAbsent` (`packages/inference/src/plan/reply.ts:207`). The caller parses tolerantly (`extractJsonObject` in `packages/inference/src/roles/structured-turn.ts:44`), so there is no effect. Same as the 2026-12-10 verdict 13c.

## Refuted in this pass

- A list entry overwriting the preset's own `logitBias` in `expandWords` (`packages/inference/src/plan/words.ts:260-267`): D358 states `bannedStrings` and `logitBias` are turn-only, written by this expansion, so no preset value is overwritten.
- Pinned refusal's auto offer not filtering the pin's own api (`packages/inference/src/route/select.ts:173`): those routes already refused in `own`, so they cannot be the offer.
- Dead door exports: every runtime export has a production reader (census above).

## Not verified

- `docs/law/Tier-3b-Providers.md`, `docs/law/ai-sdk-surface.md` and `docs/plans/model-facts/design.md` were not read in full; findings above do not rest on them, but a ruling there could reframe L5, L8 or L10.
- L8's current SDK default string.
- No mutation run (`pnpm test:mutation`) on the chunk; the box was shared with the owner's pre-push run.
- No whole-tree typecheck, lint or depcruise; CI and the barrier own them.

## Boardable items

1. "A logprob depth past the route's ceiling is named when it is cut" — P3, model-facts. What: F1. Done: a `resolveChat` case with depth 20 on a depth-5 route sends 5 and carries `sampling_knob_clamped` for `logprobs`, red against HEAD; depth within the ceiling carries no warning.
2. "The door-exports law lists `AGENT_SDK_PLUGIN_FILES` and the inference rule cites symbols, not line numbers" — P3, docs. What: F2 and F3. Done: a reasons row exists and the parallelism bullet cites no line number.
3. "Compose's trait subsets, channel efforts and option-set values are total tables" — P3, model-facts. What: L1, L2, L3, L4, L6, L7. Done: each listed hand subset is a `satisfies Record` over its union or reads its one home, and adding a member to each source union fails `tsc` until answered.
4. "The reasoning-this-turn question has one home" — P3, model-facts. What: F4.
