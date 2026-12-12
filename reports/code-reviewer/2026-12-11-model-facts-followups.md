# Review: model-facts follow-up batch (5225, 5235, 5236, 5237, 5238)

Branch `wt/agent-afb32c4d734c56970`: `b7c72da861` (5225, 5235, 5237, 5238) and `6bd163b7b6` (5236). Merge base `ff5019d8cf`; main at `3390c0438c`. The lane report got no weight; every verdict below rests on a check run in this session.

Verdict: **not blocking on correctness. Four P2s go back to the lane** (two tests that are missing, one dead branch, one hole in the mint). One P2 is a merge-commit fix for the orchestrator: the matrix line cites go stale on merge.

## Method

- Two throwaway worktrees. `cr-branch` was detached at `6bd163b7b6` and took the plants. `cr-merged` was detached at `823a95864b`, a commit built from `git merge-tree --write-tree main wt/agent-afb32c4d734c56970` (tree `7014e271`). Both were bootstrapped by the post-checkout hook, and both were removed after use.
- Every plant was restored with `git show HEAD:<path> > <path>`. `git status --short` was clean after each one.

## A1. Done-when, clause by clause

### 5225: a top-level frame type outside the SDK union is witnessed

| Clause | Verdict | Evidence |
| - | - | - |
| Dispatch witnesses an undeclared frame type under `"frame type"`, with the raw type as the name | MET | `turn-stream.ts:137-140` adds `SYSTEM_FRAME_KIND` (`= "frame type"`, `:435`) with `unmodelledFrameType(message)` |
| The raw type is read through a `wire-read.ts` helper, not a cast | MET | `wire-read.ts:243-245` (merged) is `headerSchema.parse(message).type`. `assertSdkMessageRead` (`:279-281`) parses the same `headerSchema` before dispatch (`turn-stream.ts:57`), so the re-parse cannot throw. That holds on the merged tree too, where main widened `session_id` |
| The debug line for named-unread types stays | MET | `turn-stream.ts:130-136` |
| The switch stays lint-exhaustive over the declared union | MET | Plant: deleted `case "conversation_reset":`. `pnpm lint:eslint turn-stream.ts` failed with `111:11 Switch is not exhaustive. Cases not matched: "conversation_reset"`. The rule runs without `considerDefaultExhaustiveForUnions` outside `tooling/src/eslint/**` (`eslint.config.ts:1109`). Clean file: exit 0 |
| A turn-guards case is red before and witnessed after | MET | Plant: replaced the witness add at `turn-stream.ts:139`. `turn-guards.int.test.ts` failed with `expected [] to deeply equal [ 'a_future_frame' ]`. Restored: green, and green on the merged tree |
| Section suites stay green | MET | `pnpm test tests/inference/backends/agent-sdk` (merged tree) is inside the 59-file green run below |

### 5235: a scoring corpus responder stores logprobs

| Clause | Verdict | Evidence |
| - | - | - |
| `variant-wire-logprobs.ct.tsx` passes with no `getVariantWire` override, reading scores stored from a corpus reply | MET | The override is gone from the diff; the route now serves the production procedure (`serveCorpusProcedures(h.caller, [...SHELL_READS, "chat.getVariantWire"])`). `CT_PORT=47391 pnpm test:ct` on the merged tree: 2 passed. Production plant: `provider-bridge.ts:178` stops forwarding `result.logprobs`. Result: the scored case fails (`toContainText` on the token lines), the no-scores case passes, as it should. Restored and clean |

The CT gets its scored state from production doors (`connection.create` with a declared `logprobs.maxDepth`, `setBinding`, `chat.send`), not from overriding a read. `corpus-provider.test.ts` covers the responder's on/off switch.

### 5236: close the probeWidth empty-vector branch with a type

| Clause | Verdict | Evidence |
| - | - | - |
| The branch is gone behind a type | MET | `generation.ts:87` is `const [vector] = result.vectors;`. Plant: `SoleEmbedResult.vectors` changed to `readonly [Float32Array \| null]`. `pnpm typecheck tsconfig.node.json packages/server/tsconfig.json` failed with `generation.ts(88,7)` and `(89,54) 'vector' is possibly 'null'`, plus red in `sole-embed.int.test.ts(54)` and `sole-embed.test-d.ts(17)`. Restored |
| Fix the stale `@subject` in `width-probe-failure.int.test.ts` | MET | The `embed-failure.ts` subject line is removed |

The clauses are met, but the ruling's construction has gaps. See A2 and findings P2-1 through P2-4.

### 5237: OpenAI matrix rows for o3-pro and the codex ids

| Clause | Verdict | Evidence |
| - | - | - |
| Each id has a matrix row | MET | `model-matrix-openai.md` gains "Efforts of o3-pro and the codex ids". The facts match the resolved efforts that `openai-matrix-cells.int.test.ts:139-151` asserts (green on the merged tree) |
| Whose cite resolves | MET on the branch, **NOT MET after merge** | On the branch, `:690-697`, `:698-705` and `:706-713` are exact. Main inserts 17 lines at `curated/openai.ts:512` (the execution-mode row), so on the merged tree the rows sit at `:707-714`, `:715-722` and `:723-730`. Finding P2-5 |
| The curated rows point at it | MET | All three curated rows and the measured OpenRouter o3-pro row cite the section |

### 5238: the reply capture's display cap has a test

| Clause | Verdict | Evidence |
| - | - | - |
| The mutant is killed by `pnpm test:mutation` on `capped-body.ts` | PARTIAL | As literally written, the command does not kill it. `pnpm test:mutation packages/inference/src/backends/http/capped-body.ts:83-83` gave `NoCoverage=1 Killed=0`, because the new case sits in `tests/inference/backends/language-model/reply-body-guard.test.ts`, outside the mirror. With `--with tests/inference/backends/language-model/reply-body-guard.test.ts` the result was `Killed=1`. The behaviour is guarded; the item's stated proof does not reproduce. Finding P3-1 |

## A2. The 5236 design

- **The closure holds at the consumer.** The nullable plant above turns `tsc` red at the probe. The sole paths contain no cast. The only new `as` is the `nonBlankLiteral` mint (`kit/strings/index.ts:396`), plus `task: "embed" as const`, which mirrors the existing general Google path. The executor's `embedSole`/`imageEmbedSole` bodies throw nothing. `soleOf` (`wire/embedding-input.ts:23-29`) throws on a reply count other than one. That is a parse of external input, as the ruling asks.
- **No dead throw moved, but a dead catch was left behind.** `EmbedFailedError` has one maker, `embedFailure` (`substrate/embed-failure.ts:10`). After this change its callers are `store.ts:62` and `store-segments.ts:76`: `codegraph callers embedFailure`, confirmed with `rg`. Neither runs inside `prove`, whose try block calls only `pendingTargetMove` and `probeWidth` (`codegraph callees pendingTargetMove`: db reads, `spaceMoveOf`, `generationFor`). So `sync-target-generations.ts:71-73` can no longer be reached. Its TSDoc (`:67-69`) and the `embed-failure.ts:1` header still say the width probe makes this error. Finding P2-4.
- **`SoleEmbedResult` is a justified sibling, but it is spelled by hand.** A separate result type is right: its invariant differs, one non-null vector. Law 2 (`Spine-TypeScript-and-Patterns.md:60`, "never re-declare a shape by hand") applies, though. `providers/index.ts:37-40` re-spells `model: string` and the vector type instead of deriving them from `EmbedResult`, for example `Omit<EmbedResult, "vectors"> & { readonly vectors: readonly [NonNullable<EmbedResult["vectors"][number]>] }`. Finding P3-2.
- **Every embed-serving backend is covered.** Three wires serve `embed`/`imageEmbed`: `google-generative-ai` (`wires.ts:132`), `openai-compat` (`:147`) and `local-light` (`:177`). All three implement both sole methods, and `tsc` enforces that through `WireMethods` (`backend.ts:90-92`, which adds `SoleMethodOf<WireTask<W>>`). The merged-tree typecheck is green. Coverage by tests is uneven: findings P2-2 and P2-3.
- **The `unsafe-cast.ts` row is a legitimate entry with an untrue reason.** Its form matches the file's own rule, a brand's one minting seam under `MINT_RULING`, like `handle-key` and `role-floor`. But the reason "over a literal `tsc` read as not blank" is false. Finding P2-1.
- **`NonBlankText` in `@orb/kit/strings` is the right home.** It is a pure isomorphic string brand with no domain, so it belongs in `packages/kit/` under AGENTS "Type homes". The persona `PersonaImportName` brand is a domain name brand with its own predicate. It is a separate concept, not a second copy.

## A3. Plants

| Plant | Where | Result |
| - | - | - |
| 5225: drop the default branch's witness | `turn-stream.ts:139` | RED: `turn-guards.int.test.ts`, the new case |
| 5225: drop a declared case | `turn-stream.ts:134` | RED: lint `switch-exhaustiveness-check` |
| 5238: remove `.slice(0, ERROR_BODY_LIMIT)` (Stryker) | `capped-body.ts:83` | NoCoverage on the mirror. Killed with `--with reply-body-guard.test.ts` |
| 5236: `soleOf` accepts an empty reply | `embedding-input.ts:25` | RED: `sole-embed.int.test.ts`, the openai-compat case |
| 5236: `soleOf` accepts a reply with several vectors | `embedding-input.ts:25` | **GREEN**: 103 files, 653 tests (`sole-embed`, `tests/server/domain/embeddings`, `tests/inference/backends/{openai-compat,google,local-light}`). P2-3 |
| 5236: Google and local-light `imageEmbedSole` throw | `google/embed.ts:246`, `local-light/tasks.ts:306` | **GREEN**: `tests/inference` plus `tests/server/domain/embeddings` (324 files, 3210 tests). Also green: the targeted re-point set (`corpus-search-publication`, `tests/server/primitives/embedding-generation`, `tests/server/domain/{embeddings,connection}`, 76 files). A full `tests/server tests/support` run was stopped at 86 of 1217 files for time; none of its output carried the planted message. P2-2 |
| 5236: `SoleEmbedResult` slot made nullable | `providers/index.ts:38` | RED: tsc at `generation.ts:88-89`, `sole-embed.int.test.ts:54`, `sole-embed.test-d.ts:17` |
| 5235: the bridge drops logprobs | `provider-bridge.ts:178` | RED: the CT's scored case |

A side observation from the empty-reply plant: `width-probe-failure.int.test.ts` stayed green because its image-space probe goes through `runOpenAiCompatImageEmbedSole`. That path refuses through the older `soleItem` (`image-embed.ts:136`), not `soleOf`. Finding P3-3.

## A4. Merge risk

`git merge-tree --write-tree main wt/agent-afb32c4d734c56970` exits 0 with tree `7014e2710b`: **no textual conflicts.** Five files changed on both sides: `model-matrix-openai.md`, `agent-sdk/wire-read.ts`, `backends/wire/index.ts`, `curated/openai.ts` and `embeddings/persistence/generation.ts`. Semantic review of each:

- **`curated/openai.ts` with `model-matrix-openai.md`: a collision.** Main's 17-line execution-mode row at `:512` shifts the three rows the new matrix section cites by line. Finding P2-5.
- **`wire-read.ts`: no collision.** Main tightened `headerSchema.session_id` to `"" | agentSdkSessionIdSchema`. `unmodelledFrameType` reuses that same schema after `assertSdkMessageRead` has already passed it. The turn-guards case is green on the merged tree.
- **`generation.ts`: no collision.** Main's `onConflictDoUpdate` for `spaceFacts` sits in `resolveTargetGenerationAttempt`, away from `probeWidth`.
- **`embedding.ts`, `embed-space-facts.ts`, `generation.ts` (capability): no collision.** Main changed reason copy, added the `comparable` api sentinel and added `executionModes`. Nothing on the branch reads or implements those.
- **Typecheck on the merged tree** passed for `packages/{inference,kit,contracts,server}`, `tsconfig.node`, `tests-iso`, `tests-dom`, `world-node` and `world-browser` (exit 0). No main-side implementer of `ProviderExecutor`, `EmbeddingConnectionSnapshot` or a backend is missing the new methods.
- **Tests on the merged tree:** `pnpm test tests/inference/backends/agent-sdk reply-body-guard sole-embed tests/server/domain/embeddings corpus-provider.test openai-matrix-cells tests/kit/strings`: 59 files, 426 tests passed. The CT passed 2/2.
- **Lint on the merged tree:** `pnpm lint:eslint` over the 19 changed package, test and tooling files: exit 0.

## A5. Findings

### P2 (back to the lane before merge, except P2-5)

- **P2-1. `nonBlankLiteral` mints `NonBlankText` from any `string`.** `packages/kit/src/strings/index.ts:394`. When `Text` is `string`, `IsBlank<string>` evaluates to `false`, so the parameter type is `string` and anything passes. A probe program compiled clean (`tsc` exit 0) with all of these:
  - `nonBlankLiteral(userText)` where `userText: string`
  - `nonBlankLiteral(either)` where `either: "" | "x"`
  - `nonBlankLiteral("\v")`, `"\f"`, `" "`, `"　"`: whitespace that every backend's `.trim()` filter treats as blank, but that `WHITESPACE` (`:389`) does not name

  The positive control held: an `@ts-expect-error` on the `string` call was reported unused (TS2578), and `""` and `"  "` were refused. Today's producers are literals only (`generation.ts:71`, the tests), so nothing ships blank yet. But the type the ruling rests on, the TSDoc at `:386` and `:393`, and the `UNSAFE_CAST_HOMES` reason (`unsafe-cast.ts:109`) all claim a guarantee the function does not give. Fix: refuse a widened `Text` (`string extends Text ? never : …`) and match the whitespace set to `String.prototype.trim`. Add a `@ts-expect-error` case for `string` to `sole-embed.test-d.ts`.
- **P2-2. Google and local-light `imageEmbedSole` have no test.** `google/embed.ts:245`, `local-light/tasks.ts:302`. Both planted to throw: 324 files and 3210 tests green across `tests/inference` and `tests/server/domain/embeddings`. The targeted re-point set (76 files) also stayed green. Within its slice of the tests, `probeWidth` is the only production caller: an `rg` and ast-grep sweep found 8 matches in 4 files. These are the image-space width probe's paths for those two wires; local-light is the seeded encoder's wire (`LOCAL_LIGHT_MODELS.encoder`, `contracts/inference/tasks.ts:55`). The header of `sole-embed.int.test.ts:7-8` names `imageEmbedSole` as an entry, but no case calls it.
- **P2-3. The "several vectors" half of `soleOf` is unguarded.** `wire/embedding-input.ts:25`, the `rest.length > 0` clause. Neutralised, it leaves 103 files and 653 tests green. The ruling's "parse, don't validate" covers both a reply with none and a reply with several. Only "none" has a case, and only on openai-compat. Also missing: a refusal case for Google's `countRefusal` and for local-light's `soleVectorRefusal` (`local-light/tasks.ts:369`).
- **P2-4. A dead catch branch and stale law text are left behind.** `server/src/domain/embeddings/verbs/sync-target-generations.ts:71-73`: the `EmbedFailedError` arm can no longer be reached from `prove` (see A2 for the producer analysis). Its TSDoc `:67-69` says "the probe's empty answer is already on record (`embedFailure` logged it…)", which is now false. The header of `substrate/embed-failure.ts:1` still lists "the width probe". AGENTS "No escape hatches" says the old structure is deleted in the same commit.
- **P2-5 (merge commit, orchestrator). The matrix line cites go stale on merge.** `docs/law/model-matrix-openai.md`, the new section's `:690-697`, `:698-705` and `:706-713`. On the merged tree those ranges are `:707-714`, `:715-722` and `:723-730`, and the old numbers point into the wrong rows. The class already exists on main: the matrix's `` `:651-672` `` replay cite was approximate at base (`replay: "signed"` at `:665`) and sits at `:682` on main. No checker resolves these cites.

### P3 (to the board)

- **P3-1.** The 5238 case lives outside `capped-body.ts`'s mirror (`tests/inference/backends/http/`), so the item's own `pnpm test:mutation capped-body.ts` proof gives NoCoverage. Move the case into the mirror, or restate the done-line with `--with`.
- **P3-2.** `SoleEmbedResult` (`contracts/src/providers/index.ts:37-40`) is spelled by hand instead of derived from `EmbedResult` (law 2).
- **P3-3.** There are now two "one item out of a reply" helpers. `soleItem` (`openai-compat/image-embed.ts:136-142`) predates `soleOf` and does the same job. The image path should use `soleOf`.
- **P3-4.** The text arm of `ImageEmbedInput` (`contracts/src/role-clients`, `:70`) is spelled twice more with `NonBlankText`: `SoleImageEmbedRequest.input` (`inference/src/contract/roles.ts:87`) and `SoleImageTextInput` (`server/.../embeddings/contract/service.ts:73-77`). `honouredSoleImageInput` (`runtime-connection.ts:62-65`) is a copy of `honouredImageInput` (`:58-61`). One home per concept: derive one from the other and make the helper generic.
- **P3-5.** `runOpenAiCompatEmbedSole` passes `vectors: []` into `prepareRun` (`openai-compat/embed.ts:255`). `BatchRun.vectors` is a field the sole path never reads, there only to satisfy the type.
- **P3-6.** `sole-embed.int.test.ts:49-50` checks the sole vector against the general embed's output, and pins only its length. Spine-Testing §9 "State the expected value" asks for the stated values (`[0.6, 0.8]`) beside the equivalence.
- **P3-7.** The cite punctuation is inconsistent: `C5);(docs/law/…` at `curated/openai.ts:693` (branch) against `; (` in the other three rows.

### Suspicions (unproven, not findings)

- `runGoogleImageEmbedSole` (`google/embed.ts:245`) skips the `canEmbedImages` re-assertion that `runGoogleImageEmbed` (`:262`) and openai-compat's shared `setupImageEmbed` keep. I found no producer: resolve gates `imageEmbed` connections on image capability (`image-embed.ts:9-10` header). This is a consistency gap with no reachable effect shown.
- `embedSole`/`imageEmbedSole` in `roles/executor.ts` are near-copies of `embed`/`imageEmbed`, differing only in method name. They are noted, not ruled a defect.

## Commands run

- `pnpm doc show 5225 5235 5236 5237 5238`
- `git merge-tree --write-tree main wt/agent-afb32c4d734c56970`: exit 0
- Branch: `pnpm test turn-guards reply-body-guard sole-embed width-probe-failure corpus-provider.test`: 5 files, 30 tests passed
- Merged: `pnpm typecheck` over 9 programs: exit 0. With the nullable plant: exit 2, as expected
- Merged: `pnpm test` over the batch suites: 59 files, 426 tests passed
- Merged: `CT_PORT=47391 pnpm test:ct variant-wire-logprobs.ct.tsx`: 2 passed. With the plant: 1 failed, 1 passed
- Merged: `pnpm test:mutation capped-body.ts:83-83`: NoCoverage 1. With `--with reply-body-guard.test.ts`: Killed 1
- Branch: the plants listed in A3
- `pnpm lint:eslint`, branch (5 files) and merged (14 files): exit 0. The plant run: exit 1, as expected
- `pnpm exec tsc -p cr-probe/tsconfig.json`, the mint probe: exit 0, then the control gave TS2578
- `codegraph callers embedFailure`, `codegraph callees pendingTargetMove`, and `rg` sweeps for `EmbedFailedError`, `soleOf|soleItem` and the `SoleImageTextInput` shapes

Not run: the whole-tree suites, depcruise and knip. Those are the orchestrator's barrier.

## Unrelated reds seen during the plant run

`tests/server/domain/buddy/verbs/fork.int.test.ts`, `tests/server/domain/plugin/substrate/cascade-depth.int.test.ts` and `tests/support/node/surface-data.int.test.ts` fail on the clean branch tip in the throwaway worktree. The cause is `Error: the release-built showcase bundle "scene-chips" is missing; run pnpm --filter @orb/showcase-plugins build`, an artifact of a fresh worktree that is unrelated to this batch. `tests/server/entry/compose/share-acme.int.test.ts` failed once under load and passed on the rerun. None of these files is touched by the batch.

## Process note

The lane report's survey is one line: `codegraph callers probeWidth` for the whole batch and "ast-grep not run". That falls short of the lane skill's per-item survey rule. The missed consumers it would have caught are P2-4 (the `sync-target-generations.ts` arm) and P3-3 (`soleItem`).
