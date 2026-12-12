# 5243 capability, catalog and planner facts: lane report (2026-12-11)

## Survey

codegraph: worktree index built (`scripts/worktree-codegraph-index.sh`). `codegraph_explore` and `codegraph_callers` were
not run as MCP calls this leg: the tools were not surfaced to me, so I read each file whole and used `rg` for callers.
That is a gap against the lane skill. Callers were established by `pnpm typecheck packages/inference/tsconfig.json
tsconfig.node.json` (each signature change was found by tsc: `OutputRoute.wire`, `ResolvedCacheConnectionView`) and by the
full `tests/inference` run (340 files).

## FIXED

Capability-catalog report
- P2-1 paged list: `packages/inference/src/backends/wire/list-dial.ts` (new): `readPagedList`, `listBaseUrl`, `listHeaders`,
  `modelsDialOf`. Anthropic reader (`catalog/readers/anthropic.ts`) and Google reader (`catalog/readers/google.ts`) lose their
  copies of `dialUrl` and the cursor loop. Google now carries the row's headers (red below).
- P2-2 row policy: `STATED_FLAG`, `STATED_TEXT`, `STATED_NUMBER` live in `catalog/rows.ts` beside `STATED_LIMIT`/`STATED_DATE`;
  Google and OpenRouter rows decode field-tolerant; Google reports refused limits (`reportRefusedLimits`).
  Anthropic's private `FLAG` stays: it is a `{ supported }` wrapper, a different shape from a bare flag.
- P2-3 OpenRouter price bound: `perMTokOrNull` applies `plausiblePerMillion` (now exported from `catalog/endpoint-hosted.ts`).
- P2-4 `effortLevelsOf` (`capability/sources/advertised/shared.ts`, exported from `#capability`): used by advertised
  OpenRouter, Anthropic, OpenAI-compat and the NanoGPT and DeepSeek readers. OpenRouter's null/unknown allowlist states
  nothing. The per-model o3-pro row in `measured/openrouter.ts` is deleted; the curated `^(openai/)?o3-pro$` row now holds.
  OpenAI-compat keeps `effortLevelsOf(values) ?? []`: its descriptor is the server's whole list, and an on/off-only model
  states no levels (`tests/inference/plan/reasoning.int.test.ts` "on/off-only model").
- P3-2 `listedTools` renamed `toolsPatchOf` in advertised/openrouter.
- P3-1 `refusedToolCells` (`packages/contracts/src/inference/features.ts`) used by `capability/floor.ts` and advertised/openrouter.
- P3-3 `capability/sources/ranges.ts`: probability, penalty, OpenAI temperature, Mirostat mode/tau. Vendor-bent spans stay.
- P3-4 `listedKnobs` reads `DEFAULT_SAMPLER_KEYS`.
- P3-6 `POSITIVE_INT` in detect, ollama, lm-studio, llama-cpp, koboldcpp.
- P3-7 OpenRouter `Math.max` clamp and openai-compat `cap < 1` guard deleted (every reader goes through `STATED_LIMIT`).
- P3-10 curated Google: the compat `mandatory` row and the compat Gemini 3 sampling row deleted (the later rows state the same sets).
- P3-12 `OPENAI_MAX_TOOL_DEFINITIONS`. P3-13 one `wire: "agent-sdk"` spelling. P3-14 `TEXT_REPLAY_MODELS` shared.
- P3-16 `warnOf(provider)` in `catalog/listing.ts`.
- Evidence: `curated/anthropic.ts` cites `Sampler probe capture`; family-base cite lists the three added models; banked in law docs:
  `docs/law/openrouter-api-surface.md` (Probe log: or-echo-opus5, or-echo-opus48, or-echo-gpt5, wire-fixes-or-echo, sonnet 5.5
  effort/tool-choice/messages ids, or-reasoning-exclude controls), `docs/law/model-matrix-anthropic.md` (Probe capture:
  haiku-4-5 system row, fable-5-2 PELICAN ids), `docs/law/deepseek-api-surface.md` (ds-probe4). The rows copy what the cite recorded; I did not re-run the probes (no key spend).

Plan-resolve report
- P2-1 `contract/usage-frame.ts` `cacheAxesOf`, used by `backends/openai-compat/usage.ts` and `plan/media.ts` `imageReplyAccounting`
  (image schema gains the two top-level Anthropic keys).
- P2-2 `modelsDialOf` used by `roles/catalog-warms.ts`, `catalog/listing.ts`, and the two backend `dialOf`s:
  `backends/anthropic-messages/index.ts` and `backends/google/index.ts` (5241 hunks, named).
- P3-1 `NO_STAMP_SEED_DROP` and `STAMP_UNLANDED_SEED_DROP` beside `prefillSeedDrop` (`contract/chat.ts`); `plan/turns.ts` and
  `backends/openai-compat/body.ts` (5241 hunk) read them.
- P3-3 `MIN_THINKING_BUDGET` names the two 1024 floors in `plan/reasoning.ts`.
- P3-4 `isForced` exported from `plan/tools.ts`, `FORCED_MODES` deleted.
- P3-5 `WARNING_CODE.*` everywhere in plan/reasoning, request, sampling, cache, resolve/embed; `droppedKnob` in `plan/sampling.ts`.
- P3-6 second clause of `staticVerdict` deleted (`registry[wire]` already folds `BACKEND_DEFS.needs`).
- P3-7 `SIDE_GEN_POSTURE` exported from `contract/chat-posture.ts`; `roles/side-gen.ts` and `openai-compat/diagnostics.ts` (5241 hunk) use it.
- P3-8 both `errorMessage` calls in `roles/catalog-warms.ts` go through `scrubbedReason`.
- Attachment-fit lead: confirmed. SDK dist `@ai-sdk/anthropic@4.0.115` `index.js:3620-3630` passes any `image/*` through; the API
  takes four types (`docs/law/anthropic-api-surface-replies.md`, Multimodal input); the assets door stores `image/apng`. The
  anthropic verdict now carries only `ANTH_IMAGE_MEDIA_TYPES` (5242 may touch this file; hunk is the `anthropic:` entry).
- plan-resolve P2-4 verbosity (coordinator request): folded route feature `verbosityField` (`packages/contracts/src/inference/features.ts`
  schema, key tuple, four wire defaults from `WIRE_HAS_VERBOSITY_FIELD` in `wires.ts`, fold), client leaf row
  (`client/src/lib/endpoint-feature-leaves.ts`), server `legacy-features.ts` rows, `ResolvedCacheConnectionView.features` Pick
  (`contracts/src/inference/cache-policy.ts`), `OutputRoute.features` Pick, `server/.../connection/verbs/resolve.ts`, testkit
  `resolved-connection.ts` and `makeOutputRoute`. `resolveVerbosity` (`plan/request.ts`) drops on the feature. Every reader of
  `outputCapRequired` (9 files) was grepped and carries the new leaf; `plan/reasoning.ts:444` only consumes it.
  The wire-table first attempt was refused by `orb/no-route-identity-branch` and removed.

## Red evidence
- `tests/inference/catalog/list-row-policy.int.test.ts` (new): with the production changes undone (price bound, `STATED_FLAG` on
  `supports_max_tokens`, Google `STATED_*`, `listHeaders` row headers) 4 of 5 cases failed (`expected 10000000 to be null`; row
  `vendor/odd` dropped; `gemini-odd` dropped; `x-gateway-tenant` null); the cursor-repeat case is a positive control that passes on both.
- o3-pro: with the measured row deleted and `effortLevels ?? [every level]` restored in advertised/openrouter,
  `tests/inference/resolve/advertised-reasoning-fold.int.test.ts` "o3-pro on OpenRouter offers the three levels" failed; green with the fix.
  `advertised-readers.test.ts` now pins `levelsOf(null)` and `levelsOf(["turbo"])` as undefined.
- `tests/inference/roles/attachment-verdicts.int.test.ts` new case: red `['carried','carried','carried']` vs `['carried','withheld','withheld']`.
- verbosity: `tests/inference/resolve/chat-knob-folds.test.ts` per-wire case; with the `hasField` read removed in `plan/request.ts` the anthropic-messages and google-generative-ai cases fail, chat-completions passes.
- image cache: with `plan/media.ts` reading only `input?.cached_tokens`, `router-images-wire.int.test.ts` fails `expected [100, null, 8] to equal [100, 40, 8]`.

## REFUSED, with evidence
- capability P3-5 (parameter-name literals): `TOOL_CHOICE_PARAMETER`, `STRUCTURED_OUTPUTS_PARAMETER`, `LOGPROBS_PARAMETER` are already named constants read in one file (`advertised/openrouter.ts:25-33`); the no-magic-strings rule asks for a constant where a string is used in more than one place.
- capability P3-6 `llama-cpp-props.ts:16`: `n_ctx: z.number().int()` is deliberately lenient; a zero must not fail the whole `/props` read that detection shares, and `llama-cpp.ts:82-84` rejects it at the one use.
- capability P3-8: not a duplicate. A non-thinking Claude keeps the family base's `replay: "signed"` because the Anthropic wire replays signed blocks; Google's row has `replay: "none"`. The rows are per-vendor data.
- capability P3-9: ladder order is ruled (`packages/contracts/src/inference/evidence.ts:12`, advertised over curated). Marking the OpenRouter output fallback as a guess needs a new leaf pick for `output.modalities`, a contracts change that only labels the value; it does not unseat the curated one. Reported, not built.
- capability P3-10 budget range: 1024..24576 is Google's OpenAI-compat mapping, 128..32768 is the native wire's own Pro range (`docs/law/model-matrix-google-gemini.md`); different wires, not a restatement.
- capability P3-15 single flight: `mirror.ts` and `joined-warm.ts` differ in the one thing the refcount is for (per-waiter abort); a shared keyed helper would carry both shapes behind a flag.
- capability P3-17 carriable input: the sweeper marked the fallbacks as forced; the shared core is one call.
- plan-resolve P3-9 cache-policy input: Google's `false` is the wire fact (no response replay), Anthropic and openai-compat read `responseReplaySupportedFor(connection)`; the builders sit in three backend files other lanes own.
- plan-resolve P3-3 reserve algorithms: `clampBudgetToOutput` (budget inside the cap, fixed 512) and `fitBudgetBeside` (budget beside the cap, half the visible cap in 1024..4096) answer different questions; only the shared 1024 minimum was named.

## Owed / deferred
- capability P3-11 (model-id sets restated by hand in curated openai, google, anthropic): not done. Merging inline alternations without a per-id match table can move an id between rows; needs its own item with a table test.
- Probe names `or-echo-opus5`, `wire-fixes-or-echo`, `ds-probe4`, `or-echo-gpt5` now have law rows copied from their cites; no live re-run.
- Route-selection side effect (flag): with `verbosityField`, a Google connection whose row states `verbosity` now selects the compat route (the native route counts a `verbosity_dropped`). No shipped Google or Anthropic row states verbosity (`rg verbosity packages/inference/src/capability/sources/curated` hits only `openai.ts`), so only a user-declared row sees it.
  The deleted test `generation-config.int.test.ts` verbosity case drove exactly that fixture.
- DEAD: the two backend verbosity warnings (`backends/anthropic-messages/chat.ts:197`, `backends/google/options.ts:100`) can no longer fire (the funnel strips the level first); delete them and 5241's helper at merge.
- Capability readout (`controlOfferOf`/`statesKnob`) still offers verbosity from the capability alone; projecting the wire fact into the capability (floor) is not built.
- `pnpm unwired`, whole-tree eslint, `pnpm test` whole tree: orchestrator's.

## Follow-up commit (coordinator gaps)

- Readout: `verbosityField` is read in `capability/floor.ts` (route-facts floor): a route without the field folds `verbosity` to `[]`, so `statesKnob` refuses it in `presetCarriageOf` and the funnel drops it with `verbosityDropped`. The funnel's own `hasField` parameter and the `verbosityField` members of the `OutputRoute` and cache-policy Picks were removed (one home). Test `tests/inference/plan/preset-carriage.int.test.ts` (verbosity offered per route, anthropic, google, vllm): red with the floor line returning `verbosity` unchanged, green with it.
- Catalog P3-11: named sets `GPT4_FAMILY_IDS` (openai.ts), `GEMINI_ID`, `GEMMA_4_ID`, `NOT_CHAT_ONLY`, `NOT_CHAT_ONLY_COMPUTER_USE` (google.ts), `OPUS_4_8` (anthropic.ts). The two Computer Use rows now name their variance. `tests/inference/capability/sources/curated/curated-id-rows.int.test.ts` resolves 1417 corpus ids (law-doc and row-file ids, router prefixes, `-image`, `-computer-use`) over 14 routes against digests captured before the refactor: red when a `tts` term is dropped from `NOT_CHAT_ONLY`, green otherwise.
