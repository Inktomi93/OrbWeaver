# sl13: two secret-leak P2s from the inference read (F1, F2)

Commits: leg 1 `7c867ba8ad`, leg 2 `adedbdbe2e` (the security review's F1 and F2), on `wt/agent-a6164f7b4aaab9418`; see "Leg 2" below.

Source findings: `reports/code-reviewer/2026-12-11-inference-read-2-openai-compat.md` F1 and F2, both reproduced red on this branch before any fix. Security review of leg 1: `reports/security/2026-12-11-sl13-review.md` (S1 refuted for a non-Error cause, F2 on short name-matched values).

## Outcome

- S1 (F1): no typed failure leaves a task with a connection secret in its message or anywhere in its cause chain. `runTask` (`packages/inference/src/backends/dispatch.ts`), the one seam every task crosses, scrubs every `ProviderError` with the connection's scrub set inside the provider span, so the span, the executor's strike audit row, the caller and the log serializer all read the scrubbed failure. Leg 2: the seam rebuilds every cause link that is not an `Error`, and `frameFailure` no longer keeps the raw error-frame payload as its cause. The `/responses` frame refusal (`refuseFrame`) scrubs its preview before it bounds it, because a key the bound cuts in half has no spelling left for any later scrub to find.
- S2 (F2): a declared header's value is credential material when its name hints at a credential and the value is at least `PASSWORD_VALUE_MIN` (4), or when the value is at least `KEY_VALUE_MIN` (8), under any name. A hinted name is still masked whole in the shown header map at any length. The connection's own secret was already scrubbed by value under every header name; a test pins that as a control.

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
