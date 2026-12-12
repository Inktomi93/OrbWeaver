# sl25: every inference log field value takes the scrubbed brand or an own value (item 5347)

Outcome: the inference log port now types every field VALUE, under any field name and at any depth. A widened `string`, `any` or `unknown` in a log field fails `tsc`; literals, closed unions, parsed brands, numbers, flags, minted text, typed failures and scrubbed warnings pass. The brief's premise ("9 plain-string fields, all app values") was wrong: making the rule total surfaced 33 compile errors in 13 files, and 8 of the sites carried provider or runtime text into the log unscrubbed. Those are fixed.

## Survey

| Item | codegraph | ast-grep / rg |
| - | - | - |
| 5347 | `codegraph_explore` on "inference log port LogFields InferenceLog logger sink ScrubbedError OwnWords"; impact listed `LogFields` callers in model-worker, worker-contract, http.ts, runtime.ts; `OwnWords` 2 callers in runtime.ts | `ast-grep -l ts` over packages/tests/tooling: 8983 ts files scanned, `-l tsx`: 2492 tsx files scanned. `OwnWords` 1 hit (runtime.ts import), `LOG_TEXT_FIELDS` 2 (runtime.ts), `LogFields` 3 imports; tsx 0. Identifier patterns miss type references, so `rg -n "LogFields\|InferenceLog\|ProviderLogger"` over packages/tests/tooling was the second method (server passes pino; one test fake `SILENT_LOG`; tooling fixture strings only). The real consumer inventory is the compiler: the first typecheck after the type change listed every failing site. |

## The type design and its reasons

- `LogLine` is now `<const Fields extends LogFields, const Message extends string>(fields: Fields & OwnLogFields<Fields>, message: Message & OwnPart<Message>)`, the same inference shape `ownText` uses for its parts. `const` keeps literals literal at the call.
- `OwnLogFields<Fields>` maps every key (names are never read) through `OwnLogValue`. `unknown extends Fields ? never` refuses an `any` or `unknown` fields object, as `OwnPart` refuses top types.
- `OwnLogValue<Value>`: top types are `never`; a scrubber-built value (a `QuotedFields` record, a `FailureCause`, a `ScrubbedWarning`) or `null`/`undefined` is taken whole; a primitive goes through `OwnPart` (minted text, number, bigint, boolean, parsed brand, literal or closed union); any other object or array is walked key by key. An unrebuilt `Error` is walked as a record and its `message: string` refuses it.
- `OwnPart` is now exported from `scrubbed.ts` and `OwnWords` (an alias of it with a `string` bound) is deleted: one rule for a sentence's part, a message and a field.
- `LOG_TEXT_FIELDS` and its named-field intersection are deleted. The named fields now take the same rule as every other name, which is wider for them only in admitting an own literal or brand (never provider text).
- `ProviderLogger.emit` is generic in the same way. Its forwarder (`providerLogger`) and the agent-sdk `info/warn/debug` forwarders compile without a cast once their own fixed fields are own values (`wire` is now `Wire`, not `string`).
- `QuotedFields` (sanitize.ts) is a branded record of minted leaves, minted only by `quotedFields`, the scrubber's walk over a bag whose values no type names. Two sites need it: the request's sent knobs on the `provider.sampling` line (`SentIntent` holds user strings and JSON), and the local-light worker relay, where a structured clone strips every brand, so the host re-mints the fields as it already re-minted the message. It is admitted by its brand, never by its shape: `any` is assignable to every shape, so a shape test would pass a record holding `any` at depth whole.
- Why no cast-based forwarder door: a generic forwarder that spreads checked fields cannot be proved by `tsc`; I measured that the spreads here prove once the forwarder's own fields are own values, so no unchecked sink exists.

## Security assumptions (for review)

- A literal, closed union, parsed brand, number or flag cannot carry provider text or a credential. A brand parsed at its own seam (`ModelId`, `ProviderId`, ids) is the app's own value, as `ownText` already assumes.
- `NO_PROVIDER_SECRETS` is used only where no credential stands behind the text: the caller's tool names and the lifter's words (terminal-tools), a local cache path and a local task name (local-light), the worker relay (local-light has no key), and a rate-limit header NAME's axis part.
- `quotedText` keeps bytes except controls (tab, newline, CR kept) and credentials by value and by shape; `scrubbedText` also strips markup, collapses whitespace and caps at 500. Server words use `scrubbedText`; the caller's own words, multi-line stderr and paths use `quotedText`.

## Live leaks the total rule found (all fixed in this commit)

| Site | Field | What reached the log before |
| - | - | - |
| `agent-sdk/turn-stream.ts` `logAndBuildError` | `stderrTail` on `provider.error` | the child's raw stderr tail, unscrubbed (now `quotedText` with the spawn's secrets) |
| `agent-sdk/turn-stream.ts` `logTurn` | `servedModel` on `provider.turn` | the runtime's init-frame model word, raw |
| `agent-sdk/turn-stream.ts` `handleRefusal` | `category` on `provider.refusal` | the API's refusal category, raw |
| `agent-sdk/turn-stream.ts` `detectModelDowngrade` | `billed` on `provider.drift` | `modelUsage` keys, raw |
| `agent-sdk/turn-stream.ts` `checkPermissionDenials` | `toolNames` on `provider.leak` | model-emitted denied tool names, raw |
| `agent-sdk/turn-stream.ts` `handleStatus` | `compactError` on `provider.compaction` | the runtime's compaction error text, raw |
| `agent-sdk/turn-stream.ts` `handleRateLimitEvent`, `http/rate-limit-headers.ts` | `rateLimitType`, `overageDisabledReason`, `errorCode` (snapshot, event, `provider.rate_limit`) | runtime/header words, raw; `RateLimitSnapshot` now types them `ScrubbedText` |
| `anthropic-messages/chat.ts` `raiseThinkingDrops` | `paths` on `provider.thinking_dropped` | vendor-reported transformation paths, raw |
| `agent-sdk/catalog.ts` `verifyAuth` | `apiKeySource`, `apiProvider` | runtime words, raw (now the same scrubbed values the verdict already returned) |
| `catalog/mirror.ts` warm failures | `cache` | the mirror key, which can hold an endpoint base URL, raw (now `quotedText` with the warm's secrets) |

The rest were own values re-typed at their source with no runtime change: `connection.model` params as `ModelId` (`logTaskWarnings`, `clampWarning`, `raiseThinkingDrops`, summarize-item `model`), the schema-rejection `rule` as the table's literal union (`as const satisfies`), `BackendDef.needs` as `ScrubbedText` via `ownText`, the capability `turns` as `GenerationCapability["turns"]`, the prefetch targets via `ownText`, the sampling drop `knob` as the warning's own types.

## Runtime behavior (A3)

Logged bytes are identical for every value that holds no credential, control character (other than tab/newline/CR) or, on the `scrubbedText` sites, markup or a run past 500 characters. Exceptions, all on hostile or pathological input: those values are now scrubbed. Two structural notes: `provider.sampling` and the worker relay now walk their bags (same JSON for own values; proven by the byte-identity case in `tests/inference/contract/sanitize.test.ts`); a thrown value crossing the worker relay is rebuilt by `scrubbedError`, so its `stack` names the host's rebuild site instead of the worker's rebuild site (its type, message and code are unchanged). `pnpm test tests/inference` is green.

## Red proofs

| Proof | Break | Result |
| - | - | - |
| A1 red on old source | none (main's `LogFields`) | `pnpm typecheck tsconfig.node.json`: 5 unused `@ts-expect-error` (the new-name, optional, list, nested and `emit` cases) and the `FieldsHole` cases unusable; the 9 named-field cases already refused, as expected |
| Value rule | `packages/inference/src/contract/runtime.ts` `OwnLogValue`: `OwnPart<Value>` replaced by `Value` | every widened-string case red (lines for the old `error`/`reason` cases, the 5 new-name cases and the 7 added named-field cases) |
| Top-type guard | `OwnLogFields`: `unknown extends Fields ? never` removed (same run) | `FieldsHole<AbortSignal["reason"]>` `toBeNever` red |
| Brand, not shape | `packages/inference/src/contract/sanitize.ts` `QuotedFields`: brand made optional (shape admission) | the three `any`-at-depth cases (`data`, `Nested`, `Listed`) red |
| Walk scrubs by value | `quotedValue`: `secrets` replaced by `NO_PROVIDER_SECRETS` in the string and error arms | both new sanitize cases red on the planted literal; restored, green |
| `pnpm test:mutation packages/inference/src/contract/sanitize.ts:113-135` | Stryker | no verdict: all 35 mutants were compile errors (the brand types refuse them), so the hand plant above is the runtime proof |

Each plant was restored from a scratch copy and confirmed with `cmp`.

## Checks

Commit `f4ae59e5d9` (26 files). Final run on the committed tree:

| Command | Result |
| - | - |
| `pnpm exec biome check packages/inference/src tests/inference/contract tooling/src/eslint/unsafe-cast.ts --diagnostic-level=error` | 0 |
| `pnpm typecheck packages/inference/tsconfig.json packages/server/tsconfig.json tsconfig.node.json` | 0 errors |
| `pnpm test tests/inference --maxWorkers=4` | 317 files passed, 14 skipped; 3337 tests passed, 1786 skipped |
| `pnpm lint:eslint:changed` | 26 files, exit 0 (orb/no-unsafe-cast accepts the registered `walked` mint) |
| `pnpm depcruise` | no violations (first run refused the test-d's import of `contract/http.ts`; it now reads the emit type through `providerLogger`, a listed reach) |
| `pnpm knip`, `pnpm knip:prod` | 0 |

## Deferred and refused

- No runtime log-reader test pins the newly scrubbed agent-sdk fields (stderr tail, served model, refusal category, billed models, leak names, compaction error, rate-limit words). The type rule makes an unscrubbed value fail `tsc`, but a reader test on the `provider.*` lines would pin the values. Proposed item below.
- The `model_downgrade` and `permission_leak` chat events still carry the raw `billed` and `toolNames` (event records, not log fields); out of this item's scope, named for the security reviewer.
- Whole-tree typecheck, unscoped unwired and e2e are the orchestrator's.

## Proposed board item

- Title: The agent-sdk provider log lines show scrubbed runtime words
- What: a reader test over the composed agent-sdk turn's `provider.error`, `provider.turn`, `provider.refusal`, `provider.drift`, `provider.leak`, `provider.compaction` and `provider.rate_limit` lines, with a runtime stub that echoes the connection key in each word.
- Why: 5347 made these fields scrubbed by type; no runtime test reads the lines, and the chat events beside them still carry the raw words.
- Done: each line's field is read and lacks the key; a positive control asserts the runtime's own words arrive.
