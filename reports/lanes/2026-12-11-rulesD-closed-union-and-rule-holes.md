# rulesD lane: 5249 (closed-union dispatch) and 5257 (inference rule holes)

Branch `wt/agent-a1de09ca89790669f`, base `41daf320d2`.

## Survey

| Item | codegraph | ast-grep / scans |
| - | - | - |
| 5249 | explore `agentSdkSpelling ResolvedReasoning mode union REASONING_MODES traitOf`; callers `agentSdkSpelling` (1: REASONING_SPELLERS), impact `agentSdkSpelling` (3 symbols, reasoning.ts only); impact `createOrbPlugin` (eslint.config.ts + 4 tooling tests); callers `trackChannel` (1: applyUnclaimedContent) | `if ($A === $B) {} else if ($C === $D) {} else {}` over inference + contracts/inference: ts 1 hit (rate-limit-headers.ts:86, `field: string`, open, correctly not judged), tsx 0; `git ls-files` = 340 .ts, 0 .tsx in scope. The typed rule itself is the census: 2 live hits (reasoning.ts:910, stream.ts:387). |
| 5257 F4 | impact `vocabularyLiteralRule` (index.ts, eslint.config.ts, tooling tests) | widened rule run = 18 hits (features.ts 12, runner.ts, chat.ts, responses.ts, diagnostics.ts, backends.ts x2), matching the review's 18 code lines |
| 5257 F5 | rule forced over all inference src | 1 hit, catalog/detect.ts:85; `Reflect.apply` ts scan: 1 site (model-worker.ts:48, not a fetch) |
| 5257 F8 | `$X.getReader()` ts scan in inference: sse.ts:75, ollama-native.ts:411, stream.ts:745 (all stream parameters, not reply bodies); rg for `.body.(getReader|pipeTo|pipeThrough|tee|values|cancel)`: model-cache.ts:412, responses-dialect.ts:270, events.ts:148, fetch.ts:207 | rule run: 1 hit, model-cache.ts:412 |
| 5257 F7 | callers of detect fns (listing.ts, catalog-warms.ts) read for the ProxyModelNotLoaded instanceof | catch shapes in every task-path file: all `throw providerErrorOf(...)` |

## What changed

- `tooling/src/eslint/closed-union-dispatch.ts` (new), registered in `tooling/src/eslint/index.ts`, on in `eslint.config.ts` for `packages/inference/src/**` and `packages/contracts/src/inference/**`.
  - Judges an if/else-if chain of 2+ tests where every test is `subject === unit` or an `||` of them, the unit read by declared type (so `WIRE.x` counts and a narrowed later subject is not mistaken for a unit), over a closed literal union of 3+ members at the chain head. Refused unless the final else holds a statement whose expression is a call to a never-parameter function or a `satisfies never`.
  - Trap recorded in the header: an if-chain that names every member before its sink has an always-true last test, which `no-unnecessary-condition` refuses, so the practical fix is a switch with an assertNever default. The message says so.
- Site fixes: `plan/reasoning.ts` agentSdkSpelling (switch, `"effort" | "none"` keep their old enabled spelling, `assertNever(resolved, ...)` default; `resolved.mode` in the default is an error type, so the narrowed object is the sink argument). `backends/language-model/stream.ts` trackChannel takes `PartOfRole<"content">` (its only caller passes that) and is an exhaustive switch with an assertNever default. No behavior change at either.
- vocabulary-literal: collection probes `has/get/delete/includes/indexOf/lastIndexOf` judge the receiver's member type (array element, Set/Map key). Cause of F4: `reset.d.ts` (ts-reset) widens those parameters to `string`, so the contextual type named no slot. Element-access keys judge the keys the indexed table's type names (no string index). 18 sites rewritten to members (same values, no runtime change).
- no-raw-injected-fetch: a sender is a fetch or a narrower fetch (fetch assignable to it, first parameter takes a string, answers a Response); `.call`, `.apply` and `Reflect.apply` are judged by the function they run; decorator exemption still needs the full fetch type. Scope widened to all `packages/inference/src/**` minus `backends/http/**`.
- detect.ts:85 sends through a new door verb `pinnedGet` (`backends/http/fetch-json.ts`, exported from the http index): GET with `redirect: "manual"`, rejection propagates unchanged (approved by orchestrator).
- no-hand-built-scrub: an error rebuilt from a template or concatenation around scrubbed text is refused (descendant selector beside the direct one); a cause of fixed text (literal or substitution-free template) passes.
- no-unbounded-reply-read: refuses `getReader()`, `for await` and `Array.fromAsync` on a Response body, through `pipeThrough`, `tee` and const hops. The one bounded drain moved to kit (orchestrator ruling: one home): `packages/kit/src/bounded-read/index.ts` `readBounded(source, limit, take)`, structural stream shape (kit has no DOM types). `capped-body.ts` readCappedStream and local-light `readHeadFileBody` both drain through it. The rule now has no home ignore at all (kit is outside its scope); the test that capped-body was a home now asserts it is held.
- Step table (F7): `TaskPath` is derived by type from `WIRE_DEFS` serves x `TASK_DEFS[t].chatApi === false` plus the tokenize send; keys renamed `wire/task`; `TASK_PATHS` and `TASK_STEP_TABLE` satisfy `Record<TaskPath, ...>`, and `TASK_WIRING_FILES` (keyed by every sending wire) feeds a test that every entry is called or exported by its wire's backend wiring. The whole-path check now requires a catch to exit only through `throw helper(...)` (ends in a throw, no return, every throw a helper call), and follows `return x` to a constant's call.

## Inference and contracts files edited (sibling-lane collision list)

packages/contracts/src/inference/features.ts; packages/inference/src/backends/agent-sdk/runner.ts; backends/http/capped-body.ts; backends/http/fetch-json.ts; backends/http/index.ts; backends/language-model/stream.ts; backends/local-light/model-cache.ts; backends/openai-compat/chat.ts; backends/openai-compat/diagnostics.ts; backends/openai-compat/responses.ts; catalog/detect.ts; plan/reasoning.ts; roles/backends.ts. Plus packages/kit/package.json and packages/kit/src/bounded-read/index.ts (new). Not touched: phrase-ban.ts, plan/words.ts.

## Red-first proofs

- closed-union rule cases: rule absent = 0 findings for every refused case. tsc sink test against HEAD reasoning.ts: `expected [] to include 'assertNever(...)'` (zero errors in reasoning.ts with a 5th mode: the silent default).
- HEAD inference-http.ts + HEAD eslint.config.ts + HEAD vocabulary-literal.ts against the new cases: 22 failed (5 body drains, 7 send cases incl. the catalog scope assertion, 2 templated scrubs, 2 fixed-text causes, 6 vocabulary probes).
- Step-table probes under the old catchesWith / return logic: all 4 refusal cases red, both admit controls green.
- Live-site fixes are behavior-preserving (same member values; same branch results; same read bounds and messages), so they carry no new behavioral red; existing suites cover them (head-download-cap.int.test.ts, reply-body-guard, detect tests).
- detect rejection pin: `draft-detected-server.int.test.ts` not-loaded case now asserts `{ proxy: true, modelNotLoaded: true }`.

## Commands

Commit `96b1d163d6` (27 files, +975 -147); branch is 1 ahead, 4 behind main at report time.

| Command | Result |
| - | - |
| `pnpm lint:eslint packages/inference/src packages/contracts/src/inference` plus every touched tooling/test file | exit 0 |
| `pnpm lint:eslint:changed` | 27 files, exit 0 |
| `pnpm typecheck tooling/tsconfig.json packages/inference/tsconfig.json packages/kit/tsconfig.json packages/contracts/tsconfig.json tsconfig.node.json` | exit 0 (after fixing an internal `ts.getObjectFlags` use) |
| `pnpm test:tools` on the closed-union, inference-http, vocabulary-literal and turn-steps tests | 4 files, 217 passed |
| `pnpm test tests/inference tests/kit/bounded-read tests/contracts/inference` | 327 files, 3380 passed, 12 skipped; exit 1 only from the working-tree guard (I edited a comment in inference-http.ts mid-run) |
| `pnpm test tests/inference/catalog/draft-detected-server.int.test.ts` | 4 passed; red (1 failed) with pinnedGet wrapping the rejection |
| Plant: delete the `local-light/rerank` TASK_PATHS row, `pnpm typecheck tooling/tsconfig.json` | exit 2, TS2741 at inference-turn-steps.ts:135 |

Not run (brief hazards / orchestrator's): whole-tree depcruise, knip, all-world typecheck.

## Deferred / flags

- Ternary chains and early-return `if` sequences over closed unions are not judged (the item named if/else-if chains). Candidate follow-up item.
- A reply body handed to a function as a plain stream (SSE/NDJSON line readers) is bounded by that reader, not this rule (documented in the rule header).
- Whole-tree depcruise not run (brief hazard); new imports: inference -> @orb/kit/bounded-read (declared dep), tooling eslint table -> type-only @orb/contracts/inference.
