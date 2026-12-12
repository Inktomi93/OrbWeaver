# Rules train review: `wt/train-rules` (5244, 5245, 5246, 5247, 5250, 5251, 5252)

Verdict: BLOCKING, for one reason. The merged train fails ESLint. `packages/inference/src/backends/openai-compat/reachability.ts:194` still spells `wire: "openai-compat"`. lintA added that line, and lintB's rule refuses it; the merge had no textual conflict, so neither lane saw it. The fix is one token (`WIRE.openaiCompat`). Every other acceptance clause is MET. Both security-review gaps are closed and each one goes red under mutation. The other findings are P3 holes in the new rules and one behavior change in wrapFetch.

Reviewed: `wt/train-rules` at `5ce259b1dc`, 9 commits ahead of main and 0 behind (`git rev-list --left-right --count main...wt/train-rules` = `0 9`), 76 files. I worked in a throwaway worktree, `.claude/worktrees/review-rules-train` (detached at `5ce259b1dc`, bootstrapped by the post-checkout hook). Every plant was restored from `git show HEAD:<path>`, and the worktree was removed afterwards. The lane reports were read as hypotheses only.

## Verdict table (A1)

| Item | Done-when clause | Verdict | Evidence |
| - | - | - | - |
| 5244 | Rule on at zero, no baseline or suppression | MET | `eslint.config.ts` block `files: packages/inference/src/**/*.{ts,tsx}`, `ignores: homes(capped-body.ts)`. The merged-tree lint of `packages/inference/src` has no `orb/no-unbounded-reply-read` hit. |
| 5244 | Rule test: a raw read refused, the capped reader admitted | MET | `tests/tooling/eslint-inference-http.test.ts`, 31/31. My probe refused `new Response(res.body).text()`. |
| 5244 | Every former site reads through the capped reader, suites green | MET | The one remaining site is `local-light/model-cache.ts:464` → `readHeadFileBody` (`:406`). It is a local byte reader, not `capped-body.ts`, because policy `local-light-worker-no-door` (`.dependency-cruiser.ts:2436`) bars the worker from every `index.ts`, and `capped-body.ts` imports `#contract`. That reason holds. `head-download-cap.int.test.ts` is green in the inference run. |
| 5245 | Rule on at zero; refused raw fetch and admitted door call tested | MET | Block `backends/**`, ignoring `backends/http/**`. Zero hits on the merged tree, and the test file is green. |
| 5245 | Every former site goes through the door, suites green | MET | The wake POST is `fetchJson({ answerAnyStatus: true })` (`reachability.ts:186-201`), and the inference suites are green. |
| 5246 | Rule on at zero, a test per refused shape | MET | Four selectors (`inference-http.ts:124-141`), 6 refusal cases, zero hits on the tree. |
| 5246 | No hand-built scrub remains; http and connection suites green | MET | Lint zero. `tests/inference`: 327 files passed. `tests/server/domain/connection` plus send-availability: 41 files and 191 tests passed. |
| 5247 | Rule, registry and tests (refused literal, admitted import, home admitted) | MET | `tooling/src/eslint/vocabulary-literal.ts`, `VOCABULARY_HOMES` (`:30`), `eslint-vocabulary-literal.test.ts` 32/32 |
| 5247 | On at zero across inference and contracts-inference, no baseline | **NOT MET on the train** | `pnpm lint:eslint packages/inference/src packages/contracts/src/inference` reports `reachability.ts:194:13 orb/vocabulary-literal`. `lint:eslint:changed` (76 files) has the same single error. It was green on each lane branch. |
| 5247 | Report lists each tuple and each literal kept as a different concept | MET | lintB report §"Registered tuples", §"Literals kept as a different concept" |
| 5250 | `tsc` refuses the table until every path answers every step; the test proves cited sites | MET | Plant: deleting `local-light-rerank.clamp` gives `pnpm typecheck tooling/tsconfig.json` exit 2, TS2741 at `inference-turn-steps.ts:235`. The step test passes 96/96 on HEAD. |
| 5250 | Each skip carries its reason, no zero cell | MET | `MIN_REASON_LENGTH` 30; every skip string is longer. Holes are in F7. |
| 5251 | A dead repo path in a curated cite fails, vendor URLs skipped | MET | Plant: prefixing `docs/law/review-planted-dead.md` to `curated/deepseek.ts:77` makes the test fail with `deepseek.ts:77 docs/law/review-planted-dead.md`. Vendor URLs pass in the reader case. |
| 5252 | Editing a frozen table fails, naming the table and why | MET | Plant: `summarize: 8→9` in `NARROWING_BUILD_FEATURES.google` fails with "…is frozen (stored fingerprints hash exactly these values; an edit re-indexes every library.), and its content moved…" |
| 5252 | Only header-declared frozen tables are hashed | MET | Only `FROZEN[...]`-marked constants are hashed (case "an undeclared table is never hashed"). The marker counts in any comment of the file, not only the header, which is harmless. |
| Security gap 1 | A not-JSON cause quotes no key fragment | CLOSED | `fetch-json.ts:98-113` has no cause. Restoring the old `JSON.parse` + `scrubbedCause` makes `fetch-json-failure.test.ts` red: `'Unexpected token \'s\', "synthetic-"... is not valid JSON'`. |
| Security gap 2 | The backend wiring of the wake scrub set is proven | CLOSED | Setting `openai-compat/index.ts` to `secrets: NO_PROVIDER_SECRETS` makes `sleep-read-scrub.int.test.ts` red: `'sleep probe: HTTP 401 — invalid api key synthetic-runtime-fixture-key'`. The suite drives the composed root's executor. |

## Findings

| Rank | Finding | Where |
| - | - | - |
| P2 (blocking) | F1: the merged train is ESLint-red | `packages/inference/src/backends/openai-compat/reachability.ts:194` |
| P3 | F2: torn declared-JSON success replies are classified differently now | `packages/inference/src/backends/language-model/fetch.ts:262-270` |
| P3 (effect unproven) | F3: the new success cap can refuse a billed Google 4K image reply that carries several images | `fetch.ts:265-270` via `google/images.ts:54` |
| P3 | F4: `orb/vocabulary-literal` admits wire members in `Set.has`, `indexOf`, `includes` and element-access slots (19 live spellings, one rewritten line beside one it missed) | `packages/inference/src/roles/backends.ts:106,108` |
| P3 | F5: `orb/no-raw-injected-fetch` has three holes: a narrower fetch type, `.call`/`Reflect.apply`, and the scope stopping at `backends/` | `tooling/src/eslint/inference-http.ts:61-69`; `packages/inference/src/catalog/detect.ts:85` |
| P3 | F6: `orb/no-hand-built-scrub` misses a templated rebuild and refuses a fixed-text cause | `tooling/src/eslint/inference-http.ts:131,136` |
| P3 | F7: the whole-path step check admits a catch that rethrows raw in one branch. `TASK_PATHS` is a hand list. | `tests/tooling/inference-turn-steps.test.ts:119-171`; `tooling/src/eslint/inference-turn-steps.ts:99` |
| P3 | F8: `orb/no-unbounded-reply-read` cannot see a body drained as a stream | `tooling/src/eslint/inference-http.ts:79-83` |

### F1 (P2, blocking): the merged train fails ESLint

- Input: the merged tree at `5ce259b1dc`.
- Expected: `orb/vocabulary-literal` on at zero (5247).
- Actual: `reachability.ts:194:13 error Import the vocabulary member WIRE.openaiCompat instead of spelling "openai-compat"`.
- Cause: lintA (`8ee93adc5d`) rewrote the wake POST onto `fetchJson` with a fresh `wire: "openai-compat"`. lintB's codemod ran on its own base, where that line did not exist. The same file's `readJson` (`:57`) already reads `WIRE.openaiCompat`.
- Effect: pre-push ESLint and CI lint go red.
- Fix: one token in the merge commit. Then re-run `pnpm lint:eslint packages/inference/src packages/contracts/src/inference`.

### F2 (P3): torn JSON successes now fail with a different classification

The question was whether "a JSON body torn mid-read now fails the send" changes retry behavior. It changes the classification, and through it the retry verdict for one tear kind.

Probe: a scratch int test through the composed root's `executor.embed`, on a custom OpenAI-compatible connection. The reply declares `application/json`, sends `{"data":[{"embedding":[0.1,` and then errors the stream. For the before column, I removed `boundedSuccess` from `fetch.ts:262` and restored it afterwards.

| Tear | Before (SDK reads the body) | After (wrapFetch reads it) |
| - | - | - |
| `TypeError("terminated")` ← `UND_ERR_SOCKET` | `unknown`, final, `apiErrorStatus 200`, "Failed to process successful response" | `unknown`, final, no status, "Cannot connect to API: terminated" |
| `TypeError("terminated")` ← `ECONNRESET` | `unknown`, final, status 200 | **`server`, retryable**, no status |
| a plain stream `Error` | `unknown`, final, status 200 | `unknown`, final, no status, raw message |

POSTs per send: 1 in every case, so the backend does not retry inside itself. Retry is the caller's.

Mechanism: before, the SDK wrapped the tear as `APICallError` carrying `statusCode: 200`. `classifyHttpError` (`error-classify.ts:406-415`) then classified by status, and 200 maps to `unknown`. Now `readCapped` rethrows the tear from inside `fetch`, and the SDK's `handleFetchError` (provider-utils 5.0.88) makes a status-less `APICallError`, so `classifyUnreachable` reads `ECONNRESET` as retryable.

The new reading is arguably more correct: a reset is transient. But three things are unannounced:
- The retry verdict flips for one tear kind.
- `apiErrorStatus` is dropped.
- The message says "Cannot connect" for a server that did connect.

The `fetch.ts` header says only that an oversized body is refused. The lane's test pins only that the tear propagates (`reply-body-guard.test.ts`, `rejects.toBe(tear)`). Recommend a one-line header note and an owner nod. No fix is required.

### F3 (P3, code confirmed, effect unproven): Google 4K image replies against the 64 MiB cap

- `googleProviderFor` builds over `wrapFetch`, so Gemini image generation now reads its JSON reply at `SUCCESS_BODY_LIMIT` = 67,108,864 UTF-16 units (`http/wire-literals.ts:17`). Before, the SDK's own bound was 2 GiB.
- One 4K `gemini-3-pro-image` reply runs past 20 MB, per a Google forum report dated 2026-12-07 (discuss.ai.google.dev/t/210720, read through websearch).
- `curated/google.ts:337` offers `4K`. `runGoogleGenerateImage` sends one `generateContent` with no image count (`google/images.ts:54-66`). Google's model page bounds the images per reply only by 32,768 output tokens.
- A prompt that asks for three or more 4K images can therefore pass the cap. It is then refused as `server`, final, after Google has billed it.
- Not reproduced live: that needs a billed 4K multi-image call.

The other replies the brief named are inside the cap:

| Reply | Size | Verdict |
| - | - | - |
| openai-compat embed batch | at most 128 items (`DEFAULT_CHUNK_ITEMS`, `openai-compat/embed.ts:60,300`) × 4096 dims × about 22 chars, about 11.5 MB | Under the cap |
| Google embed batch | 100 items (SDK `maxEmbeddingsPerCall`) × 3072 dims × about 22 chars, about 6.8 MB | Under the cap |
| openai images-API path | Was already read through `readSuccessBody` before this train (`openai-compat/images.ts:140`) | Not new |

Recommend measuring one real 4K reply before the next release, or capping the Google image path separately.

A4 detail:
- **(a) Over-cap refusal: CONFIRMED.** `reply-body-guard.test.ts` and `task-paths.int.test.ts` refuse an over-cap body as a typed `ProviderError` (`server`, final), and the source is cancelled before it is drained. Both run green in the 327-file inference run. Removing `boundedSuccess` makes them red; I re-proved this with the same removal in the F2 probe build, and the lane reported the same.
- **(b) Streams pass: CONFIRMED.** "an event stream as long passes to the SDK unread", with `pulled() === 0`.
- **Gate:** the cap keys on a declared JSON content type, so a JSON reply that declares another type, or none, still reaches the SDK's 2 GiB reader. This is documented intent (`fetch.ts:8-10`, kept so NDJSON passes), so it is not a finding.

### F4 (P3): the vocabulary rule admits members in collection-method and element-access slots

- Probe, `packages/inference/src/backends/zz-probe/probe2.ts`:
  - `new Set<Wire>(WIRES).has("local-light")`, `WIRES.indexOf("agent-sdk")`, `WIRES.includes("local-light")` and `WIRE_DEFS["anthropic-messages"]`: no report.
  - `"google-generative-ai" satisfies Wire` and `const l: readonly Wire[] = ["local-light"]`: refused.
- Live instance: `roles/backends.ts:110` was rewritten to `skipped.delete(WIRE.agentSdk)`, while `:106` `skipped.has("agent-sdk")` and `:108` `BACKEND_DEFS["agent-sdk"]` stay bare.
- `rg` for `\w["<wire>"]` and `.(has|includes|indexOf|get)("<wire>")` in the rule's scope finds 19 lines, 18 of them code. Examples: `contracts/src/inference/features.ts:810-897` (12 lines), `agent-sdk/runner.ts:172`, `openai-compat/chat.ts:182`, `openai-compat/diagnostics.ts:44`.
- `tsc` still refuses a renamed member at each of these sites, so nothing drifts silently. The cost is one-spelling consistency, against the rule's header claim.
- I did not isolate why `has` and `delete` resolve differently. Both take `T` in the lib.

### F5 (P3): holes in `orb/no-raw-injected-fetch`

Probe, `zz-probe/probe.ts`:
- `deps.post(...)` with `post: (url: string, init: RequestInit) => Promise<Response>` is admitted. `isFetch` needs assignability both ways (`inference-http.ts:62`), and a narrower parameter fails the fetch→type direction.
- `deps.fetch.call(undefined, url)` and `Reflect.apply(deps.fetch, ...)` are admitted.
- `deps.fetch(url)` is refused (control).
- `grep` finds no narrower fetch type in `packages/inference/src` today, so the narrow-type and indirect-call holes are latent.

Scope:
- With the rule forced on `catalog/`, `resolve/`, `roles/` and `capability/`, it reports `catalog/detect.ts:85`. That site sends a keyed injected fetch outside the door. It reads capped and refuses redirects, but it gets no shared classification.
- The item scoped the rule to `backends/**`, so this is MET as written, and detect is the only out-of-scope sender.

### F6 (P3): holes in `orb/no-hand-built-scrub`

Probe results:
- `new Error(\`probe: ${scrubbedText(raw, secrets)}\`)`: admitted. The selector needs the scrub call as the direct first argument (`inference-http.ts:136`).
- The variable hop `const safe = …; new Error(safe)` is admitted. The lane documents this one.
- `new Error("probe failed", { cause: new Error("no reply arrived") })` is refused (`:131`). Nothing was thrown there, so no class or system code was lost: a false positive.
- No tree site hits either shape today.
- `Error(scrubbedText(...))` without `new` is not a hole: Biome's `useConsistentBuiltinInstantiation` rewrites it into the refused shape.

### F7 (P3): the step-table holes

1. Partial catch. I changed the `runGoogleImageEmbed` catch (`google/embed.ts:269`) to `if (err instanceof ProviderError) throw providerErrorOf(...); throw err;`. `inference-turn-steps.test.ts` stays 96/96, because `catchesWith` asks only whether the catch calls the helper, not whether every exit does. The behavioral test `embed-call.int.test.ts` "image bytes … undecodable" would still catch this site.
2. A returned promise is judged only when the `return` holds a call (`:163`). A `const p = send(); … return p` escapes.
3. `TASK_PATHS` is hand-listed (`inference-turn-steps.ts:99-111`). A new wire's `embed`, `imageEmbed`, `rerank` or `generateImage` is not forced into it. Deriving the rows from `TASK_METHOD` × each wire's backend would close that.

### F8 (P3): `orb/no-unbounded-reply-read` judges `Response` methods only

- `for await (const chunk of res.body)` and a `res.body.getReader()` loop with no bound are both admitted (`zz-probe/probe2.ts`).
- The `any` chunk did draw `no-unsafe-argument`, but that does not refuse the read.
- No such site exists in the tree. `model-cache.ts`'s reader is bounded.

## A2: allowed lists and scope globs

| Rule | Files | Ignores and admitted shapes | Reason holds? |
| - | - | - | - |
| `orb/no-unbounded-reply-read` | `packages/inference/src/**/*.{ts,tsx}` | `capped-body.ts`; `Blob`, `Request` and SDK replies by type | Yes |
| `orb/no-raw-injected-fetch` | `packages/inference/src/backends/**/*.{ts,tsx}` | `backends/http/**`; a function itself typed as fetch (wrapFetch, observingFetch, ollamaNativeFetch); a fetch handed to an SDK | Yes. The decorator exemption is broad: a fetch-typed function may send to any URL. |
| `orb/no-hand-built-scrub` | `packages/inference/src/**/*.{ts,tsx}` | `sanitize.ts` | Yes |
| `orb/vocabulary-literal` | `packages/inference/src/**/*.ts`, `packages/contracts/src/inference/**/*.ts` | each vocabulary's own home; single-member slots; subset slots with no reachable annotation; keys and type positions | Yes, each one documented in the rule header |

- The vocabulary block omits `.tsx`. `git ls-files` lists 0 tsx files in both trees, so nothing escapes today.
- Out of scope today: forcing the vocabulary rule on `packages/server/src/domain` plus `packages/contracts/src/providers` reports 48 errors, 46 of them in `server/src/domain/chat/engine/engine.ts` and the rest in `imagery/verbs/generate-picture.ts`. This is information for a follow-up item, not a defect of 5247's scope.

## A3: the vocabulary codemod changes no runtime value

- I checked all 210 sites, not a sample of 20. A script (`rv-codemod-check.py` in the session scratchpad) read each member map's values from its home file at the train head. Then, for every member reference the lintB commit (`267ed58aaf`) adds, it confirmed that the member exists and that its value is the literal the same hunk removes.
- Result: 210 references in 33 files, 0 mismatches.
- A visual sample of 21 lines (every 10th added reference) agrees: `wire:` fields in curated match rows, `dialect: DIALECT.openaiCompatible`, `warning: WARNING_CODE.toolChoiceDowngraded`, `?? DIALECT.openaiCompatible` defaults.
- `OUTPUT_CAP_BODY_KEY` (main, `wire-vocabulary.ts:58`) was `{ maxTokens: "max_tokens", maxCompletionTokens: "max_completion_tokens" }`. `OUTPUT_CAP_FIELD` (`contracts/src/inference/features.ts:340`) has the same keys and values.
- Its readers:
  - `body.ts:212` destructures the same two names.
  - `ollama-native.ts` reads `OUTPUT_CAP_FIELDS`, which is `["max_tokens", "max_completion_tokens"]`, the same order `Object.values` gave.
  - `builtin-providers.ts:245` reads `OUTPUT_CAP_FIELD.maxCompletionTokens`.
- `OUTPUT_CAP_BODY_KEY` no longer appears anywhere in the train tree.
- Import-order risk: `wires.ts` imports only `apis.ts` and `tasks.ts`, and every contracts and inference suite loads, so no TDZ cycle was introduced.

## A5: the frozen hash, the citation extension and the step table

- Cost:
  - `frozen-tables.repo.int.test.ts`: 134 ms.
  - `inference-turn-steps.test.ts`: 463 ms.
  - The evidence extension rides the existing citation test, whose path case took 12.2 s of a 50 s file. That file was already in pre-push.
- Placement: all three are in lefthook `pre-push` → `repo-integrity` (`lefthook.yml:95-113`). That is the right set, because CI does not run `test:tools`.
- Flake: none is plausible. All three are pure parses of tracked files with no clock and no network.
- Staleness:
  - Frozen: a frozen table that spelled a value through an imported constant would move without moving its digest. Today's two tables are all literals (checked).
  - Step table: it fails loudly on a renamed entry or helper, as the turn table's `servedTierNote` drift shows. It does not see a new task path (F7.3).
  - Citations: they fail closed on a cite spelled through an import or a call (`evidenceSource` throws).
- The two rule tests (`eslint-inference-http`, `eslint-vocabulary-literal`) stay hand-run, which is house policy for tooling tests.

## A6: shortcut hunt

- No deleted, skipped or loosened test in the range.
- `reply-body-guard.test.ts`'s torn-tap cases moved to `EVENT_STREAM`. The lane names the reason: a JSON reply is now read ahead. The JSON tear is covered by the new case.
- No suppression and no new `biome-ignore` beyond the two TypeFlags bitfield ones, each with its reason.
- `HEAD_FILE_LIMIT_BYTES` gained a test-reach row with its reason.
- `TURN_STEPS` helper renames (`servedTierWarnings`, `openHostedTurn`) fix a table that was red on main. They belong to this item's test going into pre-push.
- The open class the lintA follow-up named (SyntaxError causes at `response-map.ts:187`, `ollama-native.ts:399`, `sse.ts:43`, `ollama-native.ts:86`) is filed as 5256.

## Suspicions (not findings)

- `vocabulary-literal` counts a slot as the vocabulary's when the slot "holds every member, sentinels of its own allowed". Any wider union that happens to contain all three `DIALECT` members, or both `OUTPUT_CAP_FIELD` members, would therefore be refused as that vocabulary. I found no such type in the tree.
- `wrapFetch` re-frames a capped JSON body as a string, and `openai-compat/images.ts:140` reads it again. A body near the cap then holds about 3× its size in memory for one call.

## Commands

| Command (in the review worktree) | Result |
| - | - |
| `pnpm lint:eslint packages/inference/src packages/contracts/src/inference` | exit 1, the one F1 error |
| `pnpm lint:eslint:changed` | 76 files; exit 1, the same single error |
| `pnpm test:tools` on the five train tooling tests | 5 files, 184/184 |
| `pnpm test tests/inference tests/contracts/inference tests/kit/strings` | 327 files and 3377 tests passed, 12 files skipped. Exit 1 came only from the working-tree guard, which saw my probe files. A google `embed.ts` plant was live for about a minute of that run; `embed-call.int.test.ts` was re-run alone afterwards and is green. |
| `pnpm test tests/server/domain/connection …/send-availability-endpoint.int.test.ts` | 41 files, 191 passed |
| `pnpm typecheck` for inference, contracts, kit, tooling, server and `tsconfig.node.json` | exit 0 |
| `pnpm depcruise` | no violations; 11349 modules, 76848 dependencies |
| Rule probes (`probe.ts`, `probe2.ts` under `backends/zz-probe/`) | as in F4, F5, F6 and F8 |
| `pnpm lint:eslint --rule '{"orb/no-raw-injected-fetch":"error"}'` on `catalog`, `resolve`, `roles` and `capability` | 1 hit, `catalog/detect.ts:85` |
| `pnpm lint:eslint --rule '{"orb/vocabulary-literal":"error"}'` on `server/src/domain` and `contracts/src/providers` | 48 errors in 2 files |
| Torn-reply probe, train and then without `boundedSuccess` | as in the F2 table |
| Mutations: not-JSON cause restored; wake set to `NO_PROVIDER_SECRETS`; partial catch; frozen value; dead cite; missing cell | red, red, green (the F7 hole), red, red, TS2741, in that order |
| `python3 -I rv-codemod-check.py` | 210 references, 0 mismatches |
| `git worktree remove .claude/worktrees/review-rules-train` | removed |

## New board items (for the orchestrator)

1. "The rules train's merge spells WIRE at the wake POST". What: `reachability.ts:194` reads `WIRE.openaiCompat`. Done: the merged tree lints at zero. This belongs in the train's merge commit, not on the board.
2. "Torn JSON success classification is stated". What: record F2's change in the `fetch.ts` header, or keep the 200 status on a torn success. Done: a test pins the chosen kind and retry verdict for an `ECONNRESET` tear.
3. "Google image replies fit the success bound or carry their own". What: measure a 4K multi-image Gemini reply, then lift the image path's bound or cap the image count. Done: a recorded size and a test at the chosen bound.
4. "The vocabulary rule reads collection and index slots". What: cover F4's shapes, and fix the 18 code lines. Done: `roles/backends.ts:106` is refused.
5. "Inference HTTP guard holes". What: F5, F6, F7 and F8 as rule or test cases. Done: each probe shape is refused, and the fixed-text cause passes.
