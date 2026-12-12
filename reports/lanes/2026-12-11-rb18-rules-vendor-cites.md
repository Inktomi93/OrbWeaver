Commits: 70c48f75c8 (leg 1), 2244deb01f (leg 2), merge c0bec2e8e9, 385cffc329 (leg 3), 787b750e85 (leg 4), merge f414710e5d (Closes: 5310, 5311).

# rb18: error-name rule, vendor-literal conformance, symbol cites (5310, 5311)

Worktree `.claude/worktrees/agent-ae6fc1a7bcee8592a`, branch `wt/agent-ae6fc1a7bcee8592a`, base main `a1fe0f48cf`.

## Survey

- A1 (5310 rule): ran `codegraph_explore` on `roleComparisonRule`, `routeIdentityRule`, `requireTypeServices`, `staticMemberName`, `isStreamEndedError`, `isQueryAbort` and `classifyTransportName`. Ran `codegraph_callers isQueryAbort` (catalog `probeAccountInfo`, execution `failureClassOf`). For the plugin-host fix, read `fromRpcError`, `rpcError`, `parseRpcError`, `handleResponse`, `invokeFailureKind` and `isInvocationEnded` in full, with their callers. ast-grep `$E.name === $X` over `packages/`: 90 ts and 24 tsx matches. The rule's real-tree run (`pnpm lint:eslint:parts`) is the authoritative census.
- A2 (5310 conformance): ran `codegraph_callers` on `COWORK_DENYLIST` and `resolvedWarningOf`, `codegraph_impact adjustedKnobOf` (17 symbols) and `codegraph_impact TRANSFORMERS_LOADER_FRAMES`.
- A3 (5311): ran `codegraph_callers citesIn`. The cite census is the resolver run below.

## A1: `orb/no-error-name-comparison`

The rule lives in `tooling/src/eslint/error-name.ts` and runs on `packages/*/src/**/*.{ts,tsx}` (`eslint.config.ts`). It refuses an equality, a switch, a membership test, or a string or pattern probe whose operand is an error's `name`. That includes the name carried through a `const`, a conditional or a template, and a name handed one call deep to a parameter the callee probes. It judges the declaration the checker resolves `name` to: lib `Error` or any class or interface extending it. `DOMException`'s own `name` passes, because the name is its specified code. A plain `{ name }` shape passes, because it is data.

During the run the rule gained one more pass: a pattern whose source spells no word, only classes and quantifiers. An example is `safe-error-ring.ts`'s shape grammar run before the name is recorded. This replaces the restructure first planned for that site; the site is unchanged.

**Fixture red.**
- Before wiring: `pnpm test:tools tests/tooling/eslint-error-name.test.ts` gave 19 failed and 8 passed (`rb18-red1.log`).
- After: 31/31 passed.
- The grammar-pass red: with `isShapeGrammar` planted to `false` in `tooling/src/eslint/error-name.ts`, the cases "passes a shape grammar checked before the name is recorded" and "passes an inline shape grammar" failed (2 failed, 29 passed). The plant was restored and compared byte-equal.
- Production entry: ESLint with the repo's resolved config, over probe files in four package worlds (inference, server plugin-host, kit, client).

**Real-tree counts.**

Before, from `pnpm lint:eslint:parts`: 14 hits.

| Part | Hits | Sites |
| - | - | - |
| client | 5 | display-pass-runner, motion-dead-class-flagger, perf-marks, safe-error-ring, storage-refusal |
| server | 4 | `process-runtime.ts` ×2, `domain/plugin/substrate/failure-log.ts` ×2 |
| ui | 3 | `frame-reply.ts` ×2, `background-video.tsx` |
| packages | 2 | `inference/.../http/error-classify.ts`, `kit/src/fetch-failure/index.ts` |

After: 1 hit remains, `packages/inference/src/backends/http/error-classify.ts`, the `classifyTransportName(name, …)` call. That file is in a live lane, and the fix is a call change rather than a literal, so it was skipped and stays red. The whole-tree parts run after the fixes is owed to main: the lane ran scoped ESLint on all 122 changed code files, exit 0 after the last fix.

**Sites fixed.**
- **DOM sites (7):** `error instanceof DOMException` replaces `Error.isError(error)` or `instanceof Error` in display-pass-runner, motion-dead-class-flagger, perf-marks, storage-refusal, frame-reply ×2 and background-video.
- **`kit/fetch-failure`:** same fix. `platform-iso.d.ts` now declares `DOMException` for the iso worlds (kit, contracts, tests-iso). It is a global in Node and every supported browser, the same reasoning as the `structuredClone` declaration. This departs from the file header's old "matched by name, across realms" ruling; the header is rewritten in the same change.
- **Plugin-host:**
  - The new class `PluginInvocationEndedError` (`process-protocol.ts`) is minted by `invocationEnded` (`port.ts`) and by the parent backstop (`process-runtime.ts`).
  - `fromRpcError`, the one wire decode, rebuilds it, and rebuilds `PluginHostDeadlineError` from the new `RpcError.hostDeadline` (`{ hostFunction, deadlineMs }`; the contracts class now keeps `deadlineMs`).
  - `isInvocationEnded` and the snippet catch use `instanceof`.
  - `invokeFailureKind` (`failure-log.ts`) takes the host's new `isHostUnavailable` port op, which mirrors `isInvocationEnded`, and matches the deadline by class.
- **Guest cannot set `hostDeadline`.**
  - `rpcError` sets it only from a host-realm `PluginHostDeadlineError` instance.
  - A guest's failed invocation leaves the port as `new Error(outcome.error.message)` (`invokeHandler` path in `port.ts`), and the sandbox carries only `{ name, message }` out of QuickJS. So no guest value reaches `rpcError` as a deadline instance.
  - `parseRpcError` refuses a malformed `hostDeadline` whole.
- **Spoof closed.** Before the fix, a guest Error renamed `PluginHostDeadlineError` reaching `invokeFailureKind` classified as `host-deadline`.
- **Earlier in the leg (the first rule sites):**
  - `stream.ts`: `InvalidResponseDataError.isInstance` plus the sentence check.
  - `agent-sdk/wire-read.ts` `isQueryAbort`: `AbortError` or `DOMException` named `AbortError`.

**New tests.** The first draft was one suite under `tests/server/domain/plugin/substrate/`; `pnpm depcruise` refused it (`tests-server-mirror-own-module`), so it was split by mirror.
- `tests/server/infra/plugin-host/host-error-wire.test.ts`: 4 cases. Production entry: `rpcError` → `parseRpcError` → `fromRpcError`.
- `tests/server/domain/plugin/substrate/failure-kind.test.ts`: 2 cases. Production entry: `invokeFailureKind`.

**Reds.** Each was planted in production and restored byte-equal.
1. With `failure-log.ts`'s deadline check planted back to the old name match, "a guest error that names itself a host deadline is a guest error" failed. Re-proven after the split.
2. With the `hostDeadline` decode removed from `fromRpcError`, the deadline case failed.
3. With the ENDED decode removed, the ended case failed.

Reds 2 and 3 were proven on the pre-split suite, whose assertions moved unchanged. Green: 6/6.

**`stream-error-parts`.** Green 10/10. Red, with a name fallback planted in `stream.ts`: the renamed-lookalike case failed. Production entry: `drainStream`.

## A2: vendor-literal conformance (`tests/inference/conformance/vendor-literals.repo.int.test.ts`)

**What each check does.** Nine checks read the installed dists with the TypeScript parser and compare them against production tables imported directly. The tables are exported in place, and each has a `TEST_CONSTANT_HOMES` row; no new door was added.

| # | Production table | Installed source |
| - | - | - |
| 1 | `RESPONSES_FRAME_HANDLING` forwarded and read keys | `openaiResponsesModeledChunkTypes` |
| 2 | `RESPONSES_ITEM_KINDS` | `openaiResponsesModeledOutputItemTypes` |
| 3 | Anthropic `EVENT_TYPES`, `CONTENT_BLOCK_TYPES`, `DELTA_TYPES` | the dist `anthropicChunkSchema` union |
| 4 | `SDK_SETTING_KNOB` keys | the `@ai-sdk` warning `feature` literals |
| 5 | `TOOL_FEATURE_PREFIXES` | the `@ai-sdk/anthropic` literals and template heads |
| 6 | `TOOL_EXAMPLES_PREFIX` | the `ai` default `prefix` of `addToolInputExamplesMiddleware` |
| 7 | `TRANSFORMERS_LOADER_FRAMES` | transformers.js function declarations |
| 8 | `COWORK_DENYLIST` | quoted in the agent runtime binary |
| 9 | every `@scope/name@x.y.z` cite under `packages/inference/src` | the installed version |

**Derived instead of pinned.**
- The denylist is typed against `BUILTIN_TOOL_NAMES`; `DesignSync` is pinned against the binary.
- The knob table is keyed by `keyof Pick<LanguageModelV4CallOptions, …>`, which fixed the `stopSequences` → `stop` knob.
- The loader frames moved to the zero-import `local-light-copy.ts`.

**Reds.** 9/9 failed under one plant each (`rb18-vlred.log`), and all plants were restored. The knob case was red on the old `adjustedKnobOf` path: expected `stop`, got undefined. Production entry: the production tables plus the installed dists; for the knob case, `sdkWarnings`.

## A3: code line cites (5311)

**The reader.**
- `tooling/src/eslint/cites.ts` `CODE_LINE_CITE` refuses a `.ts`, `.tsx` or `.mjs` path followed by `:<digits>`.
- `LINE_CONTINUATION` with `FILE_NAME` and `CODE_FILE` refuses a bare `:N` whose nearest file named before it on the line is a code file.
- The reader covers law docs, rules, `docs/work` items and code comments under `packages`, `tooling`, `tests` and `scripts`. Quoted text, fenced samples and URLs pass, and reports are not read.
- The real-tree case is in `tests/tooling/doc/comment-path-citations.repo.int.test.ts`. The planted case expects 7 hits, the continuation and the port negative among them.
- `.claude/rules/comments.md` "Cite grammar" and Budgets changed with it.

**The map.** Built per the owner correction: syntax only, through `NativeWorld.readTexts` (parse-alone texts on the TS 7.1 process). No merged graph and no checker world was opened; the scratch script is `rb18-resolve.mts`.
- For each cite, `git blame HEAD` names the commit the cite was written at.
- If the cited file is unchanged since then, its HEAD text is parsed. Otherwise the text at that commit is parsed (`git show <sha>:<path>`), and the declaration chain found there must still exist at HEAD.
- The anchor is the chain of named declarations enclosing the cited line, or a `describe`/`it`/`test` title. A declaration inside a function body is not used, because a local is no stable anchor. A cite that covers only the leading comment becomes "the header of `x.ts`".
- Path resolution:
  - rooted;
  - relative;
  - beside the citer;
  - a doc's declared short name ("`anthropic.ts` below means …");
  - a unique full path spelled elsewhere in the citer.
  - Nearest-directory guessing was tried and removed: it mapped `contract/params.ts` in an imagery comment to the automation file.
- Checker queries: none. The final map needs syntax only, as the correction allows. An earlier run on `openGraphWorld` with `getSymbolsAtLocations` was discarded when the correction arrived.

**Counts.**
- 374 path cites and 237 bare continuations.
- 335 landed on an anchor: 63 on the HEAD text, 272 at their authoring commit.
- 102 cites with a code path were unlandable. They are listed below and handled path-only: the line number is stripped and the path is kept.
- The other 174 bare hits had no code path before them (ports, times); they are not cites and were not touched.

**Applied.**
- `rename-in-comments`: 139-entry map, longest first, over ts/tsx/css comments.
- `rewrite-string-text`: 6 rewrites in the ui-audit walker segments, which are template strings.
- A line-scoped script for markdown (41 files) and `.mjs` comments, and for every bare continuation. A global map would rewrite every `:180` anywhere.
- Corrections from the strict reruns: 8, then 35 lines, then 51 bare continuations.
- Hand edits:
  - the `model-matrix-openai.md` declaration sentence;
  - the `inference.md` parallelism bullet;
  - the `_load-budget.ts` test titles;
  - the `smoke.spec.ts` port wording;
  - the docker README cites in 3592;
  - the oracle-deck README cites in 3579;
  - the CT cites in 5223;
  - the quoted Biome sample in `artifact-naming.ts`.

**Result.** The real-tree line-cite case is green. The only red left in the file is the tracked-path case, which names this lane's three new untracked files and clears at commit. No citer sits in a live-lane file (re-listed below).

### Unlandable cites (handled path-only)

Reason counts: 30 land in no declaration or test case at their authoring commit; 28 name no tracked file; 17 name several files; 16 land in no declaration in an unchanged file; 10 name a declaration gone at HEAD; 1 names a file absent at its authoring commit. The full list follows the groups. The main groups:

- `docs/law/ai-sdk-surface.md`: `@ai-sdk/*/dist/index.d.ts:N`, a published dist that is not a tracked file.
- `docs/work/4176-…`, `docs/work/5226-…` and several snap/tooling comments: a bare name several files carry (`request-log.ts`, `cascade.ts`, `ops/report.ts`, `contract/results.ts`, `kv.ts`, `search/index.ts`, `settings/index.ts`).
- Lines in import blocks, top-level statements or object rows outside any named declaration (the file header aside).
- Declarations renamed or deleted since the cite was written.

Full list:

- `docs/law/ai-sdk-surface.md`: ``@ai-sdk/provider/dist/index.d.ts:1006`` — the cited path names no tracked file
- `docs/law/ai-sdk-surface.md`: ``@ai-sdk/google/dist/index.d.ts:2360`` — the cited path names no tracked file
- `docs/law/ai-sdk-surface.md`: ``@ai-sdk/anthropic/dist/index.d.ts:2522`` — the cited path names no tracked file
- `docs/work/4176-show-the-collected-data-contracts-holds-and-never.md`: `funnel/resolve-cache.ts:92-93` — the cited path names no tracked file
- `docs/work/5226-forget-undefined-clears-the-lexicon-memory-but-leaves.md`: ``kv.ts:18-21,38`` — the cited path names several files: packages/contracts/src/settings/kv.ts, packages/server/src/domain/settings/persistence/kv.ts
- `packages/client/src/features/automation/lib/rule-copy.ts`: ``contract/results.ts:31`` — the cited path names several files: packages/server/src/domain/admin/contract/results.ts, packages/server/src/domain/assets/contract/results.ts, packages/server/src/domain/automation/contract/results.ts, packages/server/src/domain/character/contract/results.ts, packages/server/src/domain/chat/contract/results.ts, packages/server/src/domain/connection/contract/results.ts, packages/server/src/domain/databank/contract/results.ts, packages/server/src/domain/discovery/contract/results.ts, packages/server/src/domain/embeddings/contract/results.ts, packages/server/src/domain/export/contract/results.ts, packages/server/src/domain/imagery/contract/results.ts, packages/server/src/domain/import/contract/results.ts, packages/server/src/domain/persona/contract/results.ts, packages/server/src/domain/plugin/contract/results.ts, packages/server/src/domain/refinery/contract/results.ts, packages/server/src/domain/rpg/contract/results.ts, packages/server/src/domain/search/contract/results.ts, packages/server/src/domain/sessions/contract/results.ts, packages/server/src/domain/tool-use/contract/results.ts
- `packages/client/src/features/plugin/lib/plugin-copy.ts`: ``contracts/plugin/manifest.ts:12`` — the cited path names no tracked file
- `packages/client/src/features/preset/hooks/use-preset-mutations.ts`: `settings/index.ts:398` — the cited path names several files: packages/contracts/src/settings/index.ts, packages/server/src/domain/settings/index.ts
- `packages/server/src/domain/automation/contract/presets.ts`: ``contract/params.ts:27`` — the cited path names several files: packages/server/src/domain/admin/contract/params.ts, packages/server/src/domain/assets/contract/params.ts, packages/server/src/domain/automation/contract/params.ts, packages/server/src/domain/buddy/contract/params.ts, packages/server/src/domain/character/contract/params.ts, packages/server/src/domain/chat/contract/params.ts, packages/server/src/domain/connection/contract/params.ts, packages/server/src/domain/credentials/contract/params.ts, packages/server/src/domain/databank/contract/params.ts, packages/server/src/domain/discovery/contract/params.ts, packages/server/src/domain/embeddings/contract/params.ts, packages/server/src/domain/export/contract/params.ts, packages/server/src/domain/imagery/contract/params.ts, packages/server/src/domain/import/contract/params.ts, packages/server/src/domain/notifications/contract/params.ts, packages/server/src/domain/persona/contract/params.ts, packages/server/src/domain/plugin/contract/params.ts, packages/server/src/domain/preset/contract/params.ts, packages/server/src/domain/refinery/contract/params.ts, packages/server/src/domain/regex/contract/params.ts, packages/server/src/domain/roster-preset/contract/params.ts, packages/server/src/domain/rpg/contract/params.ts, packages/server/src/domain/search/contract/params.ts, packages/server/src/domain/sessions/contract/params.ts, packages/server/src/domain/settings/contract/params.ts, packages/server/src/domain/share/contract/params.ts, packages/server/src/domain/stats/contract/params.ts, packages/server/src/domain/tag/contract/params.ts, packages/server/src/domain/tool-use/contract/params.ts, packages/server/src/domain/word-lists/contract/params.ts, packages/server/src/domain/workloads/contract/params.ts, packages/server/src/domain/world-info/contract/params.ts
- `tests/e2e/smoke.spec.ts`: `:8788` — the cited path names several files: packages/contracts/src/imagery/modes.ts, tests/e2e/support/modes.ts
- `tests/server/domain/rpg/tools/deepseek-state-round.suite.int.test.ts`: `structured/plan.ts:195` — the cited path names no tracked file
- `tests/tooling/label-census/census.test.ts`: `row-constants.ct.tsx:5` — the cited path names no tracked file
- `tests/tooling/label-census/census.test.ts`: `row-constants.ct.tsx:5` — the cited path names no tracked file
- `tests/tooling/label-census/census.test.ts`: `row-constants.ct.tsx:3` — the cited path names no tracked file
- `tests/tooling/label-census/census.test.ts`: `row-constants.ct.tsx:4` — the cited path names no tracked file
- `tests/tooling/label-census/census.test.ts`: `_row-names.ts:1` — the cited path names no tracked file
- `tests/tooling/label-census/census.test.ts`: `tests/support/node/labels.ts:1` — the cited path names no tracked file
- `tests/tooling/label-census/census.test.ts`: `tests/support/node/rows.ts:1` — the cited path names no tracked file
- `tests/tooling/test-audit/lib/reading.test.ts`: `packages/kit/src/c.ts:30` — the cited path names no tracked file
- `tests/tooling/test-audit/lib/reading.test.ts`: `packages/kit/src/d.ts:5` — the cited path names no tracked file
- `tests/tooling/test-audit/ops/edges.int.test.ts`: `packages/kit/src/gone.ts:1` — the cited path names no tracked file
- `tests/tooling/ui-audit/lib/population-strategies.test.ts`: `ops/report.ts:195-198` — the cited path names several files: tooling/src/cpu-profile/ops/report.ts, tooling/src/motion-audit/ops/report.ts, tooling/src/snap/ops/report.ts, tooling/src/test-audit/ops/report.ts, tooling/src/ui-audit/ops/report.ts
- `tests/tooling/unwired/removed-keys.int.test.ts`: `packages/showcase-plugins/src/main.ts:2` — the cited path names no tracked file
- `tests/tooling/unwired/removed-keys.int.test.ts`: `tests/e2e/send.spec.ts:3` — the cited path names no tracked file
- `tests/tooling/unwired/removed-keys.int.test.ts`: `tests/e2e/send.spec.ts:6` — the cited path names no tracked file
- `tests/tooling/unwired/removed-keys.int.test.ts`: `packages/client/src/local-fetch.ts:4` — the cited path names no tracked file
- `tests/tooling/unwired/removed-keys.int.test.ts`: `packages/client/src/loose.ts:3` — the cited path names no tracked file
- `tests/tooling/unwired/removed-keys.int.test.ts`: `packages/client/src/store.ts:4` — the cited path names no tracked file
- `tests/tooling/unwired/removed-keys.int.test.ts`: `packages/client/src/send.ts:3` — the cited path names no tracked file
- `tests/tooling/unwired/removed-keys.int.test.ts`: `packages/client/src/other-options.ts:6` — the cited path names no tracked file
- `tests/tooling/unwired/removed-keys.int.test.ts`: `packages/client/src/own-hook.ts:6` — the cited path names no tracked file
- `tooling/src/floor/artifacts/artifact-naming.ts`: `artifacts.ts:428` — tooling/src/floor/artifacts/artifacts.ts did not exist at the cite's authoring commit 0f579958d3
- `tooling/src/floor/artifacts/artifact-pointer.ts`: `ops/structure.ts:352` — the cited path names no tracked file
- `tooling/src/snap/contract/appearance-check-context.ts`: `dist/httpUtils-CAZsqwOQ.mjs:62-69` — the cited path names no tracked file
- `tooling/src/snap/lib/browser-evidence-redaction.ts`: `manifest.ts:177` — the cited path names several files: packages/contracts/src/plugin/manifest.ts, packages/default-content/src/manifest.ts, packages/plugin-toolchain/src/manifest.ts, packages/server/src/domain/plugin/substrate/manifest.ts, tooling/src/snap/ops/manifest.ts
- `tooling/src/snap/lib/cascade-source.ts`: `cascade.ts:126` — the cited path names several files: tooling/src/snap/contract/cascade.ts, tooling/src/snap/ops/arms/cascade.ts
- `tooling/src/snap/ops/appearance-density-persistence.ts`: `dist/httpUtils-CAZsqwOQ.mjs:62-69` — the cited path names no tracked file
- `tooling/src/snap/ops/request-ring.ts`: `request-log.ts:42` — the cited path names several files: tooling/src/snap/contract/request-log.ts, tooling/src/snap/lib/request-log.ts
- `tooling/src/snap/ops/request-ring.ts`: `request-log.ts:42` — the cited path names several files: tooling/src/snap/contract/request-log.ts, tooling/src/snap/lib/request-log.ts
- `tooling/src/stack/lib/supervisor.ts`: `start.ts:217` — the cited path names several files: packages/contracts/src/chat/start.ts, packages/server/src/domain/share/verbs/start.ts, packages/server/src/domain/workloads/verbs/start.ts, tooling/src/stack/ops/start.ts
- `tooling/src/stack/ops/prod-state.ts`: `identity.ts:23` — the cited path names several files: packages/inference/src/contract/identity.ts, packages/server/src/domain/chat/persistence/identity.ts, packages/server/src/domain/import/contract/identity.ts, tooling/src/stack/lib/identity.ts
- `tooling/src/stack/ops/prod-state.ts`: `identity.ts:40` — the cited path names several files: packages/inference/src/contract/identity.ts, packages/server/src/domain/chat/persistence/identity.ts, packages/server/src/domain/import/contract/identity.ts, tooling/src/stack/lib/identity.ts
- `tooling/src/stack/ops/prod-state.ts`: `verdicts.ts:231` — the cited path names several files: tooling/src/motion-audit/lib/verdicts.ts, tooling/src/stack/lib/verdicts.ts
- `tooling/src/stack/ops/prod-support.ts`: `verdicts.ts:44` — the cited path names several files: tooling/src/motion-audit/lib/verdicts.ts, tooling/src/stack/lib/verdicts.ts
- `tooling/src/stack/ops/served-probe.ts`: `verdicts.ts:165` — the cited path names several files: tooling/src/motion-audit/lib/verdicts.ts, tooling/src/stack/lib/verdicts.ts
- `tooling/src/stack/ops/served-probe.ts`: `verdicts.ts:161` — the cited path names several files: tooling/src/motion-audit/lib/verdicts.ts, tooling/src/stack/lib/verdicts.ts
- `.claude/rules/inference.md`: ``tests/inference/resolve/router-model-facts.int.test.ts:287-292`` — line 287 of tests/inference/resolve/router-model-facts.int.test.ts lands in no declaration or test case (file unchanged since d2d2611cfe)
- `docs/law/Core-0-Architecture-and-Structure.md`: ``packages/server/src/domain/notifications/service.ts:21`` — line 21 of packages/server/src/domain/notifications/service.ts lands in no declaration or test case (file unchanged since d2d2611cfe)
- `docs/law/Core-0-Architecture-and-Structure.md`: ``packages/contracts/src/identity/index.ts:30`` — line 30 of packages/contracts/src/identity/index.ts lands in no declaration or test case (file unchanged since d2d2611cfe)
- `docs/law/Tier-1-DB.md`: ``packages/server/src/domain/import/loader/workload-drivers.ts:3-5`` — line 3 of packages/server/src/domain/import/loader/workload-drivers.ts lands in no declaration or test case (file unchanged since d2d2611cfe)
- `docs/law/integer-line-boxes.md`: ``packages/kit/src/font-scale/index.ts:7`` — line 7 of packages/kit/src/font-scale/index.ts lands in no declaration or test case (file unchanged since 6dc3ca9010)
- `docs/law/integer-line-boxes.md`: ``packages/client/src/features/app-shell/lib/appearance-bounds.ts:19`` — line 19 of packages/client/src/features/app-shell/lib/appearance-bounds.ts lands in no declaration or test case (file unchanged since 6dc3ca9010)
- `docs/law/integer-line-boxes.md`: ``tooling/src/ui-audit/lib/ramp.ts:33`` — line 33 of tooling/src/ui-audit/lib/ramp.ts lands in no declaration or test case (file unchanged since d089e03208)
- `docs/law/model-matrix-anthropic.md`: ``anthropic.ts:30-31`` — line 30 of packages/inference/src/capability/sources/curated/anthropic.ts at bc6753713a lands in no declaration or test case
- `docs/law/model-matrix-anthropic.md`: ``packages/inference/src/capability/synthesize.ts:35-37`` — line 35 of packages/inference/src/capability/synthesize.ts lands in no declaration or test case (file unchanged since d2d2611cfe)
- `docs/law/model-matrix-anthropic.md`: ``packages/inference/src/plan/reasoning.ts:488-496`` — line 488 of packages/inference/src/plan/reasoning.ts at bc6753713a lands in no declaration or test case
- `docs/law/model-matrix-anthropic.md`: ``anthropic.ts:23`, `:1042-1073`` — line 23 of packages/inference/src/capability/sources/curated/anthropic.ts at bc6753713a lands in no declaration or test case
- `docs/law/model-matrix-anthropic.md`: ``packages/inference/src/capability/sources/advertised/shared.ts:10`` — line 10 of packages/inference/src/capability/sources/advertised/shared.ts at 6dc3ca9010 lands in no declaration or test case
- `docs/law/model-matrix-anthropic.md`: ``anthropic.ts:191-193`, `:204-231`` — line 191 of packages/inference/src/capability/sources/curated/anthropic.ts at bc6753713a lands in no declaration or test case
- `docs/law/model-matrix-open-families.md`: ``packages/inference/src/capability/sources/advertised/openrouter.ts:95-101`` — toEffortLevels, which line 95 of packages/inference/src/capability/sources/advertised/openrouter.ts named at f345ed7389, is gone at HEAD
- `docs/law/model-matrix-open-families.md`: ``packages/inference/src/capability/sources/advertised/openai-compat.ts:35-38`` — line 35 of packages/inference/src/capability/sources/advertised/openai-compat.ts at d2d2611cfe lands in no declaration or test case
- `docs/law/model-matrix-openai.md`: ``:48-53`` — line 48 of packages/inference/src/capability/sources/curated/openai.ts at bc6753713a lands in no declaration or test case
- `docs/law/vocabulary-map.md`: ``packages/client/src/features/automation/components/rule-preset-picker.tsx:6-7`` — (header), which line 6 of packages/client/src/features/automation/components/rule-preset-picker.tsx named at 6b878a2ef8, is gone at HEAD
- `docs/law/vocabulary-map.md`: ``packages/ui/token-contract.ts:164,242,933,990-995`` — line 242 of packages/ui/token-contract.ts lands in no declaration or test case (file unchanged since d089e03208)
- `docs/law/vocabulary-map.md`: ``packages/server/src/domain/settings/constants.ts:26,30`` — line 26 of packages/server/src/domain/settings/constants.ts lands in no declaration or test case (file unchanged since d089e03208)
- `docs/law/vocabulary-map.md`: ``packages/contracts/src/tag/index.ts:14`` — line 14 of packages/contracts/src/tag/index.ts at 67e7b52060 lands in no declaration or test case
- `docs/law/vocabulary-map.md`: ``packages/client/src/features/regex/lib/regex-names.ts:18`` — line 18 of packages/client/src/features/regex/lib/regex-names.ts lands in no declaration or test case (file unchanged since d089e03208)
- `docs/work/2336-evidence-walk-pane-ink-on-config.md`: `tooling/src/ui-audit/lib/checks-structure.ts:177-200` — line 177 of tooling/src/ui-audit/lib/checks-structure.ts lands in no declaration or test case (file unchanged since 370e636bc9)
- `docs/work/2585-expandable-and-stateful-sub-entity-rows-use-the.md`: ``packages/client/src/features/chat/components/room-overrides-form.tsx:81`` — OverrideCollapseCard, which line 81 of packages/client/src/features/chat/components/room-overrides-form.tsx named at 9d1ee45808, is gone at HEAD
- `docs/work/2709-tests-that-fail-under-load-or-on-webkit.md`: `tests/client/features/plugin/components/plugin-topbar-placement.ct.tsx:131` — line 131 of tests/client/features/plugin/components/plugin-topbar-placement.ct.tsx at dc0c539c13 lands in no declaration or test case
- `docs/work/3579-the-oracle-deck-bundle-names-the-hash-it.md`: ``bundles/oracle-deck/main.ts:15`` — (header), which line 15 of packages/showcase-plugins/bundles/oracle-deck/main.ts named at a6791a4d08, is gone at HEAD
- `docs/work/3579-the-oracle-deck-bundle-names-the-hash-it.md`: ``:90,101`` — line 90 of packages/showcase-plugins/bundles/oracle-deck/main.ts at a6791a4d08 lands in no declaration or test case
- `docs/work/3582-a-bulk-import-names-the-reason-each-file.md`: ``packages/server/src/domain/import/substrate/preset.ts:45-49`` — line 45 of packages/server/src/domain/import/substrate/preset.ts at a6791a4d08 lands in no declaration or test case
- `docs/work/3583-the-background-removal-model-in-the-docker-config.md`: ``packages/contracts/src/inference/tasks.ts:15`` — line 15 of packages/contracts/src/inference/tasks.ts at a6791a4d08 lands in no declaration or test case
- `docs/work/3586-the-embedding-and-compaction-spend-sentence-is-true.md`: ``analytics-copy.ts:22-23`` — line 22 of packages/client/src/features/stats/lib/analytics-copy.ts at a6791a4d08 lands in no declaration or test case
- `docs/work/3586-the-embedding-and-compaction-spend-sentence-is-true.md`: ``packages/contracts/src/portability/index.ts:55-57,111`` — line 111 of packages/contracts/src/portability/index.ts at a6791a4d08 lands in no declaration or test case
- `docs/work/3587-an-imported-theme-whose-css-fails-says-so.md`: ``import-theme.ts:47-50`` — line 47 of packages/server/src/domain/settings/verbs/import-theme.ts at a6791a4d08 lands in no declaration or test case
- `docs/work/3592-docker-docs-bundle-correct-docker-readme-md-against.md`: ``:193-194`` — line 193 of packages/server/src/foundation/env/record/index.ts at a6791a4d08 lands in no declaration or test case
- `docs/work/3592-docker-docs-bundle-correct-docker-readme-md-against.md`: ``:321-322`` — line 321 of packages/server/src/infra/relay/pin.ts lands in no declaration or test case (file unchanged since a6791a4d08)
- `docs/work/3592-docker-docs-bundle-correct-docker-readme-md-against.md`: ``:360-361`` — line 360 of packages/server/src/infra/relay/pin.ts lands in no declaration or test case (file unchanged since a6791a4d08)
- `docs/work/3594-discord-post-copy-bundle-correct-the-four-forum.md`: ``packages/server/src/entry/boot/migrate.ts:32,55-58,68-72`` — line 32 of packages/server/src/entry/boot/migrate.ts at a6791a4d08 lands in no declaration or test case
- `docs/work/3771-a-reply-that-cites-web-sources-shows-them.md`: `packages/server/src/domain/chat/engine/engine.ts:214` — line 214 of packages/server/src/domain/chat/engine/engine.ts at 95bb592f31 lands in no declaration or test case
- `docs/work/4037-three-component-tests-fail-only-inside-a-full.md`: `provider-wait-line.ct.tsx:85` — line 85 of tests/client/features/chat/components/provider-wait-line.ct.tsx at 0625e0e96a lands in no declaration or test case
- `docs/work/4176-show-the-collected-data-contracts-holds-and-never.md`: `search/index.ts:365` — line 365 of packages/contracts/src/search/index.ts at 1152916796 lands in no declaration or test case
- `docs/work/5223-test-lints-catch-helper-derived-expectations-and-re.md`: ``route-choice.int.test.ts:134-178`` — line 134 of tests/inference/route/route-choice.int.test.ts at 5a61c5fe02 lands in no declaration or test case
- `docs/work/5223-test-lints-catch-helper-derived-expectations-and-re.md`: ``:26`` — line 26 of tests/client/features/chat/components/staged-turn-notices.ct.tsx at 5a61c5fe02 lands in no declaration or test case
- `docs/work/5223-test-lints-catch-helper-derived-expectations-and-re.md`: ``:107`` — line 107 of tests/client/features/chat/components/staged-turn-notices.ct.tsx at 5a61c5fe02 lands in no declaration or test case
- `docs/work/5226-forget-undefined-clears-the-lexicon-memory-but-leaves.md`: ``catalog-keys.ts:59-66`` — line 59 of packages/inference/src/contract/catalog-keys.ts lands in no declaration or test case (file unchanged since 23743826bf)
- `packages/client/src/features/automation/components/rule-fire-log.tsx`: ``domain/automation/contract/results.ts:31`` — line 31 of packages/server/src/domain/automation/contract/results.ts at a0914f74a2 lands in no declaration or test case
- `packages/client/src/features/credentials/components/connections-list-section.tsx`: ``list-row.tsx:1-10`` — (header), which line 1 of packages/ui/src/primitives/list-row/list-row.tsx named at efd363043f, is gone at HEAD
- `packages/client/src/features/refinery/components/refinery-context-tabs.tsx`: ``lib/refinery-section.tsx:5-7`` — (header), which line 5 of packages/client/src/features/refinery/lib/refinery-section.tsx named at 119b9179ab, is gone at HEAD
- `packages/server/src/domain/automation/contract/presets.ts`: ``persistence/fires.ts:56-62`` — countRuleFiresSince, which line 56 of packages/server/src/domain/automation/persistence/fires.ts named at 5a17c04a72, is gone at HEAD
- `packages/server/src/foundation/env/record/index.ts`: `bind.ts:115` — line 115 of packages/server/src/foundation/env/bind.ts at cc67c68132 lands in no declaration or test case
- `packages/ui/src/primitives/list-row/variants.ts`: ``list-row.tsx:1-10`` — (header), which line 1 of packages/ui/src/primitives/list-row/list-row.tsx named at cd6b1c0a41, is gone at HEAD
- `tests/e2e/live-member-strip.local.spec.ts`: ``live-parity-plus-capstone.spec.ts:20`` — (header), which line 20 of tests/e2e/live-parity-plus-capstone.spec.ts named at 1b98f71636, is gone at HEAD
- `tests/e2e/support/trpc.ts`: `playwright.config.ts:45-46` — line 45 of playwright.config.ts at f7778a6f43 lands in no declaration or test case
- `tests/e2e/support/trpc.ts`: ``modes.ts:71`` — line 71 of tests/e2e/support/modes.ts at f7778a6f43 lands in no declaration or test case
- `tests/support/node/factories/buddy.ts`: ``persistence/builds.ts:132-143`` — line 132 of packages/server/src/domain/buddy/persistence/builds.ts lands in no declaration or test case (file unchanged since 26eb980349)
- `tests/tooling/_load-budget.ts`: ``:67-70`` — line 67 of tests/tooling/load-budget.int.test.ts at f632fca94d lands in no declaration or test case
- `tests/tooling/_load-budget.ts`: ``:76-80`` — line 76 of tests/tooling/load-budget.int.test.ts at f632fca94d lands in no declaration or test case
- `tests/tooling/floor/browser/browser-run-marker.suite.int.test.ts`: `tooling/src/floor/process/run-marker.ts:48` — line 48 of tooling/src/floor/process/run-marker.ts at 4664858846 lands in no declaration or test case
- `tests/tooling/motion-audit/index.test.ts`: `motion-stats.ts:26-35` — (header), which line 26 of packages/client/src/lib/motion-stats.ts named at e6a609b45c, is gone at HEAD

## Leg 2: review findings and the symbol-cite addendum

Survey for leg 2: the review reports were read in full. `codegraph_explore` ran on `runInSlot`, `hostMarksOf`, `newHostError`, `refusedCapabilityOf`, `failRuntime`, `invokeFailureKind`, `staleCovers` and `observeViewTransition`, and `codegraph_callers` ran on `invokeFailureKind`, `isHostUnavailable` and `declarationsNamed`. The rule's own census is the rule-only scan of every tracked `packages/*/src` file (5416 files, below).

### P2-1, P2-2, P3-4, P3-6: `orb/no-error-name-comparison`

- The rule now follows a `let`, a destructured `{ name }` and `{ name: n }`, an optional bracket read on a nullable union (property resolved on the non-nullable type), and a callee held by a `const` arrow, a `const` alias, or an import (`getAliasedSymbol`).
- It catches a `name` read off an `unknown` or `any` value that an `in` check narrowed. A record guard (`Record<string, unknown>`) carries no `name` property, so wire records pass (`parseRpcError` in `process-protocol.ts`, the regex serde).
- A probe now needs a class-name operand: equality and `case` only against a string literal type other than `"Error"` and `""`; membership only in a literal-built collection; `test`/`exec` only on a `RegExp`. Display labels, dedupe sets, message mentions, name-to-name compares and a caller's own `test` method pass.
- The `DOMException` exemption is judged by declaration home: the lib, `@types/node` or `platform-iso.d.ts`. A local class named `DOMException` is refused.
- Red first: 14 new cases (9 refuse, 5 pass) failed against the leg-1 rule (`rb18-en-red2.log`); 2 more pass cases (wire record, empty name) came with the record-guard fix. 47/47 green.
- `packages/client/src/lib/view-transition-settlement.ts` matches by `instanceof DOMException`. New CT `a native transition the browser skips settles without reaching the safe error ring` in `tests/client/lib/core-lifecycle.ct.tsx`; planting a broken skip check in that file turned it red with an `AbortError` record in the ring.
- Rule-only scan over 5416 files: one hit, `classifyTransportName(name, …)` in `packages/inference/src/backends/http/error-classify.ts`. Its owning lane has not merged to main, so it stays unfixed here (draft item 1).

### P2-3, P3-1, P3-2, P3-3: line cites

- `lineCitesIn` carries the last file named on an earlier line of the same paragraph to a parenthesized `(:85)` or ``(`:571`)``. A bare `:5173` or `#987's :208` in running prose stays a port or an issue; the planted case holds both.
- `CODE_LINE_WORDS` in `tooling/src/eslint/cites.ts` reads "`file.tsx` line 113". The three `docs/work/3015` spellings now name `UnifiedResultsRead`, `SourceTranscript` and `MomentActions`.
- The four survivors were fixed: `teaching.ts`, `request-ring.ts` twice, `integer-line-boxes.md` (now `appearanceSettingsSchema`).
- The quoted Biome output in `artifact-naming.ts` is restored to `artifacts.ts:428:1`.
- Doubled anchors collapsed in 11 files by a scoped rewrite; the ADR 0363 "forced kill (`kill` in …)" was not a double and was kept.

### Addendum A1-A3: symbol cites are checked

- Form: "`symbol` in `path`", the form the leg-1 repoint already wrote. A bare symbol counts only when spelled as code (a camel hump, `_`, `.` or `#`). The path is rooted, relative, an `@orb/<pkg>/` specifier, partial or bare.
- Grammar row added to `.claude/rules/comments.md`; `symbolCitesIn` in `tooling/src/eslint/cites.ts` implements it.
- Resolution: every cited file is parsed alone through `NativeWorld.readTexts`. The file must declare the name at top level, carry it in an export list, or spell it as a member of a top-level statement (a factory's verb). Each dotted member must be spelled by that declaration. The declaration reader moved out of `ledger-covers.ts` into `tooling/src/unwired/declared-names.ts`, so ledger covers and cites judge a name by one reader.
- Planted case: a renamed function, a gone private member, a local, and a file that does not exist all go red; a member, an export alias, a factory verb and a prose word pass.
- Real tree: the first run found 77 unresolved pairs. 43 were prose words or tool names before the bare-spelling rule was tightened. 34 were real, and all 34 were repointed. Three are stale facts worth a look: `mintTurnId` was removed (the ai-sdk-surface row now names the `inferenceTurn` TypeID), `guardedDisplayReplace` was replaced by the Worker deadline (work item 3167 may be done), and `connectionExtrasSchema` is now `declaredRouteSchema.extras`.

### F1 and F2: plugin-host failure kinds

- F1 (leg 2, replaced in leg 3): an HMAC `orb-deadline` mark on the guest-visible error. Security review leg 2 showed a replay (a kept real deadline thrown in a later invocation logged `host-deadline`) and F3 (a deadline proof verified as a refusal proof).
- F2: a broker that loses its runtime answers pending commands with `PluginRuntimeLostError`. `isHostUnavailable` matches that class, and `invokeFailureKind` no longer reads the `"plugin broker:"` prefix.
- New composed test `tests/server/domain/plugin/substrate/failure-kind-log.int.test.ts` uses the real broker and a held fetch. Plants: `no-mark` turned the deadline case red, `by-name` and `by-prefix` turned the spoof case red, and each restore was confirmed (`rb18-plant.py`).

## Leg 3: the host records its own deadlines

Survey: `codegraph_explore` on `attachAsync`, `HOST_FN_DEADLINE_MS`, `newHostError`, `refusedCapabilityOf`, `runInSlot`; the 34 `attachAsync` spec sites in `membrane.ts` counted by `rg` (each passes `pending: runtime.pending,`); `MembraneRuntime` has one builder (`Sandbox.create`), no test builds one.

- Design: `InvocationDeadlines` in `sandbox.ts` (the `HostDeadlines` port in `membrane.ts`). `runInvocation` opens a serial, closes it after the outcome, and takes the first deadline recorded for it. `attachAsync` reads `deadlines.current()` when a call starts and records `{ hostFunction, deadlineMs }` against that serial when its own timer fires. A call stamped between invocations, or after its invocation answered, records nothing, so a floated call is never charged to a later invocation and the map holds nothing past an outcome. Nothing enters the realm, no key exists, and nothing new crosses the wire (`RpcError.hostDeadline` is unchanged).
- Meaning: "this invocation's own host call met its bound". A guest that catches the deadline and fails with something else in the same invocation still logs `host-deadline`.
- `marshal.ts` is back to its leg-1 text; the deadline mark, `hostDeadlineOf` and `deadlineProofOf` are gone. `refusedCapabilityOf` now returns a `PLUGIN_CAPABILITIES` member found by `find`, replacing the `as PluginCapability` cast. With the deadline payload gone, no other payload is signed with the refusal key, so F3 is closed by removal; the membership check is the type narrowing and a second guard, and no case can drive it red.
- Tests, `tests/server/domain/plugin/substrate/failure-kind-log.int.test.ts`:
  - one guest, two commands in one context: `hold` lets `net.fetch` meet the production deadline and logs `host-deadline`; `replay` throws the kept deadline error in the next invocation and logs `guest-error`;
  - a renamed error, an error carrying a forged `orb-deadline` property, and a broker-loss wording each log `guest-error` (split over two guests, because a third failure in a row auto-disables a guest and logs that too).
- Reds: the leg-2 plugin-host sources (`marshal`, `sandbox`, `membrane`, `port` at `2244deb01f`) turned the replay case red, `['host-deadline', 'host-deadline']`. Dropping the record's write turned the deadline case red ("expected error to be instance of PluginHostDeadlineError"). Both restores were confirmed. The forged-mark case passes under leg 2 too (its all-zero proof never verified); it guards a future mark reader.

Leg 3 commands:

| Command | Result |
| - | - |
| `pnpm test tests/server/domain/plugin/substrate/failure-kind-log.int.test.ts` | 2/2; red against the leg-2 sources and without the record's write |
| `pnpm test` over 13 plugin-host and failure-kind suites (adds `relayed-refusal-strikes`, `broker-bounds`) | 148/148 |
| `pnpm test:tools` cite and rule suites | 77/77 |
| `pnpm typecheck` server, tooling, node | exit 0 |
| `pnpm lint:eslint:changed` | 205 files, exit 0 |
| `pnpm depcruise` | no violations, 11475 modules |

### Code review leg 2 findings, folded into leg 3

- P2-4: `isClassNameLiteral` reads the type of `written(node)`, so a `const WIDE: string = "AbortError"` counts as the literal it holds. Four refuse cases: an equality, a `switch` case, a callee comparing with `WIDE`, and a `readonly string[]` list of held names. All four were red against the leg-2 check (`rb18-p24-red.log`), and the suite is green at 51/51. A built name (a template, `Object.keys`) stays out by ruling, stated in the header's "What passes" list.
- P3-7: `starExportSpecifiers` in `declared-names.ts` reads `export * from`. The cite test follows whole re-exports through any chain of relative doors (`declaredThrough`, `holds`). Planted case: `mintTurnId` through a door passes, and `mintTurnKey` through the same door is refused.
- P3-9: both real-tree cite cases carry the `slow` tag, with their measured times in a comment.
- P3-8 (loose member match) is noted by the reviewer as by design; no change.
- The rule suite's first case timed out at 5 s in one red run while it built its programs cold under load, and passed on the green run. That timeout is the suite's own default and predates this lane.

## Leg 4: floated-call guard and the guest's own cause

- F4: the new case in `failure-kind-log.int.test.ts` floats a held `net.fetch` in one invocation. The next invocation makes two slow calls, each inside the bound (`SLOW_ANSWER_MS` derived from `HOST_FN_DEADLINE_MS`), so the floated call's deadline fires while it runs. Then it throws its own error. That logs `guest-error` only. Under the reviewer's plant (the record stamped with the invocation running at fire time), the case went red: "expected … to throw … 'the plugin's own bug' but got 'fetch exceeded 5000ms host bound'".
- Ruling applied: an invocation that met a deadline and then failed with its own error keeps `host-deadline`, and its failure line's cause is the guest's error text. `deadlineFailure` in `port.ts` sets `PluginHostDeadlineError.guestCause` when the thrown value is not the deadline itself. `HostDeadline.guestCause` carries it across the broker wire, where `parseHostDeadline` refuses a non-string. `invokeFailureCause` in `failure-log.ts` logs it. The caller's message stays the host sentence. A plant that drops the cause turned the case red (`cause: 'fetch exceeded 5000ms host bound'`).
- `TEST_CONSTANT_HOMES` row for `budgets.ts` now names this suite's use of `HOST_FN_DEADLINE_MS`.
- Commits: 787b750e85 (leg 4); merge of main f414710e5d, which merged cleanly. The depcruise fix is in its own commit; see the Post-merge floor below.

### Post-merge floor (load average 26 to 62 throughout)

| Command | Result |
| - | - |
| `pnpm depcruise` | first run 1 error: `tests-server-mirror-own-module`, from the failure-kind log suite to `infra/plugin-host/budgets.ts`. The `TEST_CONSTANT_HOMES` row covers only the front-door rule. Fix: a `SERVER_TEST_REACHES` row naming `HOST_FN_DEADLINE_MS`. Rerun: no violations, 11476 modules |
| `pnpm typecheck` server, contracts, client, tooling, node | exit 0 |
| `pnpm lint:eslint:changed` | 205 files, exit 0 |
| tool and cite suites | 77/77 |
| rule-only scan | 5416 files, 1 hit (`error-classify.ts:424`, sl13's) |
| plugin-host and failure-kind suites, parallel | run 1: 4 of 151 failed; rerun of the 3 files: 8 of 82 failed, a different set. All 8 were walls, interrupts or 24 s timeouts |
| the 3 files, `--maxWorkers=1` | 81/82; only "a returned command continuation reaches the parent's call limit…" failed (an `expect.poll` with the default timeout at `process-runtime-continuations.int.test.ts:65`) |
| that case alone, ×3 | 3/3 red, the same line |
| that case alone, ×3, on main's copy of all 12 plugin source files this lane touched | 3/3 red, the same line. The failure is inherited, not caused by this lane. Sources restored from HEAD; `git status` was clean apart from the fix |

Finding for the board: the continuation call-budget case polls for the budget log line with `expect.poll`'s default timeout. Under heavy load it fails on main's sources too. Draft item: "The continuation call-budget case waits on the guest's own budget", what: give the poll at `process-runtime-continuations.int.test.ts:65` a bound derived from the continuation budget, or wait on a production signal, then confirm the case is green on a quiet box; why: it is red 3/3 at load about 55 on main; done: green at load across three sequential runs.

## Leg 5: merge of main at ea84ed7877, after sl13, rp16, ip12, gf19 and rv14 landed

- Conflict in `stream-error-parts.test.ts`, resolved with both sides kept. The sentinel stays a real `InvalidResponseDataError`, because this lane's `isStreamEndedError` matches by class. The merged case also keeps main's assertion: the cause is the scrubbed rebuild, not the sentinel itself. 12/12. Merge commit 7f0e3596cd.
- Merged-tree reds the merge exposed, fixed in the leg 5 commit:
  - `unmodelled-sdk-members.test.ts`: this lane's leg 1 knob case called `sdkWarnings` without the secrets argument that ip12 added (TS2554). It now passes `NO_PROVIDER_SECRETS`. 3/3.
  - knip: `PLUGIN_RUNTIME_LOST` (this lane's leg 2) is read only inside `process-protocol.ts`, so it is no longer exported.
  - The path-cite test: main brought two relative cites from `packages/inference/src/contract/`, `../wire/model-listing.ts` in `sanitize.ts` and `../language-model/fetch.ts` in `secret-scrub.ts`, which resolve to no file. They are rooted now.
- Whole-tree error-name rule scan on the merged tree: 5421 files, 0 hits. `error-classify.ts` is clean now that sl13 matches by class. The one fatal is the ignored generated `ui/src/tokens/index.ts`.

| Command | Result |
| - | - |
| `pnpm typecheck` inference, server, contracts, client, tooling, `tsconfig.node.json` | first run TS2554 in the node world (above); after the fix, node exit 0, server exit 0 |
| `pnpm test:tools` eslint-error-name and comment-path-citations | 76/77, the path case red on main's two cites; after the fix, the cite suite 26/26 |
| `pnpm test tests/inference/conformance/vendor-literals.repo.int.test.ts` | 9/9 |
| `pnpm test tests/inference/backends tests/server/infra/plugin-host …/failure-kind-log.int.test.ts --maxWorkers=4` | 190 files, 1559/1559, at load about 15. No timeouts, 5350 included |
| `pnpm lint:eslint:changed` | 205 files, exit 0; `lint:eslint` on `process-protocol.ts` after the edit, exit 0 |
| `pnpm depcruise` | no violations, 11504 modules |
| `pnpm knip` | first run 1 unused export (above); rerun exit 0 |
| `pnpm knip:prod` | exit 0 |

## Live lanes

Re-listed with `git diff --name-only main...<branch>` and each lane worktree's status:
- `a85ede`: http/*, `language-model/stream.ts`, `local-light/model-cache.ts`, …
- `a6164f`: `responses-dialect.ts`, http/*, `stream.ts`, `stream-error-parts.test.ts`, …
- `a5f86d`: chat/rpg/inference doors.
- `a0ba3a`: connection/network.
- `ae6be6`: `plan/structured.ts`, rpg contracts.
- `aaff7c`: `local-light-copy.ts`, `model-cache.ts`, `eslint.config.ts`, `tooling/src/eslint/index.ts`.

No A3 cite edits fall in those files. This lane's own non-cite edits overlap them; each is kept to the literal or line:
- `stream.ts` (the class match);
- `responses-dialect.ts` (two export lines);
- `plan/structured.ts` (export of `TOOL_EXAMPLES_PREFIX`);
- `local-light-copy.ts` and `model-cache.ts` (the `TRANSFORMERS_LOADER_FRAMES` move);
- `stream-error-parts.test.ts`;
- `eslint.config.ts` and `tooling/src/eslint/index.ts` (one registration and one config block).

Expect small merge conflicts there.

## Commands and results

| Command | Result |
| - | - |
| `pnpm test:tools tests/tooling/eslint-error-name.test.ts` | 31/31 |
| `pnpm test:tools tests/tooling/doc/comment-path-citations.repo.int.test.ts` | after commit 70c48f75c8 on a clean status: 24/24 |
| `pnpm test tests/server/infra/plugin-host/host-error-wire.test.ts tests/server/domain/plugin/substrate/failure-kind.test.ts` | 6/6 |
| `pnpm test tests/server/infra/plugin-host/stuck-worker.int.test.ts tests/server/infra/plugin-host/membrane.int.test.ts` (quiet) | 80/80 |
| `pnpm depcruise` | first run 2 errors (suite tier), after the split: no violations, 11460 modules |
| `pnpm test` over plugin-host, plugin activation, buddy build, openai-compat sleep/wake, fact-warm, conformance, language-model and agent-sdk suites | 817 passed, 3 failed. The three are timing bounds overshot by 0.25 to 0.75 s while whole-tree ESLint ran beside them, in `stuck-worker.int.test.ts` ×2 and `membrane.int.test.ts` ×1; the guard also noted the mid-run edit to `error-name.ts`. Quiet rerun green |
| `pnpm typecheck` server, kit, contracts, client, ui, tooling, node, inference, tests-iso | exit 0 after the failure-kind spread fix |
| `pnpm lint:eslint <122 changed code files>` | exit 0 after the `CHARACTER_CLASS` regex fix |
| `pnpm exec biome check --write <changed>` | exit 0 |
| `pnpm test:tools tests/tooling/doc/ops/check.int.test.ts` | 1 inherited red: `docs/plans/model-facts/design.md` cites a missing `tasks.md`; no change under `docs/plans` |
| `pnpm lint:eslint:parts` (before the fixes) | 14 rule hits as tabled; also 2 conditional-test errors in the cite test, 3 super-linear regexes in `cites.ts` and 1 unnecessary condition in `error-name.ts`, all fixed |

Leg 2:

| Command | Result |
| - | - |
| `pnpm test:tools tests/tooling/eslint-error-name.test.ts` | 14 red against the leg-1 rule, then 47/47 |
| `pnpm test:tools tests/tooling/doc/comment-path-citations.repo.int.test.ts` | 26/26 (two earlier runs timed out under a parallel scan; rerun alone) |
| rule-only ESLint over 5416 `packages/*/src` files | 1 hit, the out-of-lane error-classify site |
| `pnpm test` over 12 plugin-host and failure-kind suites | 134/135; `membrane.int.test.ts` "endless then getter" missed its bound by 172 ms at load average 24-31; that case alone reran green |
| `pnpm test:ct` core-lifecycle, sandbox-frame, frame-script (`CT_PORT=3418`) | 32 passed; the new case red under a planted skip-check break |
| `pnpm typecheck` server, client, kit, tooling, node, tests-dom | exit 0 |
| `pnpm lint:eslint:changed` | 204 files; 2 errors in the new failure-kind-log test (a useless `void`, a bare `toThrow()`), fixed: the test now names the rejection, `PluginHostDeadlineError` or the guest's message, and passes 2/2; ESLint on it exit 0 |
| `pnpm depcruise` | no violations, 11462 modules |

Merge: `git merge main` ran clean with no conflicts in the six shared files. `InvalidResponseDataError.isInstance` stays in `stream.ts`. The error-classify `classifyTransportName(name, …)` call is unchanged on main, so it stays reported here. After the merge, the cite and rule suites passed 73/73, and `pnpm typecheck` on inference, tooling and node exited 0.

Owed to main: the whole-tree `pnpm lint:eslint:parts` after merge, and CTs for the sandbox-frame and background-video DOM sites (`tests/ui/content/sandbox-frame/*.ct.tsx`).

## Draft items

1. **The error-classify transport probe matches the class.**
   - What: `classifyTransportName(name, …)` in `packages/inference/src/backends/http/error-classify.ts` hands an error's `name` to a string probe. `orb/no-error-name-comparison` flags it; it was skipped because the file is in a live lane.
   - Why: a renamed undici or platform error silently misclassifies.
   - Done: the call narrows by class (`DOMException`, an SDK `isInstance`), and the rule runs at zero on `packages/inference`.
2. **The OpenAI and Google SDK function-tool warnings classify as an unsupported tool.**
   - What: `@ai-sdk/openai` and `@ai-sdk/google` warn `function tool ${name}`, which `TOOL_FEATURE_PREFIXES` misses, so the warning lands as `sdk_unsupported_setting`.
   - Why: the notice names the wrong kind.
   - Done: a case in `unmodelled-sdk-members.test.ts` drives the real warning and reads `sdk_unsupported_tool`.
3. **The detached-load fixture imports the loader frames.**
   - What: `tests/server/domain/connection/local-light-detached-load.int.test.ts` spells `getModelFile` in its script string.
   - Why: a copied vendor name drifts silently.
   - Done: the fixture builds its frames from `TRANSFORMERS_LOADER_FRAMES`.
4. **The 102 unlandable cites get a hand anchor where one exists.**
   - What: the cites listed above were stripped to their path.
   - Why: a path alone is a weaker pointer than a symbol.
   - Done: each names a symbol or stays path-only with a reason.
5. **The model-matrix cites name rows, not the whole table.**
   - What: `model-matrix-anthropic.md` and `model-matrix-openai.md` cites now say `anthropicRows` or `openaiRows` (or a field chain), which is correct but no longer names the row.
   - Why: a reader must find the row by model id.
   - Done: each cite names its row's model id beside the table symbol.

## Lessons

- A codemod map applied globally is wrong for bare `:N` continuations; they need line-scoped application.
- A nearest-directory tie-break is a guess, not a resolution.
