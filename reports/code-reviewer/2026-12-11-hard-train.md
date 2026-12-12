# Hardening train review: rulesD (5249, 5257) + typesE (5253-5256)

Branch `wt/train-hard` at `6c1f5bbce5`; range `main..wt/train-hard` (merge base = main `832d4b845d`): `96b1d163d6` (rulesD), `3b73e2192b` (typesE), two merge commits. 80 files, +1725 -599.

The lane reports were treated as leads. Every verdict below rests on a check run in this session: on the train tree, or on a throwaway worktree `.claude/worktrees/cr-hard-probe` (detached at `6c1f5bbce5`, `pnpm worktree:bootstrap` exit 0, removed after; `git status` was clean before removal).

## Verdict

**Blocking on one P2 (F1), and only because of the law row.** The code change behind F1 is right: a 2xx whose body is not JSON is now final, which stops an automatic resend of a billed chat request. But it reverses a stated law row without amending it, and no ruling records the reversal. The fix is one line. Everything else either holds or is a P3 rule gap for the board.

| Item | Verdict |
| - | - |
| A1 Done-when | 11 of 12 clauses MET, 1 PARTIAL (5257 clause 1: the named holes are closed, but sibling shapes of the same holes escape) |
| A2 retry behavior | One producer family changed its retry answer: the 2xx not-JSON reply went from `server`/retryable to `unknown`/final. The change is right. It is not P1 (no new billed resend) and not P2 (no automatic recovery lost on any path that retries). The law row is stale (F1). The client loses its Retry button on that failure: route to ux-reviewer. Removing the runtime override loses nothing reachable from untyped input. |
| A3 no runtime value change | CONFIRMED. All 33 alias use sites map to the member their alias held (all of them were checked, not a sample of 20). The delta keys moved verbatim. `BUILTIN_PROVIDER_ROWS` and `PROTOCOL_DEFAULT_FEATURES` are deep-equal at runtime between main and the train. |
| A4 bounded-read semantics | CONFIRMED identical on 8 scripted streams for both adopters: limit, `whole`, tear-down, cancel and the refusal. The one difference is internal: the local-light reader now buffers the over-limit chunk before refusing. |
| A5 plants | 24 plants red as claimed; 4 admitted as claimed; 10 escapes (F2-F6). Lane-claimed `tsc` plants: 9 of 9 red, plus 1 green control. |
| A6 | F1 (P2), F2-F6 (P3). No escape hatches, no weakened tests. |

## A1: Done-when clauses

| Item | Clause | Grade | Evidence |
| - | - | - | - |
| 5249 | Rule on at zero over `packages/inference/**` and `packages/contracts/src/inference/**`, with tests for a refused chain, an admitted sink, and an admitted two-member union | MET | Rule registered at `eslint.config.ts:2491-2496` (train). `pnpm lint:eslint packages/inference/src packages/contracts/src/inference` on the probe tree: exit 0. Tests at `tests/tooling/eslint-closed-union-dispatch.test.ts:65-90` (refused), `:92-110` (assertNever, `satisfies never`, two-member, mixed, open string), `:112` (contracts scope). Plants P01/P02 red, P04 admitted. |
| 5249 | The reasoning-mode chain ends in a sink, with a type test that a new mode fails `tsc` | MET | `packages/inference/src/plan/reasoning.ts:910-923` is a switch with `assertNever(resolved, "agentSdkSpelling")` at `:922`. No branch changes behavior: `"none"` with `enabled` true fell into the enabled `else` on main too, and `:901` returns early when thinking is off. Test `eslint-closed-union-dispatch.test.ts:122` passed (14.2 s). My own plant T1 (a fifth mode in `REASONING_MODES`) gives TS2345 at `reasoning.ts:922`. |
| 5253 | A copy that misses a key fails `tsc`, and a re-mint outside `carried()` has no path | MET | `turn-input.ts:398` and `chat-rounds.ts:90` are mapped `copied` records. Plants: T2 (drop `signal` from the agent-sdk copy) gives TS2741 at `turn-input.ts:398`; T3 (drop `tools` from the forced round) gives TS2741 at `chat-rounds.ts:90`; T8 (`{ kind: held.kind, retryable: held.retryable }`) gives TS2345; T9 (`{ ...held }`) gives TS2345; control T10 (`{ ...held.carried() }`) compiles. |
| 5253 | Retry for a kind comes from one table, and the error suites pin each kind's policy | MET | `PROVIDER_ERROR_RETRY` at `packages/inference/src/contract/errors.ts:72`, `ProviderErrorClass` at `:96`, `retryRefused` at `:108`. The pin is `tests/inference/contract/provider-error-class.test-d.ts:10-32`, every kind, typechecked by `pnpm typecheck tsconfig.node.json` (exit 0). Plant T4 (`invalid` with `retryable: true` in `sse.ts`) gives TS2345. The pin is a type test, not a runtime suite; that is the right layer for a type fact. |
| 5254 | Every listed body has a typed shape, and a misspelled key fails lint or `tsc` | MET | Plants: T5 (`raw-tap.ts` key `reasoning_contnet`) TS2353; T6 (`image-embed.ts` `add_generation_promt`) TS2561; T7 (`VLLM_REASONING_KEYS` misspelled) TS2820. `literouter.ts` reads `CHAT_BODY_KEY.reasoningEffort`. Caveat: the row schema's `reasoningKeys` still takes `string[]`, so a literal written inline on a new built-in row is unchecked. Only the listed site is typed, which is what the clause asks. |
| 5254 | The body suites pass on every wire the bodies serve | MET | `pnpm test tests/inference tests/kit/bounded-read tests/contracts/inference tests/server/domain/connection/verbs/ollama-wire.int.test.ts`: 328 files passed, 12 skipped; 3389 tests passed. The run's exit 1 came only from the working-tree guard, tripped by my own probe files. |
| 5255 | No `*_WIRE` alias remains, the two tuples are registered, and the rule stays at zero | MET | Main had 7 aliases: `agent-sdk/contract.ts:25`, `openai-compat/index.ts:27`, `anthropic-messages/contract.ts:16`, `google/options.ts:18`, `local-light/model-cache.ts:31`, `catalog/readers/google.ts:15`, `catalog/readers/anthropic.ts:16`. The train has 0; the remaining `*_WIRE` names are other concepts. `EFFORT_SPELLING`, `THINKING_OFF_SPELLING` and `CHAT_DELTA_KEY` are registered at `tooling/src/eslint/vocabulary-literal.ts:41-43`. Lint over inference + contracts/inference: exit 0. |
| 5256 | No upstream parse failure carries a quoting cause or message, each shown red first | MET | `fetch-json.ts:100` (`notJsonReply`, no cause), `response-map.ts:195`, `images.ts:146`, `sse.ts` (fixed message), and `ollama-native.ts` `parseLine` (no cause). The four `JSON.parse` sites left in inference (`diagnostics.ts:131`, `language-model/fetch.ts:82`, `contract/chat.ts:349`, `plan/reply.ts:48`) parse our own serialization or model-written arguments, never an upstream body. Mutation: restoring a `SyntaxError` cause in `fetch-json` and a payload quote in `sse` turns 3 cases red. |
| 5256 | `ollama-native.ts:86` judged and its outcome recorded | MET | The throw stays without a cause, and the comment above `notJson` gives the reason. The reachability judgment is in the lane report. |
| 5257 | Each hole has a red-first rule test, the fixed rules stay at zero, the fixed-text cause is admitted | PARTIAL | Every named hole is closed by plant: P05-P08 (has/includes/indexOf/element key), P10-P12 (narrow sender, `.call`, `Reflect.apply`), the catalog scope, P15/P16 (template, concatenation), P21-P24 (`getReader`, `for await`, `Array.fromAsync`, `pipeThrough` constant), a real-file raw rethrow on one branch of `rerank.ts`, and a `const` promise returned later. Fixed-text causes P18/P19 are admitted. Lint is at zero. PARTIAL because sibling shapes of the same holes escape: a `let` promise returned later, a destructured `tee`, `pipeTo`, a URL-typed sender, and a scrubbed text held in a constant (F2-F5). |
| 5257 | Task paths come from the backends' wiring, so a new path must answer the table | MET | `TaskPath` is derived from `WIRE_DEFS` serves × `TASK_DEFS[t].chatApi === false` (`tooling/src/eslint/inference-turn-steps.ts:114`). `TASK_WIRING_FILES` (`:117`) feeds the test that every entry is called or exported by its wire's wiring. A plant from the lane report (dropping a row gives TS2741) is consistent with `satisfies Record<TaskPath, ...>` at `:136`. The tokenize path is still listed by hand (`:114`), as no task names it. |

## A2: retry behavior

### Producer census, main against the train

Method: a script over `git ls-files packages/inference/src packages/server/src` (scanned = 2315 files on each side) counted every literal `kind: "<k>", retryable: <v>` pair (scratch `cr-hard-census.py`). The diff's changed `retryable`/`kind` lines were read by hand, and so were the non-literal producers: `classifyHttpStatus`, `classifyAnswerBody`, `classifyTransportName`, `classifyUnreachable`, `classifyAssistantError`, `classifyResultSubtype`, `classifyTerminalReason`, `frameFailure`, the spelled refusals in `server-refusals.ts` and the local-light worker boundary.

| Kind | Policy (train) | Literal producers, main | Literal producers, train | Answer changed? |
| - | - | - | - | - |
| aborted | never | 19 false | 19 false | no |
| auth_failed | never | 4 false | 4 false | no |
| billing | never | 5 false | 5 false | no |
| context_overflow | never | 2 false | 2 false | no |
| forbidden | never | 3 false | 3 false | no |
| invalid | never | 104 false | 105 false | +1 producer: the sse data line (main threw a plain `Error`) |
| max_output | never | 2 false | 2 false | no |
| model_unavailable | per-case | 2 false, 1 true | same | no |
| moderation | never | 1 false | 1 false | no |
| rate_limit | per-case | 3 true, 1 false | same | no |
| refused | never | 3 false | 3 false | no |
| server | per-case | 23 true, 17 false | 21 true, 17 false | **yes**: the 2 `server`/true not-JSON producers (`fetch-json.ts`, `response-map.ts`) now answer through `classifyHttpStatus` |
| truncated | always | 5 true | 5 true | no |
| uncomposable | never | 2 false | 2 false | no |
| unknown | never | 7 false | 7 false | no, but it gains the not-JSON reply through `classifyHttpStatus` |

No fixed kind had a dissenting producer on main, so the new table changed no literal.

### The producers whose answer changed

1. **The 2xx not-JSON reply** (`fetch-json.ts:100` `notJsonReply`, used at `fetch-json.ts:111`, `response-map.ts:195` and `images.ts:146`): `server`/true became `unknown`/false. `classifyHttpStatus` maps a 2xx to its `unknown` fallback (`error-classify.ts:76`).
   - Only one path retries on `retryable`: `runWithPreCommitRetry` (`backends/http/retry.ts:87`), called only from `language-model/turn.ts:219`. On main, a declared-JSON 2xx chat reply that did not parse (response-map) was resent up to `DEFAULT_MAX_ATTEMPTS = 3` times. That request was accepted and possibly billed, so main had the billed-resend shape, and the train removes it.
   - The `fetchJson` callers (listing, reachability, diagnostics, rerank, embeddings, tokens, uploads, router images; 15 functions by `codegraph callers fetchJson`) never ran under that retry loop, so no automatic recovery is lost.
   - **Judgment: the change is right.** It is not P1 (it removes a billed resend rather than adding one) and not P2 (nothing that recovered automatically now fails).
   - Two consequences remain. The law row is stale (F1). And the user-visible Retry action on a failed reply renders only when `retryable` is true (`packages/client/src/features/chat/components/composer-reply-failure-line.tsx:110`), so this failure no longer offers Retry. That belongs to **ux-reviewer**.
2. **The sse data line** (`sse.ts`): a plain `Error` quoting 200 characters became `invalid`/final. On main the plain `Error` would fall to `classifyTransportName`. Its transient regex (`error-classify.ts:25`) reads the message, and that message carried payload text, so a payload containing "timeout", "connection", "network" or "overload" could have been classed `server`/retryable. Effect unproven (no probe). Listed under suspicions.
3. **The images 2xx not-JSON reply**: main threw a raw `SyntaxError` from inside the SDK fetch override, which `classifyHttpError` reads with no status. Its message (`Unexpected token ...`) matches no transient pattern, so main's answer was the `unknown` floor: unchanged in practice.
4. **`retryRefused` replacing two hand `retryable: false` sites.** It differs from main only for an `always` kind (`truncated`).
   - `classifyHttpAnswer` (`error-classify.ts:88-91`): `classifyAnswerBody` (`:93-105`) can never return `truncated`, so the answers match.
   - `turn-stream.ts` futile retry: it fires only when `runtimeRetryIsFutile` (`agent-sdk/verify.ts:72-73`) holds, which requires `classifyAssistantError(code).retryable === false`, and that classifier never returns `truncated` (`verify.ts:34-64`). So `retryRefused` is a no-op there, as main's hard `false` was.

### Removing the runtime override

Main's constructor already stored `init.retryable` as given, so the "override" the lane built and removed never shipped. The question is whether any untyped value can now reach `ProviderError` with a pair the type forbids:

- No `new ProviderError(` exists in `packages/server`, `packages/client` or `packages/contracts` (rg, 0 hits). The server and the plugin host read `.retryable` but never build a class (`process-runtime.ts:1269` builds `PluginLlmFailureError`).
- The one cross-boundary rebuild is local-light's `fromWorkerFailure` (`worker-cache.ts:45`). It reads an `init` that our own `toWorkerFailure` (`worker-cache.ts:37`) built from a typed error, never vendor data.
- Vendor-derived classes come only from typed tables: the status table, `UNREACHABLE_CODES` (typed `boolean` on the per-case `server` kind), `SPELLED_REFUSALS` (`invalid`/`max_output` with literal `false`), and the agent-sdk switches.
- No `as ProviderErrorKind` or `as ProviderErrorClass` cast exists in packages (rg, 0 hits).

**Verdict: nothing reachable is lost.**

## A3: the codemod and the moves change no runtime value

- **Aliases.** Script `cr-hard-wire-check.py` substitutes each alias with its `WIRE` member on every removed use line in the full train diff and looks for the result among the same file's added lines: 33 use sites, 32 exact matches. The one miss (`catalog/readers/google.ts`) is a Biome re-wrap with a trailing comma; read by hand, it is `WIRE.googleGenerativeAi`. All 7 alias definitions on main held exactly the member they were replaced with. The two catalog-reader aliases were typed `: Wire`, so the replacement narrows a type only.
- **Delta keys.** `CHAT_DELTA_KEYS` moved to `contracts/src/inference/features.ts` with the same 11 members in the same order. `CHAT_DELTA_KEY` maps each name to the identical string. `CHAT_WIRE_KEY.reasoningContent` = `CHAT_DELTA_KEY.reasoningContent` = `"reasoning_content"`. The three raw-tap tables changed spelling only.
- **Other moves.** `VLLM_REASONING_KEYS` keeps `["reasoning", "reasoning_content"]` in order. `EFFORT_SPELLING` and `THINKING_OFF_SPELLING` give the same strings as the literals they replace. `CHAT_BODY_KEY.reasoningEffort/addGenerationPrompt/messages` are `"reasoning_effort"`, `"add_generation_prompt"`, `"messages"` (`wire-vocabulary.ts:38-42`).
- **Runtime proof.** `cr-hard-rows-equal.mts` imports `BUILTIN_PROVIDER_ROWS` and `PROTOCOL_DEFAULT_FEATURES` from main and from the train: deep-equal on both (16 rows each).
- **One shape change.** `toAgentSdkChatRequest` now always sets the optional keys (`posture`, `responseCache`, ...), as explicit `undefined` where main omitted them. No reader tests key presence or spreads the request over defaults: every spread in inference puts `req` first and overrides named keys after it (rg over `...req`/`in`/`Object.keys`). So no value changes.

## A4: `@orb/kit/bounded-read` against the two old readers

Probe `cr-hard-bounded-probe.mts` ran main's `readCappedStream` loop and `readHeadFileBody` loop (copied from main) next to the train's adopters over `readBounded`, on 8 scripted streams with limit 4: empty, under, exact, over, one oversized chunk, a UTF-8 code point split across chunks, an error mid-stream, and over-limit where `cancel()` throws. Every case was identical: text, `whole`, tear-down error, cancel called, and refusal or size.

| Aspect | capped-body (main → train) | local-light head file (main → train) |
| - | - | - |
| Limit | `out.length >= limit` → `take` returns `out.length`, `>= limit`: same | `size > LIMIT` → `readBounded(…, LIMIT + 1)` with `>=`: same |
| Refusal kind | none at this layer (callers decide); unchanged | `server`/false, same message; unchanged |
| Cancel | on reaching the limit; same | on passing the limit; same |
| Stream error | carried in `tearDown`; same | thrown raw on main; the train throws `read.tearDown.error`, the same raw value |
| `cancel()` rejects | carried in `tearDown` on both | thrown raw on both |
| Difference | none observable | the train buffers the over-limit chunk into `chunks` before refusing; main dropped it. Not observable, since the read throws. |

## A5: plants

Probe worktree only. Every plant was reverted with `git show HEAD:<path>`, and the plant files were deleted.

### ESLint plants (`pnpm lint:eslint packages/inference/src/catalog/cr-probe-plants.ts`, catalog scope)

| Plant | Rule / hole | Expected | Result |
| - | - | - | - |
| P01 if/else-if over a 3-member union with a plain else | closed-union | red | red |
| P02 the same chain with no final else | closed-union | red | red |
| P03 sink fed `m as never` | closed-union | escape probe | not caught by this rule; refused by `@typescript-eslint/no-unsafe-type-assertion` and the D1/D40 `never` assertion rule, so closed |
| P04 two-member union | closed-union | admitted | admitted |
| P05 `Set.has("reasoning_content")` | vocabulary | red | red |
| P06 `.includes(...)` | vocabulary | red | red |
| P07 `.indexOf(...)` | vocabulary | red | red |
| P08 `table["reasoning_content"]` | vocabulary | red | red |
| P09 `"reasoning_content" in table` | vocabulary | escape probe | **escapes** (F5) |
| P10 sender `(url: string, init) => Promise<Response>` | raw fetch | red | red |
| P11 `f.call(undefined, url)` | raw fetch | red | red |
| P12 `Reflect.apply(f, …)` | raw fetch | red | red |
| P13 sender `(url: URL) => Promise<Response>` | raw fetch | escape probe | **escapes** (F3) |
| P14 `f.bind(undefined)(url)` | raw fetch | escape probe | red |
| P15 template around `scrubbedText` | scrub | red | red |
| P16 concatenation around `scrubbedText` | scrub | red | red |
| P17 `const safe = scrubbedText(…)`, then a template | scrub | escape probe | **escapes** (F4) |
| P18 cause `new Error("fixed")` | scrub | admitted | admitted |
| P19 cause `` new Error(`fixed`) `` | scrub | admitted | admitted (Biome's `noUnusedTemplateLiteral` refuses the form anyway) |
| P20 cause `new Error(err.message)` (control) | scrub | red | red |
| P21 `res.body?.getReader()` | body drain | red | red |
| P22 `for await (… of res.body)` | body drain | red | red |
| P23 `Array.fromAsync(res.body)` | body drain | red | red |
| P24 `pipeThrough` held in a constant, then `getReader` | body drain | red | red |
| P25 `const [left] = res.body.tee(); left.getReader()` | body drain | escape probe | **escapes** (F2) |
| P26 `const { body } = res; body.getReader()` | body drain | escape probe | **escapes** (F2) |
| P27 `res.body.pipeTo(accumulating sink)` | body drain | escape probe | **escapes** (F2) |
| P28 `new Response(res.body).text()` | body drain | red | red |

Also run: `pnpm lint:eslint packages/inference/src packages/contracts/src/inference` on the clean tree, exit 0.

### Step table (`pnpm test:tools tests/tooling/inference-turn-steps.test.ts`, temporary cases plus a real-file plant)

| Plant | Expected | Result |
| - | - | - |
| `rerank.ts` catch: `if (err instanceof TypeError) { throw err; }` before the wrapped throw | red | red: "openai-compat/rerank answers providerErrorWrap" fails |
| `const sent = send(); return await sent;` | red | red |
| `return Promise.all([send()])` | red | red |
| `return flag ? send() : sendOther();` | red | **escapes** (F6) |
| `let sent; sent = send(); return sent;` | red | **escapes** (F6) |
| `return (send());` | red | escapes (Biome's formatter removes the parentheses, so moot in tree code) |
| `return send() as Promise<number>;` | red | escapes (an unnecessary assertion that `no-unnecessary-type-assertion` refuses) |

### `tsc` plants (`pnpm typecheck packages/inference/tsconfig.json packages/contracts/tsconfig.json`, exit 2 with all applied)

| Plant | Result |
| - | - |
| T1 fifth `REASONING_MODES` member | TS2345 `reasoning.ts:922` |
| T2 agent-sdk copy drops `signal` | TS2741 `turn-input.ts:398` |
| T3 forced round drops `tools` | TS2741 `chat-rounds.ts:90` |
| T4 `invalid` with `retryable: true` | TS2345 `sse.ts:42` |
| T5 raw-tap key misspelled | TS2353 `raw-tap.ts:113` |
| T6 image-embed body key misspelled | TS2561 `image-embed.ts:118` |
| T7 vLLM reasoning key misspelled | TS2820 `builtin-providers.ts:41` |
| T8 re-mint from `held.kind`/`held.retryable` | TS2345 |
| T9 re-mint by spreading the held instance | TS2345 |
| T10 control: re-mint from `carried()` | compiles |

### 5256 test reality

On the probe tree, putting back a `SyntaxError` cause in `fetch-json` and a 200-character payload quote in `sse` fails 3 cases in `fetch-json-failure.test.ts` and `sse.test.ts`. Restored afterwards.

## A6: findings

### F1 (P2, blocking per house rule): the not-JSON retry change departs from a law row it does not amend

`docs/law/ai-sdk-surface.md:81` still states that `wrapFetch`/`fetch-json.ts` treat "non-JSON 2xx as a retryable server error". The train makes that reply `unknown`/final (`fetch-json.ts:100`, `response-map.ts:195`, `images.ts:146`) and turns `reply-bad-json-retry.int.test.ts` into `reply-bad-json-final.int.test.ts`. AGENTS.md requires a change that departs from law to amend it in the same change.

- Item 5256 asked only for a non-quoting cause; it did not ask to change retry. The lane cites "main's ruling", but no ADR, law line or report records one: rg over `docs/adr`, `docs/law`, `reports/code-reviewer` and `reports/security` found nothing beyond the stale row.
- The ruling's only home is the `classifyHttpStatus` TSDoc (`error-classify.ts:45-48`).
- Fix: amend the row to say a 2xx not-JSON reply is final (`unknown`) because the request may have been billed, and record the ruling (owner or orchestrator).
- Effect probed: the train's `fetch-json-failure.test.ts` asserts `unknown`/false and passes.
- The UX consequence (no Retry button) goes to ux-reviewer.

### F2 (P3): `orb/no-unbounded-reply-read` misses three drains of a reply body

`const [a] = res.body.tee()` (a destructured tee; the rule follows only a computed `pair[0]`), `const { body } = res`, and `res.body.pipeTo(sink)` all pass (plants P25-P27).

- The lane's own survey listed `pipeTo` as a drain.
- The destructured tee is the live shape at `packages/inference/src/backends/language-model/fetch.ts:207`. It is bounded today by `readCappedStream`, but the rule would not refuse an unbounded drain of `ours` there.
- Fix: follow array and object destructuring in `handedOnFrom`, and count `pipeTo` as a drain.

### F3 (P3): `orb/no-raw-injected-fetch` misses a sender whose first parameter is `URL`

`isSender` requires `string` to be assignable to the first parameter (`tooling/src/eslint/inference-http.ts`, `isSender`), so `(url: URL) => Promise<Response>` passes (P13), even though `fetch` is assignable to it and it sends. Fix: accept a first parameter that takes `string` or `URL` (or the `RequestInfo | URL` union `fetch` takes).

### F4 (P3): `orb/no-hand-built-scrub` misses scrubbed text held in a constant

`const safe = scrubbedText(…); new Error(\`…${safe}\`)` passes (P17). The template/concatenation selectors match only a direct `scrubbedText` call. This is the variable-hop variant of the 5257 template hole. Fix: resolve identifier arguments through their `const` initializer, as `inference-http.ts` already does with `constantInitializer`.

### F5 (P3): `orb/vocabulary-literal` does not judge the `in` operator

`"reasoning_content" in table` over a `Record<ChatDeltaKey, …>` passes (P09). The item did not list `in`, so this is a new gap, not a missed clause. No live site has the shape (rg over inference and contracts/inference: 0 hits).

### F6 (P3): the step table's whole-path check misses a returned ternary and a `let` promise

`returnedCall` (`tests/tooling/inference-turn-steps.test.ts:172-194`) judges only a returned call, or an identifier whose `VariableDeclaration` initializer is a call. So `return flag ? send() : sendOther()` and `let sent; sent = send(); return sent;` are never judged (both temporary cases failed to refuse). The second is the same "promise returned from a variable" hole 5257 names, closed only for `const`. Fix: descend through conditional, parenthesized and `as` expressions, and follow assignments.

### Not findings (checked)

- **Escape hatches.** The only added suppressions are `biome-ignore lint/suspicious/noBitwiseOperators` on TypeScript `TypeFlags`, each with its reason. There is no added `any`, `@ts-`, `as unknown`, `TODO` or `.skip`.
- **Removed tests.** The 6 removed `test(` cases each have a replacement that asserts the new behavior: the not-JSON cases are now final; the sse case now checks for no quote; capped-body is now held instead of exempt; the fetch rule's scope widened.
- **Stale references.** No reference to a removed name (`reply-bad-json-retry`, `notJsonError`, `parseDeclaredJson`, `ErrorClassification`, the 7 aliases, `truncateSsePayload`) is left outside `reports/`; the law row in F1 is the only stale prose.
- **Suite timeout.** `eslint-vocabulary-literal.test.ts` "refuses a warning code in a warning" timed out (7.3 s) while running beside a whole-inference ESLint run. The suite re-run alone passed 40/40, so it was contention.
- **Slow type test.** `eslint-closed-union-dispatch.test.ts:122` builds a full TS program in-process: 14.2 s, under its 120 s timeout.

## Suspicions (unproven)

- **sse retry under transient-sounding payloads.** On main, a non-JSON SSE data line whose text held "timeout", "connection", "network" or "overload" may have been classed `server`/retryable through `classifyTransportName`. The train makes it `invalid`/final. That direction is right inside an accepted stream, and the train's answer is deterministic. Not probed.
- **Slow type test.** The in-process program build at `eslint-closed-union-dispatch.test.ts:122` (14.2 s) may draw the house's "slow tooling self-test" ruling. Untagged; owner call.

## Commands

| Command | Result |
| - | - |
| `git worktree add --detach .claude/worktrees/cr-hard-probe wt/train-hard`; `pnpm worktree:bootstrap` | exit 0 |
| `pnpm typecheck tooling/tsconfig.json packages/inference/tsconfig.json packages/kit/tsconfig.json packages/contracts/tsconfig.json tsconfig.node.json` | exit 0 |
| `pnpm test tests/inference tests/kit/bounded-read tests/contracts/inference tests/server/domain/connection/verbs/ollama-wire.int.test.ts` | 328 files passed / 12 skipped; 3389 tests passed; exit 1 from the working-tree guard (my probe files) |
| `pnpm lint:eslint packages/inference/src packages/contracts/src/inference` | exit 0 |
| `pnpm test:tools` closed-union, inference-http, vocabulary-literal, turn-steps | 216/217; the one timeout was under contention; vocabulary-literal alone 40/40 |
| ESLint plants (28) | see A5 |
| step-table plants (1 real-file + 6 cases) | see A5 |
| `tsc` plants (10) | see A5 |
| 5256 mutation (2 plants) | 3 cases red, then restored |
| `node cr-hard-bounded-probe.mts` | 8/8 SAME for both readers |
| `node cr-hard-rows-equal.mts` | rows and protocol defaults deep-equal |
| `python3 cr-hard-wire-check.py` | 33 use sites, all mapped |
| `python3 cr-hard-census.py` | per-kind table above |
| `git worktree remove .claude/worktrees/cr-hard-probe` | removed; status clean before removal |

Not run (orchestrator's): whole-tree depcruise (the train adds `inference → @orb/kit/bounded-read` and a new testkit export, `errorChainMessages`), knip, all-world typecheck, `lint:eslint:parts`.

## Board items to file

1. **The not-JSON reply is final in law** (the F1 fix, if not taken in the train): amend `docs/law/ai-sdk-surface.md:81` and record the ruling.
2. **The reply-body drain rule follows destructuring and pipeTo** (F2): done when P25-P27 shapes are refused by a rule test that is red first.
3. **The fetch rule judges URL-typed senders** (F3).
4. **The scrub rule follows a constant hop** (F4).
5. **The vocabulary rule judges `in`** (F5).
6. **The whole-path check descends through conditional, parenthesized and cast returns, and follows assignments** (F6).

F2-F6 can be one tooling item, with one case per shape.
