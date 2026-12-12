# Inference read 1: capability and identity

Chunk: every file under `packages/inference/src/capability/` (35 files) and `packages/inference/src/identity/` (3 files), main at `3be2b845b8`. Every file read in full. Law read in full: `.claude/rules/inference.md`, `docs/law/inference-model-facts-detail.md`, `docs/law/Tier-3b-Providers.md` §7-§11, `docs/plans/model-facts/design.md`, D68, D143, D207, D292, D310, D374. Matrix docs: spot-checked, not read line by line (see "Not verified").

## Verdict

GOOD TO GO. No P1 or P2. The fold, the record, the explainer, the floor stages and the key folds do what their headers and the law say, and the chunk's 27 test files (264 cases) pass. The findings are eight P3s: one stated-as-fact leak from a guessed window, one family row that drifted from its siblings, one loose index signature, one duplicated span home, and four wrong or drifted comments and doc lines. The real long-term risk is the lockstep section: the curated files restate the same model-id sets as hand-written regexes in many rows, and the o4-mini row below shows that this has already drifted once.

## Survey

- `codegraph_callers`: `clampToServedWindow` (one production caller, `packages/inference/src/resolve/fact-fold.ts:324`), `compileRows` (the two loaders only), `synthesizeCapability` (one production caller, `fact-fold.ts:283,338`; six test files).
- Export census by `rg` over `packages/` and `tests/` for 30 chunk exports. Every export has a production reader except `attemptsAt`, `leavesOf`, `statedLeafKeys`, `findSiblingModel` and `TEXT_REPLAY_MODELS`, which are each read inside the chunk (`winnerAt`, `explainOf`, `synthesize.ts`, `sibling-route/openrouter.ts`, `measured/openrouter.ts`). No dead export.
- `ast-grep run -l ts -p '$A satisfies readonly ShippedRowInput[]' packages/inference/src/capability`: 21 row tables, matching the 21 `compileRows` inputs plus the spread helpers.
- `pnpm test tests/inference/capability tests/inference/identity`: 27 files, 264 passed, exit 0.
- `pnpm doc search` for each finding's words (o4-mini, case-blind, sibling-route contextTrained, TOP_K_RANGE, ranges.ts, catalog miss turns, budget reasoning google family, maxInputTokens clamp guessed, MODES_OF_TYPE, CATALOG_SILENT, plus broader words): no existing item. Earlier reports `reports/code-reviewer/2026-12-10-*` and `2026-12-11-*` grepped for the same words: none filed.

## Findings

### F1 [P3] A clamp of a guessed window states the input cap as fact

- `packages/inference/src/capability/floor.ts:44-46` (`clampInputToWindow`), used at `:58` (`clampToTrainedWindow`) and `:75` (`clampToServedWindow`). Both name only `WINDOW` as an estimated leaf (`:61`, `:77`). The input cap they lower to the guessed window is restated by `restate` as a `stated` attempt.
- Breaks standard 9 of `docs/law/inference-model-facts-detail.md` ("A guess is an `estimated` attempt that names itself").
- Probe (scratch script, deleted): `models/gemini-3.1-flash-lite` on a `custom-openai` chat route, so the curated compat row states `maxInputTokens: 1_048_576`. Then `clampToServedWindow(cap, { window: 8192, estimated: true })` and `clampToTrainedWindow(cap, 8192, true)`, each restated. Result for both: `window estimated 8192 | maxInputTokens stated <stage> 8192`.
- Failure: `windowForPreset` (`packages/contracts/src/inference/capability/reads.ts:157`) lets a preset window replace a guessed window, but the input cap stays at 8192 as a stated fact. `maxInputTokensOf` (`reads.ts:145`) then holds the history fit to the guess under a larger preset window.
- Producer: `servedWindowOf` in `fact-fold.ts:138-150` yields `estimated: true` from a server's `contextFloor`. Code confirmed; effect unproven on a real connection. Every route I found with a served floor (Ollama with `nativeChat: none`) carries no stated input cap.
- Fix: add `LEAF_PICKS` for `["context","maxInputTokens"]` to the estimated list whenever the clamp moved it and the window was a guess.

### F2 [P3] The OpenAI family row leaves out o4-mini

- `packages/inference/src/capability/sources/curated/openai.ts:300` and `:322` match `o[13]`. Every other o-series row matches `o[134]` (`:674`), lists `o4-mini` (`:70`, `:17`, `:76`) or names it (`:654`).
- Probe on an OpenRouter chat route with no catalog: `openai/o3` folds `kind: generation`, `tools {parallel:true}`, `structured ["schema"]`; `openai/o4-mini` folds no kind, no tools and no structured output.
- Effect: a cold OpenRouter catalog, a LiteRouter route, or a Custom endpoint proxying o4-mini offers no tools and no schema output. With a warm OpenRouter catalog the advertised row states both, which hides this. The direct API retired the id (`docs/law/model-matrix-openai.md:55`), so the effect is limited to routers.
- Fix: `o[134]` on both rows, or better the lockstep fix L1.

### F3 [P3] The model-key header says the row matchers are case-blind; the id lists are not

- `packages/inference/src/identity/model-key.ts:13` ("the row matchers compile case-blind"). `packages/inference/src/capability/sources/rows.ts:35` compiles `match.model` with the `i` flag, but `:36` and `:48` match `match.ids` against a case-kept `Set`.
- Probe: `gpt-5.5` on the direct Chat route folds `tools {parallel:true, requiresReasoningOff:true}`. `GPT-5.5` folds `tools {parallel:true}` because the id-list row at `openai.ts:566-578` misses.
- Effect: none found on a real route. The vendors that the id-list rows name serve lowercase ids. The comment is wrong (`.claude/rules/comments.md` rule 5).
- Fix: fold `ids` case-blind in `compileRows` and at the lookup, or correct the comment.

### F4 [P3] The Google family row's cite says the opposite of the row

- `packages/inference/src/capability/sources/curated/google.ts:125` states `reasoning: { mode: "none", enabled: false }`. Its cite at `:130` says "the Google family states budget reasoning".
- A wrong comment is a defect (`.claude/rules/comments.md`, rule 5).

### F5 [P3] The sibling-route whitelist disagrees with design decision 6

- `docs/plans/model-facts/design.md:27` says the stage may copy `contextTrained` (never the synthesized or served window), the maximum input, and a model-level output cap.
- `packages/inference/src/capability/sources/sibling-route/openrouter.ts:6-9,47-50` copies `context.window` from the model-level `context_length`, and says "never a maximum input".
- One side is wrong. The code's choice is defensible, because OpenRouter's model-level `context_length` is the model's window. The decision text should then be amended in place.

### F6 [P3] The catalog-silent turns list is wrong about what a list states

- `packages/inference/src/capability/synthesize.ts:39-40` says a model list "never states" `turns`, so a catalog miss records no miss on any turn cell.
- Two advertised readers do state turns cells: `sources/advertised/openai-compat.ts:161` (`turns.assistantPrefill` from a local server's list) and `sources/advertised/openrouter.ts:169` (`turns.providerImplicitPromptCache` from the provider list).
- Effect: on a read list with no row for the model, the explain pane shows no catalog miss on `assistantPrefill` or `providerImplicitPromptCache`, though the list could have stated them. Explain only; no capability value changes.
- Fix: narrow the silent keys to the turn cells that no reader states, typed against `BlockKeys` (L5).

### F7 [P3] A second home for two sampler spans

- `packages/inference/src/capability/sources/ranges.ts:1-2` says it holds "the sampler spans every source states alike".
- `sources/advertised/shared.ts:11-12` declares `TOP_K_RANGE {0,200}` and `REPETITION_RANGE {0,2}` locally. `sources/curated/local-servers.ts:22` declares `TOP_K {0,200}` again, and `sources/curated/hosted-routers.ts:20` declares `NANOGPT_REPETITION {0,2}` again.
- Many curated rows also inline `{ min: 0, max: 2 }` for temperature (for example `openai.ts:403`, `:744`, `:760`; `google.ts:124`, `:627`; `deepseek.ts:180`) instead of `OPENAI_TEMPERATURE`.
- This breaks the posture table in `AGENTS.md` ("One home per concept. A second copy of a shape or a helper is a defect.").

### F8 [P3] A loose index signature for the vendor's thinking types

- `packages/inference/src/capability/sources/advertised/anthropic.ts:14-17`: `MODES_OF_TYPE: Readonly<Record<string, readonly ReasoningMode[]>>`, plus separate string constants for `disabled` and `between_tools`.
- `AGENTS.md`, "No escape hatches", forbids a loose index signature. A new Anthropic thinking type is ignored silently, and no warning names it (standard 6 asks for an `unmodelled_wire_field` warning).
- Fix: one `as const` tuple of the known types, a `satisfies Record<KnownType, …>` table, and a type guard at the list reader.

## Lockstep hazards

Each item names both sides, what drifts, what breaks, and the fix that would let `tsc`, lint or depcruise catch it.

### L1 [P3] Model-id sets restated as regex text across many rows

- `packages/inference/src/capability/sources/curated/openai.ts`. The same GPT and o-series membership is hand-written in `SWEPT_IDS` (:10), `EXPLICIT_CACHE_IDS` (:15), `IMPLICIT_CACHE_IDS` (:16), `NATIVE_IMPLICIT_CACHE_IDS` (:18), `EXTENDED_CACHE_IDS` (:20), `GPT5_WINDOW_IDS` (:68), `GPT5_400K_IDS` (:69), `VISION_CHAT_IDS` (:75), `OFF_ONLY_LOGPROB_IDS` (:176), and in inline patterns at :300, :322, :475, :505, :522, :540, :568 (an id list), :588, :674 and :739.
- `packages/inference/src/capability/sources/curated/anthropic.ts`. The same Claude generations are restated in `SYSTEM_ROW_MODELS` (:16), `TAIL_SYSTEM_MODELS` (:20), `PREFILL_MODELS` (:24), `UNCHECKED_GENERATIONS` (:31) and at :792, :805 and :819. `measured/anthropic.ts:14,38` and `measured/openrouter.ts:56` restate them again.
- Drift: a new model id, or a renamed family, must be added to every set by hand. F2 is a case that already drifted (o4-mini is in `o[134]` but missing from `o[13]`). Nothing fails: a pattern that misses matches nothing, and the fold falls to the floor or the advertised tier.
- Fix: one `as const` table per vendor, keyed by model key, with each id's facts as typed fields (`satisfies Record<OpenAiModelKey, OpenAiModelFacts>`). Derive each row's `match.ids` from it. The row matcher already takes `ids`.

### L2 [P3] Matrix docs cite curated rows by line number

- `docs/law/model-matrix-anthropic.md` cites `anthropic.ts:23`, `:267`, `:369`, `:428`, `:460`, `:481`, `:594` and `:854` (rows at :205-:207 and others). Today each still lands on or next to the cited cell: :428, :460 and :481 land on `turns: {`, one line above `cacheMinTokens`.
- Drift: any edit above a cited line moves it, and `tests/tooling/doc/comment-path-citations.repo.int.test.ts` resolves the path but not the line.
- Fix: cite the row by a stable anchor, such as the named constant or the row's `evidence.cite`, never by `:line`.

### L3 [P3] Curated facts restate matrix and vendor values by hand

- Every curated cell (windows, caps, effort lists, `cacheMinTokens`, prices) mirrors a line in a `docs/law/model-matrix-*.md` doc. The per-vendor int tests pin the cells against literals copied from the matrix, for example `tests/inference/capability/sources/openai-matrix-cells.int.test.ts:112-118` and `anthropic-matrix-facts.int.test.ts`. The test literal is then a third copy.
- Drift: a matrix edit fails nothing. A row edit fails only where a test copied that cell.
- Fix: no `tsc` mechanism exists for doc-to-code agreement. The cheapest guard is one test that parses each matrix table's "Ours" column and compares it with `curatedRows()` output. Without one, record in the matrix header that the rows are the truth and the matrix only reports.

### L4 [P3] A guesses list must match the patch it guesses

- `packages/inference/src/capability/sources/sibling-route/openrouter.ts:47-55`. The key-only match names `[context, window]` and `[input]` as hand-written guesses beside the patch that states them.
- Drift: if the whitelist gains a leaf (decision 6 names `maxInputTokens` and an output cap), a key-only copy of that leaf lands as a stated fact.
- Fix: derive the guesses from the patch with `statedLeafKeys("generation", patch)` (`record.ts:471`), mapped to `LeafPick`.

### L5 [P3] Leaf key tuples typed as bare strings

- `packages/inference/src/capability/synthesize.ts:40` (`CATALOG_SILENT_GENERATION = [["turns"]] as const`). `record.ts:471`, `:577` and `FoldWriter.catalogMiss` (`:725`) take `readonly (readonly string[])[]`.
- Drift: a renamed generation key turns the silent list into a no-op with no error. F6 is already wrong in content.
- Fix: `satisfies readonly BlockKeys<CapabilityBlocks["generation"]>[]`, and type the parameters by `BlockKeys` (type law 8).

### L6 [P3] Vendor parameter words split across two homes

- `packages/inference/src/capability/sources/advertised/openrouter.ts:26-31` declares `tool_choice`, `structured_outputs` and `logprobs` locally. `TOOLS_PARAMETER` and `PARALLEL_TOOL_CALLS_FIELD` come from `@orb/contracts/inference`, and the sampler words come from `DEFAULT_SAMPLER_KEYS` (`shared.ts:41-51`).
- Drift: LiteRouter's reader reads the same vocabulary (`shared.ts:32-33`), and a second reader that spells these words again can diverge. Standard 8 says a body key is spelled once.
- Fix: move the three words beside `TOOLS_PARAMETER` in contracts and import them.

### L7 [P3] The logprobs row lists the Claude-serving providers by hand

- `packages/inference/src/capability/sources/curated/anthropic.ts:1140` lists `["anthropic", "claude-sub", "claude-api"]`.
- Drift: a new built-in row that serves Claude on the Messages or agent-sdk wire keeps the floor's logprobs fact. The planner would then send a `logprobs` ask that the wire has no field for. That ask is dropped with a warning, which is loud but wrong.
- Fix: match on `wire` (`WIRE.anthropicMessages`, `WIRE.agentSdk`), the fact the cite actually states ("the POST /v1/messages body has no logprobs field").

### L8 [P3] Composition order is file order, checked by nothing

- `packages/inference/src/capability/sources/curated/loader.ts:28-47` and every row file. "A later row refines an earlier one" holds by position. Several rows depend on it by comment: `anthropic.ts:913-914`, `openai.ts:735-760` and the `local-servers.ts` "composed LAST" header.
- Drift: moving a row, or a new import order in the loader, silently changes which fact wins.
- Fix: the per-vendor matrix tests catch the cells they pin (L3). For a general guard, a test can fold each vendor's swept ids twice, once in file order and once with sibling rows that do not overlap shuffled, and assert identical capabilities.

## Suspicions (not reported as findings)

- `sources/advertised/google.ts:26-28`: a listed `thinking: true` states `{ enabled: true }` with no mode. On an id whose curated mode is the family's `none` (a future `gemini-5-*`), the fold is `mode none, enabled true`. The planners read `mode === "none" || !enabled` as off (`plan/reasoning.ts:877`), so this fails closed, but the pair contradicts itself. Not probed on a live list.
- `curated/deepseek.ts:82-98`: the window row matches `deepseek-chat` on every provider, so a router's `deepseek-chat` that serves another model reads the direct API's window when its own list is silent. The header says this is deliberate ("a MODEL row … matches the model alone").

## Not verified

- Every curated cell against every `docs/law/model-matrix-*.md` line. I spot-checked the anthropic `cacheMinTokens` table, the Gemini budget rows and the OpenAI o-series note, and relied on the per-vendor matrix int tests, which passed.
- The `docs/law/*-api-surface*.md` probe captures behind each cite: not re-read.
- Whole-tree typecheck, lint and depcruise were not run (box in use by the owner's pre-push).
- F1's effect on a real connection: no shipped route both serves a floor window and states an input cap.

Probes: `/tmp/claude-1000/s/543703579903/scratchpad/cr1-probe.ts` and `cr1-probe2.ts`, run with `node --experimental-strip-types` from `packages/inference`, deleted after the run.
