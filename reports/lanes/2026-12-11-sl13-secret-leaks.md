# sl13: two secret-leak P2s from the inference read (F1, F2)

Commits: leg 1 `7c867ba8ad`, leg 2 `adedbdbe2e` (the security review's F1 and F2), on `wt/agent-a6164f7b4aaab9418`; see "Leg 2" below.

Source findings: `reports/code-reviewer/2026-12-11-inference-read-2-openai-compat.md` F1 and F2, both reproduced red on this branch before any fix. Security review of leg 1: `reports/security/2026-12-11-sl13-review.md` (S1 refuted for a non-Error cause, F2 on short name-matched values).

## Outcome

- S1 (F1): no typed failure leaves a task with a connection secret in its message or anywhere in its cause chain. `runTask` (`packages/inference/src/backends/dispatch.ts`), the one seam every task crosses, scrubs every `ProviderError` with the connection's scrub set inside the provider span, so the span, the executor's strike audit row, the caller and the log serializer all read the scrubbed failure. Leg 2: the seam rebuilds every cause link that is not an `Error`, and `frameFailure` no longer keeps the raw error-frame payload as its cause. The `/responses` frame refusal (`refuseFrame`) scrubs its preview before it bounds it, because a key the bound cuts in half has no spelling left for any later scrub to find.
- S2 (F2): a declared header's value is credential material when its name hints at a credential and the value is at least `PASSWORD_VALUE_MIN` (4), or when the value is at least `KEY_VALUE_MIN` (8), under any name. A hinted name is still masked whole in the shown header map at any length. The connection's own secret was already scrubbed by value under every header name; a test pins that as a control.

## Leg 4: the review's four holes (5312, 5329)

Base: `git merge main` into the branch as `1ff6a00636`. The only conflicts were in two import blocks, `plan/structured.ts` and `tests/inference/plan/plan.fixtures.ts`; I kept main's new imports alongside the brand imports. The review is `reports/security/2026-12-11-sl13-5312-review.md`. Its four draft items are F1 to F4, and all of them are inside this change.

### Survey

- codegraph: `callers` on `warmedOrCached` (`discoveredKind`, `modelTasks`), `modelTasks` (`capabilityReads`, `createInferenceRuntime`) and `discoveredKind`, to find a door whose failure is logged.
- I read whole: `unsafe-cast.ts`, `library-source.ts`, `scrubbed.ts`, the echo suite, the review.
- Log inventory, by regex over `packages/inference/src` (289 files): 51 direct log calls, with the field keys that carry text listed below. `tsc` then enumerated every typed log site: 37, then 41, then 8, then 6, then 0 errors over the rounds.
- Brand sweep for F2's widening, by regex over 11466 tracked files: 36 phantom brands, and 10 casts or predicates to one outside its declaring package. Linting those 7 files under the new rule gives exit 0. Generic or aliased casts fall outside a name sweep, so the whole-tree lint is owed at the barrier.

### F1: `ownText` refuses `any` and `unknown`

- `OwnPart` now opens with `unknown extends Part ? never`, which is true only for the two top types. `joinedText`'s separator takes `Separator & OwnPart<Separator>`, because an `any` separator inferred through the conditional alone. Numbers in the type would trip Biome's `noMagicNumbers` (the `0 extends 1 & T` idiom), so it is spelled this way.
- Cases in `tests/inference/contract/scrubbed.test-d.ts`: the hole a mint offers an abort reason, `MessageEvent.data` and an `unknown` part is `never`, and so is the `any` separator's. Literal parts and separators are the positive control. The `any` cases read the instantiated signature, because passing an `any` value trips `no-unsafe-argument`.
- Red: against the old `OwnPart` and separator type, the abort reason, the worker data and the `any` separator fail (`scrubbed.test-d.ts:124`, `:125`, `:127`). The `unknown` part was already refused. Green after the fix.

### F2: `orb/no-unsafe-cast` sees a workspace package's brand

- Cause, confirmed: `isBrandMarkKeyed` treated a mark as foreign whenever `program.isSourceFileFromExternalLibrary`. The compiler sets that for a sibling package reached through its `node_modules` link.
- Fix: the rule now asks `librarySources(program, context.cwd)`, the house answer under `isLibrarySource`, which `orb/no-raw-id` and brand-flow already share.
- Tooling case: a workspace package linked through `node_modules`, with its manifest listed in a planted `pnpm-workspace.yaml`. It refuses the `as` cast and the predicate to its brand; a `ModelId` cast is the control. It was red before the fix and is green after; all 119 cases pass.
- Real-tree plants: `packages/server/src/domain/search/verbs/sl13-cast-plant.ts` and `packages/inference/src/backends/http/sl13-cast-plant.ts`, deleted after.
  - Fixed rule: all four brand mints are refused in both packages, plus the `ModelId` control. Those are `as ScrubbedText`, `is ScrubbedText`, `as` the rebuilt error and `is` the rebuilt error; the server reaches the rebuilt error through `ProviderError`'s cause type.
  - HEAD's rule: only the `ModelId` line fires, which is the review's finding.

### F3: the echo suite's log reader can fail

- Probe: with the ring asserting the service's words softly, all 13 rows failed. None of these paths writes its failure into the log, so the old clause was decoration.
- Fix: each row names the readers its words reach (`READERS = ["answer", "log"]`). Each named reader must show `ECHO_WORDS`, which is the positive control, and never the key.
- New rows whose only reader is the log:
  - A kind read (`InferenceRuntime.modelTasks`, `reach: "list"`) whose facts warm is refused. It logs `inference: a facts warm failed`, and the catalog mirror logs the refusal as `err`.
  - A local server's native model info refused with the echoing body.
- Red: the plant that removes `redactKnownSecrets` (`contract/secret-scrub.ts:83`) turns 15 of 15 rows red. On the new rows the red is `log: ... not to contain 'synthetic-runtime-fixture-key'`. Restored, 15 of 15 pass.

### F4: the inference log port takes the brand

Typed fields (the list the coordinator asked for):

| Field | Type now |
| - | - |
| `InferenceLog.{debug,info,warn,error}` message | `Message & OwnWords<Message>`: a literal, a closed union, a parsed brand or minted text |
| `LogFields` keys `err`, `error`, `cause`, `detail`, `reason`, `body`, `message`, `reported`, `authError` | `ScrubbedText \| FailureCause \| null \| undefined` |
| `ProviderLogger.emit` event and fields | `ScrubbedText`, `LogFields` (the 24 `PROVIDER_*_EVENT` constants are minted once with `ownText`; the 3 zero-import `contract/provider-events.ts` constants are minted at their 5 emit sites) |
| `ProviderCapabilityLog.servedModel`, `.droppedWarnings[].message` | `ScrubbedText` (the served model is the server's word) |
| `ProviderSummarizeItemLog.finishReason`, `ProviderSamplingDrop.reason` | `ScrubbedText` |
| `HttpErrorDiagnostic.body`, `.cause` | `ScrubbedText` (already minted by `extractHttpErrorDiagnostic`) |
| `ModelsDial.warn`, `EndpointFetchArgs.warn`, the OpenRouter reader's `warn`, the Google and listing warn sinks, `UpstreamReadiness`'s warn | `(message: ScrubbedText) => void` |
| the seven list report helpers (`reportSkipped`, `reportUnlisted`, `reportRefusedLimits` and the rest) | take a `ListReportSink` (`contract/diagnostics.ts`: `warn` plus `secrets`; `ModelsDial` and `EndpointFetchArgs` extend it) and mint each line with `quotedText` under that set |

- Not branded, because they hold the app's own facts: ids, counts, literals, `cacheDir` (a local path), `slot`, `device`, `wire`, `op`, `requested` and `applied` (user knobs).
- The server's own pino logger is not branded. The server implements `InferenceLog` with its pino adapter unchanged, since the wider adapter satisfies the narrower port.
- Sites fixed (`tsc` enumerated them):
  - `nativeRead` (`catalog/endpoint-read.ts:130`)
  - fact-warm
  - mirror cold-warm `err`
  - executor strike-out `err`
  - agent-sdk session store `err`, query cleanup `error` and `reported`
  - `auth_status` (it was already scrubbed; the field now admits `undefined`)
  - every local-light `err`: `String(err)` became `scrubbedText(…, NO_PROVIDER_SECRETS)`, and a caught `unknown` became `scrubbedCause`
  - the worker's `detail`, and the worker's posted log line, which is re-minted at the host because a structured clone carries no brand
  - `cache-control`'s reason literal
  - the OpenRouter upstream and proxy readiness lines
  - side-gen `finishReason`
  - the receipt's `servedModel`, which needed `secrets` added to `TurnReceiptArgs` from both callers
- Choice: list report lines use `quotedText`, not `scrubbedText`. The first full run turned `deepseek`, `google-list` and `openai-list` red, because `scrubbedText` collapses whitespace and bounds text at 500 characters, which cut names off an unlisted line. `reportUnlisted`'s ruling is that a model left off a list is always named. Both mints run the same by-value and by-shape credential scrub. Lines that carry a server's failure words stay on `scrubbedText`.
- The review's live instance is refuted. Running the real LM Studio schema against four hostile answers (the key as a server object key, as an extra field, as a wrongly typed value, at the root) gave a `ZodError` message with no key every time. Zod 4 issues quote schema paths and indexes, never input, and no native-read schema walks server keys with typed values (Ollama's `model_info` record takes `unknown`). A refused native read is a `ProviderError` that `fetchJson` already scrubbed with the endpoint's set. The `nativeRead` mint now stands as the typed control, and the echo row proves the line end to end under the plant.
- Type red: `tests/inference/contract/scrubbed.test-d.ts` "a log line's message and its failure fields ...", derived from the door as `InferenceDeps["log"]`. Planting an open `LogLine` (fields `Record<string, unknown>`, message `Message | OwnWords<Message>`) at `contract/runtime.ts` made all six refusals unused directives (lines 102 to 112). Restored, it is green.

### Addendum: the transport fallback reads classes, never an error's name

- Site: `classifyTransportName(name, message)` in `backends/http/error-classify.ts` tested an error's `name` with `/abort/i`, then `/timeout|connection|network|overload/i` over the name and the message. It is now `classifyTransport(error)`. It walks the cause chain with a cycle guard, as `isIdleTrip` does, and the first class it finds decides. The message words stay only as the last fallback, for an in-band error that no class names.
- Classes:

| Class | Matched by | Where it arrives | Reads as |
| - | - | - | - |
| `DOMException` abort | `instanceof DOMException`, `code === DOMException.ABORT_ERR` | the rejection of a fetch whose signal aborted (`abort-flatten.ts` flattens every cancel to this) | `aborted`, not retried |
| `DOMException` timeout | `instanceof DOMException`, `code === DOMException.TIMEOUT_ERR` | the rejection under `AbortSignal.timeout` | `server`, retried |
| undici `ConnectTimeoutError` | `code` `UND_ERR_CONNECT_TIMEOUT` | `cause` of `TypeError: fetch failed` | `server`, retried |
| undici `HeadersTimeoutError` | `code` `UND_ERR_HEADERS_TIMEOUT` | `cause` of `TypeError: fetch failed` | `server`, retried |
| undici `BodyTimeoutError` | `code` `UND_ERR_BODY_TIMEOUT` | `cause` of `TypeError: terminated` | `server`, retried |
| undici `SocketError` | `code` `UND_ERR_SOCKET` | `cause` of the AI SDK's status-less `APICallError` (`handleFetchError` wraps it) | `server`, retried |

- Fork, undici by class versus by code. My first build imported `errors` from `undici` and used `instanceof`. A probe (`sl13-undici-probe.mjs`: Node v26.11.1 with bundled undici 8.11.2, and npm undici 8.12.3) showed that works across the two copies, because undici's classes test a global brand. `pnpm lint:eslint:changed` then refused the import under `orb/no-raw-egress` (D61 B5a), which refuses every value import from `undici` in inference.
  - The `errors` namespace carries no egress door. Admitting it would still loosen a security rule to pass my own site, so I did not.
  - I took the documented `code` undici gives each class instead. It is the same field this file's `UNREACHABLE_CODES` and the AI SDK's `findNetworkError` read, and it is not the `name` the rule bans.
  - The tests build real undici class instances, and the probe shows a bundled `SocketError` carries `UND_ERR_SOCKET`.
  - Default kept: codes. The alternative needs a ruling: `orb/no-raw-egress` admits `import { errors } from "undici"`, with tooling cases that still refuse `fetch`, `request` and a namespace import.
- `SocketError` is new: the name probe never matched "SocketError" or "other side closed", so a dropped connection read `unknown`. It now reads like the `ECONNRESET` row of the unreachable table, which this file already rules retryable. The AI SDK marks the same failure `isRetryable`.
- An impostor that sets `code` reads as the class it names. That is also true of `UNREACHABLE_CODES`, and of a forged undici brand. Server text never sets an error's `code` or `name` on these paths: the codes come from undici and Node, not from a response.
- Rule logic, checked by hand since rb18's rule is not on main: `ast-grep` finds 0 `$X.name`, 0 `$X?.name` and 0 `$X["name"]` reads in the file. The positive control finds 2 `$X.cause` reads. Every remaining `name` is in a comment.
- Red-first: the `test.for` table in `tests/inference/backends/http/error-classify.test.ts`, "a $transport is read by its class, and an error that only carries its name is not one". Each row runs `providerErrorFromHttp` on the real instance in its arriving shape, and on an impostor `Error` that only carries the class's name, which must read `unknown`. Against the old classifier, 6 of 6 rows were red. `AbortError` and `TimeoutError` failed on the impostor, because the name alone decided. The four undici rows failed on the real instance, because the name probe never looked down the cause chain. With the fix, 39 of 39 pass. The existing "abort whose message names a connection" case now raises a real `DOMException`.
- Comments that cited `classifyTransportName` were repointed: `abort-flatten.ts`, `idle-timeout.ts` and `packages/server/src/domain/rpg/flush-barrier.ts`. The trap they describe still holds, because a caller's own abort reason is not a `DOMException` and its message words still decide it.

### Leg 4 checks

| Command | Result |
| - | - |
| `pnpm typecheck packages/inference/tsconfig.json tsconfig.node.json packages/server/tsconfig.json packages/client/tsconfig.json tooling/tsconfig.json` | exit 0 |
| `pnpm test tests/inference` | 328 files. 5 failed: 4 were the report-line bound, fixed and rerun green (5 files, 71 tests); `model-cache-kernel` "on the shared worker alone ..." failed once under full load and passed 3 of 3 alone, sequentially |
| `pnpm test tests/inference/roles/echoed-key-paths.int.test.ts` | 15 passed; 15 of 15 red under the scrub plant |
| `pnpm test:tools tests/tooling/eslint-no-unsafe-cast.test.ts` | 119 passed |
| `pnpm exec biome check <54 changed files> --diagnostic-level=error` | exit 0 |
| `pnpm lint:eslint:changed` (first) | 213 files changed against main; exit 1: 13 `orb/derived-port-member` (the list report sink re-spelled `warn`), 1 `orb/no-inline-union` (`LogTextField`), 3 `no-unsafe-argument` (the test-d's `any` cases) |
| fix | `ListReportSink` moved into `contract/diagnostics.ts`, and `ModelsDial` and `EndpointFetchArgs` extend it; `LogTextField` derives from the `LOG_TEXT_FIELDS` tuple; the `any` cases read the mint's instantiated signature. The new test-d cases are red against the old `OwnPart` (lines 124, 125, 127). `pnpm lint:eslint` on the 19 re-edited files: exit 0 |
| `pnpm typecheck packages/inference/tsconfig.json tsconfig.node.json packages/server/tsconfig.json packages/client/tsconfig.json tooling/tsconfig.json` (after the addendum) | exit 0, 0 errors |
| `pnpm test tests/inference` + the two embeddings width suites | 330 files: 7 failed under load (5 `Test timed out in 6532ms`, a leftover SDK child, one assertion), with the typecheck running beside it. The 5 files rerun alone at `--maxWorkers=2`: 62 of 62 pass |
| `pnpm test tests/inference/backends/http/error-classify.test.ts` | 6 of 6 new rows red on HEAD's classifier; 39 of 39 pass after |
| `pnpm lint:eslint:changed` (second) | 217 files changed against main; exit 1: 1 `orb/no-raw-egress` on the `undici` import, which led to the code-based read above |
| `pnpm exec biome check <62 changed files> --diagnostic-level=error` | exit 0, after return types on the table's thunks |
| `pnpm depcruise` | no violations, 11471 modules |
| after the code-based read: `pnpm exec biome check`, `pnpm test` and `pnpm lint:eslint` on `error-classify.ts` and its test; `pnpm typecheck packages/inference/tsconfig.json` | exit 0 each; 39 of 39 pass |

## Leg 3: the leak class as a compile error (5312, 5329)

Base: fast-forwarded to main `12dd1cb16b`. One commit, `Closes: 5312, 5329`.

### Survey

Done partly after editing began, which the lane rule puts first; stated so it is not read as a pre-edit survey.
- codegraph (worktree index, rebuilt with `scripts/worktree-codegraph-index.sh`): `codegraph_callers` on `foldWitnesses` (4 callers: `foldTap`, `runGoogleChat`, `runAnthropicChatTurn`, `foldUnnamedFields`), `servedTierWarnings` (3: Google, Anthropic, `servicePricedStandard`), `unmodelledWarnings` (2: `foldWitnesses`, `generatedWitnesses`); `codegraph_impact` on `scrubbedText` (20 symbols, index still on the pre-move path). Earlier in the leg: explore and callers on `ProviderError`, `assertNever`, `scrubbedProviderError`, the copy modules.
- ast-grep: `new ProviderError($$$)` 192 hits in 73 files (`-l ts`), 0 in `-l tsx`, over the 10146 tracked `.ts`/`.tsx` files under `packages` and `tests`; `ownText` templates after the change, 345 hits in 94 files (`-l ts`), 0 (`-l tsx`). The compiler, not the scan, is the completeness proof: every construction site that took a plain string failed `tsc` and was fixed until the four worlds below ran clean.

### What is now enforced

- `ScrubbedText` and `ScrubbedError` (`packages/inference/src/contract/scrubbed.ts`). `ProviderError`'s `message`, `detail`, `requestId`, `imageRefusals[].message`, the type of `cause` (`FailureCause = ProviderError | ScrubbedError`), `rewrap`, every inference warning (`ScrubbedWarning = Scrubbed<ResolvedWarning>`: message, key, value, field, leaf) and the diagnostic display results (`ScrubbedInspection`, `ScrubbedHealth`, `ScrubbedVerifyAuth`, `ScrubbedListing`'s refused reason) take only the brands.
- Mints, all in the contract tier: `scrubbedText` (server text: by-value and by-shape scrub, then sanitize and bound), `quotedText` (new: the caller's own words and the inspector's verbatim preview: the same credential scrub and the control strip, markup kept, cut only after the scrub), `scrubbedError` / `scrubbedCause` / `scrubbedProviderError` (thrown values), `ownText` (a tagged template whose parts `tsc` proves own: literals, closed unions, numbers, parsed brands, minted text) and `joinedText` (minted pieces and a literal separator). Each cast is registered in `UNSAFE_CAST_HOMES` (`tooling/src/eslint/unsafe-cast.ts`): `scrubbed`, `rebuilt`, `sentence`, `joined`.
- A3: one credential vocabulary in `@orb/kit/secret-redaction` (`CREDENTIAL_WORDS`, `namesCredentialHeader`, `namesCredentialKey`); the header rule (`secret-scrub.ts`), the `includeBody` key rule (`sanitize.ts`) and the prose labels derive from it.
- A4 (5329): `foldWitnesses`, `unmodelledWarnings`, `refuseWitnessedCut`, the router-frame witnesses, `servedTierWarning`, the sampler-report warnings (`raw-tap.ts`) and every SDK warning (`sdkWarnings`) scrub with the connection's own set; the witness log line's `name` too.
- Leaks the retype surfaced and closed on the way (each was raw server or caller text in a failure or warning): the `/responses` refused-frame type (`responses-dialect.ts`, the frame's own `type` quoted unscrubbed), `transportError`'s raw cause (`fetch-json.ts`), request ids from headers (`requestIdOf` now scrubs), `listEnvelopeOf` keeping the `ZodError` (which quotes server keys) as cause and its unscrubbed `prettifyError` detail, the spelled-refusal's server snippet (bounded before it was scrubbed), the agent-sdk `request_id`, local-light boundary causes, the wake and tokenize abort causes, the document-upload deadline cause, the Google and openai image refusal finish reasons, the `samplerReport` changes.

- An `any` value passes the brand in `tsc`. `abortableSleep` (`backends/http/timers.ts:12`) put `signal.reason` (`any`) into the aborted failure's `cause`; `@typescript-eslint/no-unsafe-assignment` caught it once `cause` was branded. It now goes through `scrubbedCause(signal.reason, NO_PROVIDER_SECRETS)`; red-first case in `tests/inference/backends/http/retry.test.ts` ("a stop whose reason quotes a bearer token ..."; red: `'upstream said Bearer synthetic-abort-fixture-token' not to contain ...` with the raw reason restored). Class sweep: `pnpm lint:eslint packages/inference/src` over the whole package, so unchanged files were checked too, now reports no other `any` reaching a branded field. The brand therefore leans on `no-unsafe-assignment` and `no-unsafe-argument` staying on for inference; that is the residual hole for the security review.

### Decisions (for the security review)

1. The scrubber moved from `backends/http/` to `contract/` (`git mv`, `sanitize.ts` and `secret-scrub.ts`; `#backends/http` re-exports them unchanged). Reason: the plan tier (`inference-plan-below-...` tier rules put it under `backends`) and the local-light worker (`local-light-worker-no-door` forbids reaching any inference `index.ts`) both word failures from non-literal text and could not reach the scrubber. This makes the contract tier the one mint home, which is the brief's A1 literally. Tooling paths updated: `.dependency-cruiser.ts` copy-home row, `eslint.config.ts` homes, `tooling/src/eslint/inference-http.ts` message, the cast registry, 17 test imports, and `tests/inference/backends/http/sanitize.test.ts` moved to `tests/inference/contract/sanitize.test.ts`.
2. `quotedText` is a second raw-string mint. The sanitizer blanks `<…>` spans and bounds at 500 characters; that would rewrite a banned phrase such as `<|im_end|>`, a schema path or a long refusal list in the warning that names it. `quotedText` keeps the credential scrub and the control strip. Its doc says it is never for a server's failure words; nothing but review enforces which of the two a caller picks.
3. `ownText` admits a `Branded<string>` part (`ModelId`, `ProviderId`, `ConnectionId`). Assumption: a brand parsed at its own seam holds no secret. A brand parsed from server text (a served model id) could carry one through its schema.
4. A caller-supplied label or knob is scrubbed with `NO_PROVIDER_SECRETS` (by shape only) where no connection is in reach (plan tier, resolve guards on `connection.label`); with the connection's set where one is (`reasoning`, `structured`, `tokens`).
5. `assertNever` no longer quotes the unhandled value.
6. The task seam (`scrubbedProviderError`) still rebuilds a raw cause at run time. The brand closes it in typed code; the leg-2 sanitize cases now hand the scrubber a raw cause through `z.custom<FailureCause>()`, the repo's pattern for an out-of-type seam value.
7. `@orb/inference` exports `ownText` and `ScrubbedText`: `packages/server/src/domain/search/verbs/digests.ts` rewraps a provider failure in its own words, a production reader.

### Not covered (stated scope)

- `ModelListing`'s listed rows (`ModelCatalogEntry` strings) and `AccountCredits` (numbers only) stay outside the brand; the listed rows are parsed catalog entries, a separate surface.
- `violations` (`WireSchemaViolation`), `serverFact` and `uncomposable` are contracts-owned shapes and stay plain.
- Server-side warning construction (the server's own warning site) is out of the inference package and unbranded.
- `ModelsDial.warn(message: string)` (skipped-row notes) stays a plain string; it reaches the operator log only.

### Reds

| Case | Production entry | Red |
| - | - | - |
| A3 `sanitize.test.ts` "a header name and a body key read one credential vocabulary..." | `resolvedScrubSet` | on HEAD sources: got `['phrase-1']` (`sl13-a3-red.log`) |
| A4 `responses-turn.int.test.ts` "a frame type named after the key is witnessed ..." | `runChatTurn` on `/responses` | pre-fix: the key in the warning key and message (`sl13-a4-red.log`) |
| A4 `service-tier-priced.int.test.ts` "a %s reply whose tier echoes the key warns without the key" (×2) | `runChatTurn`, both apis | pre-fix: the key in the warning value |
| A5 `echoed-key-paths.int.test.ts` (13 rows) | each path's production door | green on the pre-brand tree (paths already hand-fixed); proven by plants below |
| A2 `scrubbed.test-d.ts` | the types | plant below |

### Planted breaks (each restored by copy from a scratch save, `cmp` checked)

| Plant | Broken `path:line` | Result |
| - | - | - |
| P1 | `contract/sanitize.ts:85` `scrubbedText` skips `redactSecretsFromText` | A5: 3 of 13 red (upload, model list, probe); the rest are rescrubbed by the task seam and the capped body reader |
| P2 | P1 plus `quotedText` unscrubbed plus `scrubbedProviderError` returning the error | A5: 5 of 13 red; the capped body reader still scrubs the read bytes |
| P3 | `contract/secret-scrub.ts:83` `redactKnownSecrets` removed | A5: 13 of 13 red, each for `synthetic-runtime-fixture-key` in the failure, the listing, the health or the inspection |
| P4 | `wire/unmodelled-witness.ts` name scrub and `wire/served-tier.ts` tier scrub with `NO_PROVIDER_SECRETS` | A4: all 3 cases red, key in `unmodelled_wire_field` key and `service_tier_priced_standard` value |
| P5 | `contract/errors.ts:162` `message: string`; `scrubbed.ts:32` `OwnPart` admits `string` | `scrubbed.test-d.ts` lines 26, 71, 76 fail |

### Checks

| Command | Result |
| - | - |
| `pnpm typecheck packages/inference/tsconfig.json` | exit 0 |
| `pnpm typecheck tsconfig.node.json packages/kit/tsconfig.json tooling/tsconfig.json` | exit 0 (router declaration rebuilt first) |
| `pnpm exec biome check <196 changed files> --diagnostic-level=error` | exit 0 after one `noShadow` rename |
| `pnpm test tests/inference` | 327 files: 2 failed, 3293 passed. Both mine: `chat-knob-folds` (a colwrap round had wrapped a ternary condition in `ownText`, so the clamp warning always took the first arm; fixed, swept: no other wrapped condition in the diff) and `stream-error-parts` (asserted the raw SDK sentinel as the cause; now asserts the scrubbed rebuild). Both rerun: 25 passed |
| `pnpm test` server, support and kit suites (21 files) | 2 failed: `rerank-consumers` timed out under load 40 and passed alone; `current-document-scope.int.test.ts:117` fails alone too, inherited: board 5328 records 3 of 3 on main's source |
| `pnpm test:tools tests/tooling/eslint-no-unsafe-cast.test.ts tests/tooling/eslint-inference-http.test.ts` | 186 passed |
| A5, A4 and type plants | above |
| `pnpm lint:eslint:changed` (first run) | exit 1, 2 errors: the `timers.ts` `any` cause above, and the key-echo tier case's reply plan held in a ternary (the reply-plan owner rule); split into one `using` per branch, assertions kept in the test body. Tier case re-planted red after the reshape (2 of 2) |
| `pnpm lint:eslint packages/inference/src` + the 3 re-edited files | exit 0 after the two fixes |
| `pnpm exec biome check` on the re-edited files | exit 0 |
| `pnpm typecheck packages/inference/tsconfig.json tsconfig.node.json packages/client/tsconfig.json packages/server/tsconfig.json` (with the router declaration) | exit 0 |
| `pnpm depcruise` (first) | 14 errors: 4 new contract-tier cycles (`chat.ts` → `sanitize.ts` → `http.ts` → `runtime.ts` → `roles.ts`/`backend.ts`/`wire.ts` → `chat.ts`), and 5 tests deep-importing `contract/scrubbed.ts` under `tests-providers-public-surface-only` and its sibling rule |
| fix | `ScrubSource` moved from `contract/http.ts` into `contract/sanitize.ts`, its one reader (the cycle's only `sanitize → http` edge); `list-dial.ts` repointed. `TEST_CONSTANT_HOMES` gains a `contract/scrubbed.ts` row (the type suite's subject, the warning sinks' type) and the `sanitize.ts` row names the mints tests now use. `stream-error-parts` takes `ScrubbedText` from `@orb/inference` |
| `pnpm depcruise` (second) | no violations, 11461 modules |
| after the fix: biome, `pnpm typecheck packages/inference/tsconfig.json tsconfig.node.json`, `pnpm lint:eslint` on the 5 files, `pnpm test tests/inference/contract tests/inference/catalog tests/inference/backends/http` + stream-error-parts | exit 0 each; 48 files, 404 tests passed |

`pnpm lint:eslint:changed` linted 196 files changed against main.

Commit: `deb193e0a6` on base `12dd1cb16b`. Main has since moved 10 commits ahead; nothing from them was merged in.

### Coupled risks

- Moved files: `backends/http/sanitize.ts` and `secret-scrub.ts` now live in `contract/`. A sibling branch that imports the old path will fail to resolve on merge. `#backends/http` still re-exports every symbol.
- `ResolvedWarning` → `ScrubbedWarning` across 58 inference files. A sibling branch that adds an inference warning from a raw template will fail `tsc` until it is minted.
- Every new `ProviderError` from a sibling branch needs `ownText` or a scrubber mint.

### Draft board items

1. Title: A served catalog row's strings are scrubbed text. What: `ModelListing` listed rows (`ModelCatalogEntry` names and descriptions) carry server strings outside the brand. Why: a list reply that echoes the key would show it in the model picker. Done: the listed rows take the brand, with an echoed-key catalog case.
2. Title: `any` cannot reach a branded field. What: the brand relies on `@typescript-eslint/no-unsafe-assignment` and `no-unsafe-argument` staying on for `packages/inference/src`; `abortableSleep` was the only live hole. Why: `any` passes a brand in `tsc`. Done: a tooling case pins those two rules as errors for the inference glob.

## Leg 2: the security review's findings

### Review F1 (P2): a non-Error cause passed the seam, and the log serializer prints it

Leg 1 claimed that loggers do not serialize a non-Error cause. That was wrong. pino-std-serializers 7.1.0, which `logSerializers.err` runs (`packages/server/src/foundation/observability/logger.ts:26`), treats any value with a string `message` as an error (`isErrorLike`), and `messageWithCauses` appends each cause's message to the logged message. `frameFailure` kept the raw error-frame payload, `{ message, status }`, as the cause. `spellsSecret` read that payload as `[object Object]`, so the seam passed it through. The echoed key then reached `logSerializers.err(failure).message`.

Fix, in both places:
- `frameFailure` (`packages/inference/src/backends/language-model/stream.ts`) keeps no cause. Its words are already in the message, scrubbed by the wire's `errorWords`, and the wire capture keeps the bytes.
- `scrubbedFailureCause` (`packages/inference/src/backends/http/sanitize.ts`) keeps an untyped cause chain only when every link is an `Error` whose message the scrub leaves unchanged (`keepsAsIs`). It rebuilds any other chain with `scrubbedError`, so no object that is not an `Error` survives anywhere in the chain. It now uses `scrubbedError`, not `scrubbedCause`, so even the keyless constant cannot keep a raw object.

Test layout: the reviewer's probe imported `#server/foundation/observability/logger.ts`. The `tests-inference-mirror-cake` boundary refuses that import from an inference suite. The new case reaches the same production serializer through the testkit door instead: `root.observability.serializeError` calls `logSerializers.err`.

### Review F2 (P3): short name-matched values garbled every text

The widened regex (`key|auth`) put incidental names such as `X-Cache-Key: on` into the by-value set at any length. That masked "on" inside every word: `c█tent-type`, `applicati█/js█`. A name-matched value now joins the set only at `PASSWORD_VALUE_MIN` (4) or more; that constant is exported from `@orb/kit/secret-redaction` beside `KEY_VALUE_MIN`. `redactHeaders` still masks a hinted name whole in the shown header map, at any length.

### Leg 2 reds (run against `7c867ba8ad`, `sl13-leg2-red.log`)

| Test | Production entry | Red reason |
| - | - | - |
| `hosted-openai-compat-wire.int.test.ts` "an error frame that echoes the key leaves it out of the turn's failure and out of the line the logger writes for it" | `runChatTurn` on NanoGPT, then `root.observability.serializeError` | the serialized message was `... rejected the key █: upstream rejected the key synthetic-runtime-fixture-key` |
| `sanitize.test.ts` "a cause that is not an Error is rebuilt wherever it sits in the chain ..." | `scrubbedProviderError` | a raw `{ message, status }` link survived, both directly and under an `Error` |
| `sanitize.test.ts` "a declared header's value is credential material when its name hints at a credential and it is as long as a password ..." | `resolvedScrubSet` | the set held `on` |
| `endpoint-inspection.int.test.ts` "a short value under a name that hints at a credential is masked in the header map, and no other word of the inspection changes" | `diagnostics.inspect` | `content-type` read `applicati█/js█` |
| `stream-error-parts.test.ts` "an error frame's payload is not kept as the failure's cause ..." | `drainStream` | added after the fix as the producer-only control; proven by plant F |

### Leg 2 planted breaks (each restored by Edit; restore checked in the diff)

| Plant | Broken `path:line` | Result |
| - | - | - |
| F | `stream.ts` `frameFailure`: `cause: error` restored, seam fix on | only the `stream-error-parts` payload case red; the logger case stays green, because the seam rebuilds the object |
| G | `sanitize.ts` `keepsAsIs`: a non-Error link is kept when `errorMessage` reads it clean (the leg 1 rule) | the non-Error cause case red |
| H | `secret-scrub.ts:55`: name-matched floor at 1 | the sanitize header case and the `X-Cache-Key: on` inspection case red |

The logger case goes red only when both F1 layers break, which is the leg 1 state shown in the red table.

### Leg 2 checks

| Command | Result |
| - | - |
| `pnpm typecheck packages/inference/tsconfig.json packages/kit/tsconfig.json tsconfig.node.json` | exit 0; `tsconfig.node.json` run again after the last test edit, exit 0 |
| `pnpm test tests/inference/backends tests/inference/roles` | 165 files, 1475 passed. The local-light kernel flake did not fire this run |
| `pnpm lint:eslint:changed` | 13 files changed against main. First run: 1 error (`no-restricted-syntax`, a bare `every` in the new sanitize case), fixed with `nonEmpty`. Rerun: exit 0 |
| `pnpm exec biome check <8 leg-2 files> --diagnostic-level=error` | 8 files, no errors |
| `pnpm test tests/inference/backends/http/sanitize.test.ts` after the `nonEmpty` edit | 9 passed |
| `pnpm depcruise` (whole tree) | no dependency violations, 11455 modules and 77752 dependencies cruised |

Survey for leg 2: callers of `frameFailure` (the drain's error-part branch only) and of `scrubbedFailureCause` (`scrubbedProviderError` only) were read in leg 1's codegraph pass. Leg 2 also used `rg` for readers of `.cause` across `packages/inference/src` and `packages/server/src`: no reader takes the error-frame payload from a `ProviderError` cause. `executor.ts:93` and `error-mapping.ts:210` walk `Error` links only.

## Survey

| Item | codegraph | ast-grep (ts / tsx) |
| - | - | - |
| S1 seam | `codegraph_explore` on `turnFailureClassifier responsesFrameStream wrapFetch translateResponse ProviderError typedTurnFailure`, and `settleFailure executor runChatTurn`; `codegraph_impact runTask` (dispatch.ts: `createProviderExecutor`, `createInferenceRuntime`) | `runTask($$$)` 11 / 0 |
| S1 producer | `codegraph_callers responsesFrameStream` (only `responsesModelFor`, model.ts:367) | `responsesFrameStream($$$)` 1 / 0 |
| S1 sweep | read every `new ProviderError(` | `new ProviderError($$$)` 167 / 0 across 66 files under `packages/inference/src` (288 `.ts` files, 0 `.tsx`); `rg` count 168 (one in a comment) |
| S2 | `codegraph_callers secretHeaderValues` (`redactHeaders`, `resolvedSecretLiterals`); `codegraph_impact redactHeaders` (diagnostics only); `codegraph_impact resolvedScrubSet` depth 1 (67 symbols) | `secretHeaderValues($$$)` 2 / 0; `redactHeaders($$$)` 1 / 0 (no one-argument call, so its default parameter was dead and is removed); `resolvedScrubSet($$$)` 47 / 0. Scope: 7740 `.ts` and 2403 `.tsx` files under `packages` and `tests` |

Files read whole before edit: `secret-scrub.ts`, `sanitize.ts`, `server-refusals.ts`, `responses-dialect.ts`, `diagnostics.ts`, `error-classify.ts`, `errors.ts`, `model.ts`, `retry.ts`, `dispatch.ts`, `endpoint-inspection.int.test.ts`; law: `.claude/rules/inference.md`, `.claude/rules/connection.md`, Tier-3b §10.14, `Spine-Testing.md`, `tests/support/README.md`.

## S1: why the seam, and not the classifier pass-through

The brief named `turnFailureClassifier`'s pass-through (`server-refusals.ts:188-190`). It is one of six places that pass a typed failure through as minted: `turnFailureClassifier`, `typedTurnFailure`, `providerErrorOf`, `providerErrorFromHttp`'s `causedProviderError` branch, and agent-sdk's `toProviderError` and `queryError`. Scrubbing each of those still misses the typed failures thrown after a classifier has run: `foldWitnesses` runs after `turn.typed(...)` on the Anthropic (`anthropic-messages/chat.ts:361`) and Google (`google/chat.ts:133`) chat paths. Its message quotes a server-chosen frame type name.

`runTask` is the seam all of them cross on the way out. It holds the resolved, refreshed connection, so it can build the scrub set. It also runs inside the provider span, which records the exception before the executor sees it. A scrub in the executor would leave the span's exception event unscrubbed.

Inside the backend, the classified failure feeds only the retry policy and the live retry event, and the live retry event carries status and kind, never the message (`live-events.ts`). So nothing reads an unscrubbed message before the seam.

`scrubbedProviderError` (`sanitize.ts`) scrubs by value and by shape (`redactSecretsFromText`), without a second length cap. It re-mints each typed link with `carried()`, so `requestId`, `partialItems` and the other fields survive. Leg 2 rule: it keeps an untyped cause chain only when every link is an `Error` whose message the scrub leaves unchanged. It rebuilds any other chain with `scrubbedError`, including every link that is not an `Error`. A failure whose chain is all clean `Error` links comes back as the same object, so error identity is unchanged on every clean path. A re-mint takes a fresh `stack`, because the old one repeats the leaked message.

The producer fix is still needed: the seam scrub cannot rejoin a key that a producer's truncation has already cut in half (plant B below proves this).

## S2: why name-or-length, and not the alternatives

- Name alone (the widened regex): fails the brief's rule that the user's key never shows "whatever the header's name". A key under `X-Upstream-Route` shows in clear.
- Every declared value (the reviewer's first suggestion): a short ordinary value (`X-Debug: 1`) then joins the by-value scrub set, and is masked wherever it occurs. That garbles every error, capture and preview. It also breaks a function: `language-model/fetch.ts:82` parses the captured request body again after the scrub (`JSON.parse(redactSecretsFromText(JSON.stringify(body), secrets))`). A masked `1` or `true` outside a JSON string makes that parse throw inside `outbound`, before the send.
- Name or length (chosen): every value long enough to be a key is scrubbed under any name, and a shorter value is scrubbed only when its name declares it a credential and it is at least `PASSWORD_VALUE_MIN` (4, leg 2). A hinted name is still masked whole in the shown header map at any length. That was already the rule for named credentials. The length floor is the kit's own `KEY_VALUE_MIN` ("a key or token value shorter than eight is a count or a word"), now exported from `@orb/kit/secret-redaction` so that one value has one home. The name regex now matches its documented rule: `auth|key|token|secret|pass(?:word|wd)|credential|cookie`.
- Price, stated in the `secret-scrub.ts` header: a long ordinary value under an unhinted name, such as a referer URL or an app title, is masked too.

## Red, per test (run against the unmodified tree, `/tmp/.../sl13-red1.log`)

| Test | Production entry | Red reason |
| - | - | - |
| `responses-turn.int.test.ts` "a data frame that is not a JSON object is refused without quoting the key it echoes" | `root.app.runtime.executor.runChatTurn`, DeepSeek `/responses` | message held `("upstream echo Bearer synthetic-runtime-fixture-key")` |
| same, 'a data frame with no string "type"' | same | message held `{"echo":"key=synthetic-runtime-fixture-key"}` |
| same, "a refused frame's bounded preview keeps no part of a key the bound cuts" (pads 0, 8, 16, 24) | same | all 4 red: whole keys and a cut fragment in the preview |
| same, "a turn error never carries the key, even inside a frame type the route does not know" | same | message held `"response.synthetic-runtime-fixture-key.delta"` |
| `endpoint-inspection.int.test.ts` "a $header credential never shows ... (HTTP 200 / 400)" | `root.app.runtime.diagnostics.inspect`, Custom row, echoing endpoint | `X-Auth-Key`, `Ocp-Apim-Subscription-Key`, `X-Custom-Auth`, `X-Upstream-Route`: value in `request.headers`, `response.bodyPreview` and (400) `error`. Controls `X-Api-Key` and the connection's own key under `X-Upstream-Route` green before the fix, by design |
| same, "a short value under an ordinary header name is not credential material" | same | control: pins the length floor; a blanket-value scrub turns it red |
| `sanitize.test.ts` "a declared header's value is credential material when ..." | `resolvedScrubSet` | red after S1 and before S2: the set held none of the four |
| `sanitize.test.ts` "a typed failure is scrubbed down its cause chain ..." | `scrubbedProviderError` | new function; behavior proven by plant E |

## Planted production breaks (each restored by Edit, and the restore checked in the diff)

Stryker (`pnpm test:mutation packages/inference/src/backends/dispatch.ts:64-67 packages/inference/src/backends/openai-compat/responses-dialect.ts:236-243 --tests tests/inference/backends/openai-compat/responses-turn.int.test.ts`) gave 22 mutants: 3 killed, 18 CompileError, and 1 survivor, the span-name template `provider.${args.task}` at dispatch.ts:67, a line this change does not own. It made no mutant of the scrub expressions themselves, so those breaks were planted by hand:

| Plant | Broken `path:line` | Result |
| - | - | - |
| A | `dispatch.ts:65`: seam scrub off | only "frame type the route does not know" red; the two whole-key frame cases stay green, because the producer scrubs them |
| B | `responses-dialect.ts:238`: raw `payload.slice(0, PAYLOAD_PREVIEW)`, seam scrub on | pads 0, 8 and 24 red; pad 16 cuts under 4 characters, as the pad arithmetic predicts; the whole-key cases stay green, because the seam catches them |
| C | `secret-scrub.ts:52`: length rule off | the sanitize header case and both `X-Upstream-Route` `DECLARED_SECRET` inspection rows red |
| D | `secret-scrub.ts:20`: old regex | only the sanitize header case red; the inspection rows' long values are held by the length rule |
| E | `sanitize.ts:162`: cause chain left raw | the cause-chain case red |

## Checks

| Command | Result |
| - | - |
| `pnpm test` on the three changed suites, final tree | 3 files, 68 tests passed |
| `pnpm typecheck packages/inference/tsconfig.json packages/kit/tsconfig.json tsconfig.node.json` | exit 0 |
| `pnpm test tests/inference/backends tests/inference/roles` | 165 files: 1470 passed, 1 failed. The failure is `local-light/model-cache-kernel.int.test.ts` "on the shared worker alone, a query waits for the held indexing call ...", a poll timeout, with an unhandled worker-lost rejection after the aborted case |
| that file alone, final tree, twice | pass, then fail (same case) |
| that file with the `runTask` change removed, 3 sequential runs | fail, pass, fail (same case): inherited flake, not this change |
| `pnpm lint:eslint:changed` | 10 files changed against main, exit 0 |
| `pnpm exec biome check <10 files> --diagnostic-level=error` | 10 files, no errors |
| `pnpm depcruise` (whole tree) | no dependency violations, 11455 modules and 77750 dependencies cruised |

## Sweep: provider text in a typed failure that skips the scrub

All 167 `new ProviderError(` constructions were read. Those that quote server-derived text:

| Site | Text | Now |
| - | - | - |
| `openai-compat/responses-dialect.ts` `refuseFrame` | frame payload, truncated | fixed: producer scrub before the bound, plus the seam |
| `wire/unmodelled-witness.ts:157`, `:175` (`foldWitnesses`, `refuseWitnessedCut`) | server frame type and field names | the seam; pinned by the frame-type case. On Anthropic and Google these throw after `typed()`, so a classifier-level fix would have missed them |
| `language-model/stream.ts:688`, `:773`; `language-model/result.ts:206` | stream block ids, tool-call names and ids | the seam |
| `openai-compat/images.ts:210`, `google/images.ts:71` | the vendor's raw finish reason | the seam |
| `language-model/stream.ts` `frameFailure` | error frame words | scrubbed at source (`errorWords` → `refusalWords`). Leg 1 wrongly cleared its raw-payload `cause`; pino's `err` serializer prints any cause with a string `message`. Leg 2 drops that cause, and the seam rebuilds any non-Error cause |
| `http/fetch-json.ts:124`, `wire/model-listing.ts`, `openai-compat/diagnostics.ts`, `roles/document-upload.ts` | error bodies | scrubbed at source with the call's set; these run outside `runTask` |
| `agent-sdk` `turn-stream.ts:384`, `:779`; `catalog.ts:68`, `:77` | runtime error text, daemon row names | turn path: scrubbed at source (`safeErrorMessage`, `failureText`) and now behind the seam. Catalog path (`queryError`, the skipped-row reasons) runs outside `runTask`: fixed strings plus the local CLI's own row names, no echo of a key. Left as is |
| `local-light/*` (`tasks.ts:82`, `model-cache.ts:382`, `st-head.ts:41`, `worker-cache.ts:58`) | local model and worker detail | no remote credential, so the scrub set is empty; the seam still runs the shape sweep |
| `openai-compat/server-refusals.ts:142` | `match[0]` of a fixed-words regex | quotes only the matched fixed phrase |

## Security assumptions

- Authn and authz are unchanged. This change touches only the text a failure carries.
- Every backend turns a failure into a `ProviderError` before it leaves `runTask`. A non-`ProviderError` value passes the seam unchanged, as before.
- The log serializer (pino-std-serializers `err`) reads every cause that has a string `message`, `Error` or not. So the seam lets no cause link that is not an `Error` leave `runTask`, and no producer keeps a raw payload as a cause.
- The scrub is by value. A credential this box was never told about is caught only by the `Bearer` and `sk-` shape sweep. A key a producer truncates before the scrub cannot be recovered downstream, so any new producer that bounds server text must call `scrubbedText` (stated in the `dispatch.ts` header).
- A declared header value of 8 or more characters is treated as a credential. A value of 4 to 7 characters counts only under a credential-hinting name. A hinted value under 4 characters is masked in the shown header map only. If it is echoed back in a body or error text, it shows; a credential that short is not a secret worth the garbling.

## For human security review

- The S2 length floor (8) and the over-redaction it buys for long ordinary header values. The coordinator ruled it stands.
- Whether a key in the operator log (the logged failure) is P2 on a single-owner install. The security review raises this.
- Whether the unmodelled-witness warning event and log line (draft 1) should get the same scrub.

## Refused or deferred

- Classifier-level scrubs at each of the six pass-throughs: the seam covers them, and a second scrub would be a second home for one concept.
- Scrubbing non-`ProviderError` values at the seam: no backend lets one out by design, and a rebuild would change their class.

## Draft board items

1. **The unmodelled-frame witness scrubs the names it reports.**
   - What: `foldWitnesses` and `unmodelledWarnings` (`packages/inference/src/backends/wire/unmodelled-witness.ts`) put a server-chosen frame type or field name into the `unmodelled_wire_field` warning's `key` and into the `provider.unmodelled_wire_field` log line, with no scrub. The turn error path is covered by the `runTask` seam; the warning and the log are not.
   - Why: an echoing server can name a frame after the key. Severity P3: it needs a server that echoes into a type name.
   - Done: a `/responses` tape with a keyed frame type that still carries content shows no key in the turn's warning events or in the root's log ring, red first.
   - Placement (security review): `servedTierWarning` has the same unscrubbed-warning shape and belongs with 5329 or 5312, not here.
2. **The local-light kernel suite's "shared worker alone" case is a flake.**
   - What: `tests/inference/backends/local-light/model-cache-kernel.int.test.ts:430`. `expect.poll` for `hold:start:` times out in about 2 of 3 runs on a busy box, and leaves an unhandled `worker stopped (closed)` rejection behind.
   - Why: it fails the floor of any lane that runs `tests/inference/backends`.
   - Done: 10 sequential runs pass under load, with no unhandled rejection.
