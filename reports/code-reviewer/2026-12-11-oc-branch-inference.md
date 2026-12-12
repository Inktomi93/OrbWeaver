# OC branch `model-facts-batches-2026-12-10`: inference and embeddings half

Verdict: not blocking. Every claimed red reproduces on the intended assert. The trial merge with main is green on the touched suites. Four P3 findings and one merge-resolution instruction.

Scope: 3f164e752a a3b78f1bfb 66c77d45d3 7de1570313 a71452e7d0 921351cfc5 06c6d53a12 6a631aa65f a0566523b3 3beb15fba1 21ea8c1649 1643ec22a6 44cb419581, and the body-shaping hunk of 7a28683c6e. I gave commit messages, item evidence and earlier reports no weight. Every verdict below rests on a run from this session.

## What I ran

- Throwaway worktree at the branch head (7a28683c6e). Ran 29 touched suites: 379/379 passed.
- 19 planted production breaks via `/tmp/claude-1000/s/543703579903/scratchpad/cr-plants.py`. Each one replaces a line in package source, runs the named suite, then restores the line. Results are in the table under A3.
- Two scratch probes, deleted afterwards: one for the response-map usage carry, one for the router served-tier note.
- Trial merge: `git merge-tree --write-tree main model-facts-batches-2026-12-10`. I wrapped the result in an unreferenced commit, checked it out in a scratch worktree and resolved my half's four conflicts (see A4).
  - 33 suites: 406/406 passed. This includes `corpus-fixture-freshness`, `corpus-fixture-schema`, `reasoning-hidden-display` and `effective-knobs`.
  - `pnpm test:tools tests/tooling/inference-turn-steps.test.ts`: 30/30.
  - `pnpm typecheck packages/inference/tsconfig.json packages/contracts/tsconfig.json`: exit 0.
- Vendor check: read `developers.openai.com/api/docs/guides/reasoning` with `webread` (http-markdown) and the `@ai-sdk/openai` 4.0.130 dist catalog.
- Both worktrees are removed.

## A1. Items

| Item | For | Closing sha | Done line, clause by clause |
| - | - | - | - |
| 5218 | A malformed reranker head file fails as the typed head error | 3f164e752a, 6a631aa65f, a0566523b3 | A non-JSON config is a ProviderError naming the file: MET (`st-head.ts:98`; P4 red). A non-JSON safetensors header is the same: MET (`st-head.ts:68`; P4b red). Both tests run through `executor.rerank` with the cache seeded. |
| 5219 | A malformed agent-sdk init frame or session id is non-retryable | a3b78f1bfb | Init frame missing its key source is `invalid`/non-retryable: MET (`verify.ts:24`; P5 red). Init frame missing its session id: MET (`verify.ts:21`; P5b red). Non-uuid session id is the malformed-message refusal: MET (`wire-read.ts:21`; P5c red). Deviation: the init-guard message is `initFrameMissingMessage`, not `MALFORMED_EXTERNAL_MESSAGE`. Kind and retryability match. |
| 5221 | A minimal effort on agent-sdk warns that it rode as low | 66c77d45d3 | Sends low and warns: MET (`reasoning.ts:904`; P3 red). An unstated effort carries none: PARTIAL. The case `reasoning.int.test.ts` (`first("agent-sdk", unlisted, {})`) cannot fail: P3b removed the `effortAsked` guard and the suite stayed green (F4). |
| 5216 | A greeting-first chat that diverges entirely reseeds instead of forking | 7de1570313, a0566523b3 | Frames unit test: MET (`frames.ts:288`; P1b red). Session-cache case reseeds: MET (`store.ts:208`; P1 red). User-first branch still forks: MET (frames test). Swipe-back re-adopts: MET (lineage test, now `readopted`). |
| 5217 | A response-mapped reply keeps cached tokens, model and fingerprint | a71452e7d0 | JSON and stream carry all three: MET (`fetch.ts:129-136`, `:169-172`; P2 and P2b red). A reply with none reshapes as before: MET. The same carry is incomplete for other usage fields (F2). |
| 5210 | A Messages turn served on a priced tier notes the tier | 921351cfc5, 3beb15fba1 | Non-standard tier notes: MET (`chat.ts:454`; P6 red). Standard and unnamed tiers stay silent: MET. Turn-step table now reads `runs`: MET (`inference-turn-steps.ts:68`). The note is not gated by route (F1). |
| 5213 | Two-day review tests go red on their named breaks | 06c6d53a12 | F2 turn-steps reads the syntax tree: MET (main fixed the same, see A4). F3 copied tie rule removed: MET, but the branch also dropped the whole-route ranking check; main's version keeps an invariant. F4 doctored clamp case: MET through the report's "say why" option (comment at `native-wire-route.int.test.ts:160`). F5 decode case: MET (P7 red). F6 literals imported: MET. F7 terminal-tools reads unsent: MET (P8 red). |
| 5214 | The embedding rebuild confirm names a cause; old generations gain facts | 21ea8c1649 | Unnamed move gets a sentence: MET (`embedder-rebuild.ts:65`; P10c red). Live pre-column generation gains facts: MET (`generation.ts:259`; P10 red). Replay test checks every rebuilt column: MET. Fault test asserts the full structured detail: MET. Leaf reasons drop markup: MET (P10b red for the sentinel). The new confirm sentence is user-facing, so it goes to ux-reviewer. |
| 5147 | OpenAI pro reasoning mode on Responses | 1643ec22a6, 44cb419581 | Sends `mode: pro` where the row states it: MET (`model.ts:322`; P9 red; curated row `openai.ts:515`, resolved by `openai-responses-tools.int.test.ts`). Drops by name elsewhere: MET (`request.ts:285`; P9b red). D41/D68 apply: a single-route connection that states no modes strips the hidden ask silently, so the named drop appears only where some route states modes. |
| 5220 | Evidence only | 074e493497, 55decaefe1 | Spot-checked the claim that no curated row scopes input by api or wire beyond the three named: confirmed by a scan of `capability/sources/**`. |

5208 and 5234 are client items; the sibling reviewer has them.

## A2. Law and precedent

- 5147 against the vendor. The guide says: "GPT-5.6 and GPT-6 models support standard and pro reasoning modes in the Responses API"; mode and effort "are independent"; "Existing Pro model IDs keep their current behavior". It also shows pro on `gpt-6.2-sol`, so GPT-6.x is in scope.
  - The row regex `^(?!.*-pro)(openai/)?gpt-(5\.6|6)([.-]|$)` matches that set and excludes `-pro`.
  - The regex also matches the `*-healthcare` G17 ids (`model-matrix-openai.md:50`), which the guide does not name. Suspicion S1.
  - `@ai-sdk/openai` 4.0.130 catalogs `reasoningMode` only for ids up to gpt-5.5. The commit's "stale catalog" premise holds.
  - `openai-api-surface.md:163` and `:224` already state `reasoning.mode`.
  - The matrix records no mode axis (F5).
- 5147 against D41. `reasoning_mode_dropped` has an emit site (`request.ts:286`), as D41 requires of every `WARNING_CODE` member.
- 5210 against siblings: see F1. The Anthropic surface law lists `service_tier` as `standard|priority|batch` (`anthropic-api-surface-replies.md:75`). No ADR rules on the served-tier warning, so no amend was owed.
- 5221 against D41. The warning fires only when the turn states the effort. That matches D41's "only where the turn states it".
- 5216, 5217, 5218, 5219: no ADR touched; file headers are honored.

## A3. Shortcut hunt and planted breaks

| Plant | Production line broken | Suite | Result |
| - | - | - | - |
| P1 | `store.ts` stub flag forced to false | session-cache-lineage | red (forked, expected reseeded) |
| P1b | `frames.ts` back to `shared >= 1` | seed-fold, lineage | red |
| P2 | `fetch.ts` details carry removed | reply-reshape-carry | red (2) |
| P2b | `fetch.ts` model carry removed | reply-reshape-carry | red (2) |
| P3 | agent-sdk clamp warning off | reasoning.int | red |
| P3b | `effortAsked` guard removed | reasoning.int | **green** (F4) |
| P4 | `readJson` back to `JSON.parse` | st-head-load | red |
| P4b | safetensors header back to `JSON.parse` | st-head-load | red |
| P5 | init guard back to plain Error (apiKeySource) | turn-failure.int | red |
| P5b | same for session_id | session-id.int | red |
| P5c | header `session_id` back to `z.string()` | wire-read | red |
| P6 | tier note push removed | chat-wire.int | red |
| P7 | capped-body decode skipped | error-body-scrub | red |
| P8 | `offSent` back to the old trait | reasoning.int | red |
| P9 | mode removed from the body patch | responses-turn.int | red |
| P9b | mode resolve never drops | chat-knob-folds, responses-turn | red |
| P10 | generation upsert back to do-nothing | space-facts-preview | red |
| P10b | sentinel compare removed | embed-space-facts.contract | red |
| P10c | unnamed-cause sentence removed | embedder-rebuild | red |

- No suppressions, casts, `any` or widened exemptions in the diff.
- `wire-read.test.ts` and `reply-reshape-carry.test.ts` import deep modules, but both are already on the depcruise test-reach list (`.dependency-cruiser.ts:1107`, and the `fetch.ts` row).
- 7a28683c6e carries an inference test hunk inside a client-titled commit. The hunk is sound: `nonEmpty` stops a vacuous `.some`. Only its placement is a hygiene note.

## A4. Collision with main

`merge-tree` lists 13 conflicted paths. Four are in this half:

- `packages/contracts/src/inference/capability/embedding.ts`
  - Main added a `label` to each leaf, plus `embedLeafLabel`.
  - The branch removed the markup from each reason.
  - Resolve to main's labels with the branch's reasons. I verified this resolution: it is green.
- `packages/contracts/src/inference/embed-space-facts.ts`
  - Both sides changed the import line. Keep both imports.
- `tests/inference/route/route-choice.int.test.ts`: semantic collision, the same F3 fixed twice.
  - Main (e10c743cd1) replaced `gaveUpPick` with the `giveUpPickBroken` invariant.
  - The branch deleted that check and the whole-route ranking check.
  - Take main's file.
- `tests/tooling/inference-turn-steps.test.ts`: semantic collision, the same F2 fixed twice.
  - Main (0322aedec9) also reads property-access calls.
  - Take main's file.

Auto-merged files with no semantic clash: `plan/reasoning.ts` (main's hidden-display changes are disjoint from the branch's agent-sdk clamp and `offSent`), `error-body-scrub.test.ts` (main's whole-read cap change keeps the branch's cut-tail case green), `chat-wire.int.test.ts`, `reasoning.int.test.ts`, `preset/index.ts`, `space-facts-preview.int.test.ts`.

The corpus republished by 44cb419581 still passes freshness and schema on the merged tree. The remaining conflicts are client paths, `docs/work/README.md` and `scripts/review-mirror.py`; they belong to the sibling reviewer and the orchestrator.

## A5. Findings

### F1 (P3): the served-tier note fires on router Messages routes whose cost the router reports

- Where: `packages/inference/src/backends/anthropic-messages/chat.ts:454`, `iterations.ts:75`. Items 5210, 921351cfc5 and 3beb15fba1.
- The precedent: the openai-compat sibling warns only on a route that states `features.serviceTierStandard` (`openai-compat/service-tier.ts:19`), because "a router bills and reports the tier it was asked for".
- The Anthropic copy has no gate, and the Messages wire also serves OpenRouter, LiteRouter, DeepSeek, vLLM and the local servers (`builtin-providers.ts:151,308,435,521,571,632,700,770`).
- Probe: an `OPENROUTER_MESSAGES` turn with `usage.service_tier: "priority"` and a router `cost` of 0.0123 recorded `costUsd 0.0123, costProvenance "measured"`. The same turn carried the warning "its cost is recorded at the standard rate", which is false.
- Class: the Google runner is also ungated (`google/chat.ts:65`) and LiteRouter offers a Google route (`builtin-providers.ts:334`).
- Effect is code confirmed. Whether a live router echoes `usage.service_tier` on Messages is unproven.
- Fix: one gate in `servedTierWarning` callers, keyed like openai-compat.

### F2 (P3): the response-map rebuild still drops usage fields the usage reader reads

- Where: `packages/inference/src/backends/language-model/fetch.ts:122-137`. Item 5217, commit a71452e7d0.
- The reader (`openai-compat/usage.ts:31-48`) reads `completion_tokens_details.reasoning_tokens`, `cache_read_input_tokens` and `cache_creation_input_tokens`. Through `raw`, `reportedCostOf` (`language-model/result.ts:93`) also reads `usage.cost`.
- Probe: a one-path map (`reasoningPath`) over a reply carrying all four reshaped to `usage: {prompt_tokens: 20, completion_tokens: 9}`. Every one of the four was dropped.
- Consequences:
  - The item's own case (a route that renames its reasoning field) loses its reasoning-token count.
  - A NanoGPT Claude reply loses its cache counts, which NanoGPT reports only top-level (`usage.ts:9-10`).
  - A router's reported cost falls back to an estimate.

### F3 (P3): duplicated literals the change set introduced

- `SYSTEM_FINGERPRINT_KEY` (`fetch.ts:61`) restates `SYSTEM_FINGERPRINT_WIRE_KEY` (`openai-compat/system-fingerprint.ts:19`). language-model cannot import openai-compat, so the home is `contract/wire-vocabulary.ts`.
- After the "one builder" refactor, `STANDARD_TIER = "standard"` still lives twice (`anthropic-messages/iterations.ts:70`, `google/chat.ts:61`).
- Commits a71452e7d0 and 3beb15fba1.

### F4 (P3): the "unstated effort carries none" case cannot fail

- Where: `tests/inference/plan/reasoning.int.test.ts`, the line `expect(first("agent-sdk", unlisted, {}).warnings).toEqual([])`. Item 5221.
- P3b removed `args.effortAsked` from `reasoning.ts:904` and the suite stayed green: with no stated effort, `resolved.effort` is never `minimal`.
- The guard is D41 law and is right. The case is decoration. It needs a state where a default effort resolves to `minimal`, or it should be dropped from the item's proof list.

### F5 (P3): the OpenAI model matrix has no execution-mode axis

- Where: `docs/law/model-matrix-openai.md`. Item 5147.
- The matrix claims every axis per model. The new curated fact (`openai.ts:515`) has no matrix cell, no state and no probe id there.
- The probe that backs it (`req_9029269e2f8a4511afc74635df92e44a`, gpt-6-luna 200) is recorded only in `reports/inference-reasoning-audit/2026-12-08-verified.md:246`.

### Suspicions

- S1: the 5147 row matches the `*-healthcare` ids. The guide does not name them and no probe covers them.
- S2 (5213 F7): when the user's own body decides `enable_thinking`, the trait reads not-off even if that body sends false (`reasoning.ts:773`, `:788`). The old rule over-reported off; the new one may under-report it. No probe.
- S3 (5214): the unnamed-cause sentence lists four possible causes, though the generation row records `connectionId`, so "another connection" is knowable. This is user-facing copy: route it to ux-reviewer.

## Not covered

- Client half: params-deck, preset nav, adjustment notice, the client conflicts, 5208 and 5234 (sibling reviewer).
- No whole-tree runs: no depcruise, no all-world typecheck, no lint.
- No live vendor probes, so F1's live effect and S1 are unproven.
- Typecheck covered only the inference and contracts programs on the trial merge.
