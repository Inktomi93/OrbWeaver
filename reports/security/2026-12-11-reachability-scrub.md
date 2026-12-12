# Reachability scrub review: a76c7351d6 (item 5246)

Verdict: CONFIRMED. The commit closes the stated defect. The two reachability `fetchJson` calls now scrub with the connection's own literals, the test fails on the parent commit's behaviour, and the four remaining production uses of `NO_PROVIDER_SECRETS` are keyless or discard-only. The lane's claim about the composed root holds, with one qualification. One P3 class finding sits under the fix: a 2xx non-JSON reply keeps a `SyntaxError` cause that quotes up to 10 characters of the body, and the by-value scrub cannot match a fragment. One P3 test gap: the builder wiring is unproven.

Reviewed: branch `wt/agent-a2e8da2d461fe1072` at a76c7351d6, which is 2 behind and 2 ahead of main (`git rev-list --left-right --count main...a76c7351d6`). The review changed no tree file.

## Findings

| Rank | Finding | Where |
| - | - | - |
| P3 | A 2xx reply whose body is not JSON keeps V8's `SyntaxError` as its cause. That message quotes up to 10 code units of the body, starting at the error position. When the body echoes the key there, a key prefix survives `scrubbedCause`, because the literal scrub matches only whole literals. | `packages/inference/src/backends/http/fetch-json.ts:96-110` |
| P3 | The test drives `createReachabilityProber` directly. Nothing proves that `wakeBeforeSend` passes `resolvedScrubSet(connection)`. `NO_PROVIDER_SECRETS` type-checks at that site, so a regression there stays green. | `packages/inference/src/backends/openai-compat/index.ts:57`, `tests/inference/backends/openai-compat/sleep-read-scrub.test.ts:45-55` |

### P3: the not-JSON cause quotes a key prefix

- Scenario: a keyed `fetchJson` read gets a 200 whose body is not JSON. The key sits at the first invalid token, for example a body `synthetic-sleep-read-key is not a valid key`. `notJsonError` keeps `scrubbedCause(SyntaxError)`. `scrubbedError` rebuilds the cause and scrubs its message by value. The message reads `Unexpected token 's', "synthetic-"... is not valid JSON`. The 10-character fragment matches no literal, and the shape sweep needs 32 or more characters (`LONG_TOKEN_MIN`, `packages/kit/src/secret-redaction/index.ts:327`), so the fragment survives.
- Reproduced under the commit's keyed scrub set with a scratch driver through `fetchJson`. Both a leading key and a mid-body key, for example `{"error": "x", "key": <key>}`, left `synthetic-` in the cause.
- Reach: the outer `ProviderError.message` is fixed text, and `scrubbedReason`/`failedListing` read only the outer message (`packages/inference/src/backends/wire/model-listing.ts:93-101`). The fragment reaches only a reader that walks the cause chain. One such reader is the pino `err` serializer: `logSerializers` (`packages/server/src/foundation/observability/logger.ts:26`) uses `pino.stdSerializers.err`, which folds cause messages into the logged message (pino-std-serializers 7.1.0 `lib/err.js:21`). On the reachability path the cause chain surfaces only in the microtask race described under "Claim 4". The same class applies to every keyed `fetchJson` consumer, because it is the shared door. `providerErrorFromHttp`'s cause rebuild (`packages/inference/src/backends/http/error-classify.ts:586`) has the same shape when an SDK parse error wraps a V8 `SyntaxError`. That path was not reproduced.
- Pre-existing. a76c7351d6 neither adds it nor widens it. Before the commit, the reachability reads kept the raw cause, which held the same 10 characters.
- Minimal fix: drop the parse error from `notJsonError`'s cause. The message already states the failure (status and "not JSON"). An alternative keeps a fixed-text cause. A general fix in `scrubbedError` would need fragment masking such as `secretSpellingTail`, which is larger than this needs.

### P3: the builder wiring is unproven

- Scenario: a later edit sets `secrets: NO_PROVIDER_SECRETS` at `packages/inference/src/backends/openai-compat/index.ts:57`. Then `tsc`, `sleep-read-scrub.test.ts` and the other five suites below all stay green, and the commit's fix is undone for the one path that can surface text.
- Minimal fix: drive the task wake through the backend factory, `createOpenAiCompatBackend(...).backend.embed` or `runChatTurn`, with the same echoing and cancelling injected fetch. Do not drive the prober alone. That still avoids the composed root's egress, which the lane rightly says cannot stage the race. The availability builder (`packages/inference/src/resolve/availability.ts:93`) needs no test. Its probe runs under a signal that never aborts (`reachability.ts:163`), every `ProviderError` maps to the `down` enum (`reachability.ts:96-99`), and only `SendAvailability`'s enum leaves `endpointVerdict` (`availability.ts:95-98`).

## Question 1: is the fix complete for reachability.ts

Every path in `packages/inference/src/backends/openai-compat/reachability.ts` that turns a reply or a transport error into text:

| Path | Text produced | Surfaces | Verdict |
| - | - | - | - |
| Sleep read, non-2xx (`:51-59` → `fetch-json.ts:116-130`) | `sleep probe: HTTP <status> — <refusal words>`, scrubbed by `target.secrets` (`safeErrorBody`, `refusalWords`) | Only as the `wakeAborted` cause when the task's signal is aborted at the catch (`:75-76`). Otherwise the error is discarded (`:81`). | Fixed by the commit |
| Model-list read (`:90`) | Same shape, `reachability probe` label | Never: `probeOnce` maps it to `down` (`:96-99`), and `wakeOnce`'s poll throws a cause-less `wakeAborted()` (`:209-211`) | Fixed. It never surfaced before either. |
| Wake POST (`:187-205`) | `answerAnyStatus` returns status and JSON with no prose (`fetch-json.ts:151-158`). A transport failure is `wake: transport failure`/`request aborted` with a `scrubbedCause` cause (`fetch-json.ts:146-149`). | `wakeAborted(refused.error)` (`:203-204`) | Fixed. No reply text exists on this path. |
| 2xx non-JSON on either read (`fetch-json.ts:106-110`) | `SyntaxError` cause quoting up to 10 body characters | As the cause chain above | P3 finding |
| Redirect (`fetch-json.ts:150-155`) | Origin only, scrubbed (`fetch-json.ts:70-80`) | As above | Clean |
| Body teardown (`capped-body.ts:69-77`) | The raw teardown error (abort reason, socket reset), never body text | Rethrown or caught | Clean. It carries no reply bytes. |
| `wakeBeforeSend`'s own refusal (`index.ts:64-69`) | `the server at <baseUrl> was asleep…` | tRPC message | Clean. The draft refuses userinfo, query and fragment in a base URL (`packages/contracts/src/inference/connection-draft.ts:56`). |

- Bearer: the key rides `authorization: Bearer <key>` (`fetch-json.ts:186-188`). `resolvedScrubSet` holds the secret, every secret-named header value and the credential-named `includeBody` leaves (`sanitize.ts:155-160`), and the shape sweep masks `Bearer …` (`secret-scrub.ts:69-73`).
- Query-string keys: no reachability URL carries a key. Every URL is the base URL plus a declared path (`reachability.ts:29-31`, `:90`), and the base URL can hold no query.
- tRPC: `classifyDomainError` stops at the outermost `ProviderError` (`packages/server/src/transport/trpc/error-mapping.ts:210`). The user sees `the wake was cancelled`, never the inner refusal. Before the fix, the inner key text was reachable only through a cause-walking reader such as the pino serializer.
- Stored health row: no reachability text is stored. The probe cache holds the `Reachability` enum (`reachability.ts:22-25`, `:165`), and `endpointVerdict` returns `endpoint-unreachable` or available.

## Question 2: does the test fail without the fix

Yes. The commit only changes which set reaches the same two `fetchJson` calls. So the parent's behaviour is the prober run with `secrets: NO_PROVIDER_SECRETS` in its target. A scratch driver ran the committed test's exact scenario both ways:

- Keyless set (parent behaviour): the chain is `the wake was cancelled` → `sleep probe: HTTP 401 — invalid api key synthetic-sleep-read-key`. The key is present, so `:62` fails.
- Connection set (commit): `… invalid api key █`. The key is absent.

The test asserts more than the user-visible surface. It checks that no message anywhere down the cause chain holds the key (`:59-62`), and its positive control requires the 401 refusal in the chain (`:61`), so the case cannot pass vacuously. The gap is the builder wiring (P3 above), not the assertion.

## Question 3: the other `NO_PROVIDER_SECRETS` uses

`ast-grep --pattern NO_PROVIDER_SECRETS` over `packages`: 10 matches in 5 files under `-l ts`, 0 under `-l tsx`. The scanned tree holds 4280 `.ts` and 1116 `.tsx` tracked files. `rg` gives the same set. The production uses:

| Site | Key sent? | Verdict |
| - | - | - |
| `packages/inference/src/catalog/readers/openrouter.ts:398-405` (catalog lists) | No: no `headers` | Correct. The public catalog is keyless. |
| `packages/inference/src/catalog/readers/openrouter.ts:503-510` (model upstreams) | No: no `headers` | Correct |
| `packages/inference/src/roles/catalog-warms.ts:147-158` (OpenRouter warm) | No: wraps the keyless reader above | Correct |
| `packages/inference/src/backends/openai-compat/server-refusals.ts:98-101` (`upstreamText`) | The turn carried a key, but this text is only regex-tested | Correct. `spelledServerRefusal` quotes only `match[0]` (`:139-147`), and every `words` pattern is a fixed phrase (`:64`, `:75`, `:92`), so no key text can match. This is the "diagnostic peel" `sanitize.ts:91-99` names. |

Every other keyed request site (`authHeaders(` at 20 call sites) passes `resolvedScrubSet` or a threaded `secrets`: `tokens.ts:86/117`, `listing.ts:133/263-290`, `endpoint-read.ts:26/77`, `document-upload.ts:131/181`, `diagnostics.ts:84/176`. `detect.ts:84-100` uses raw fetch and builds no text from the reply, and its caller scrubs the thrown reason with the target's set (`listing.ts:252`). No other prober sends a key under the keyless set.

## Claim 4: the composed root cancels before the refusal is worded

The claim is confirmed for any cancel that arrives as its own event. The composed root's provider fetch is `egress.configuredEndpointFetch` (`packages/server/src/entry/compose/services.ts:793`). It wraps every reply in `createOwnedResponseBody` (`packages/server/src/infra/network/egress.ts:1595`). On abort, that wrapper cancels the producer and errors the outward stream (`packages/server/src/infra/network/response-body.ts:104-106`, `:133-137`). `readCapped` then rethrows the teardown (`capped-body.ts:74-76`), and no message is built. A scratch driver ran the real undici fetch to a local 401-echo server through `createOwnedResponseBody`:

| Cancel lands | Keyless set | Connection set |
| - | - | - |
| After the headers, before the body | `wake was cancelled` → `This operation was aborted` | Same |
| Before the reply | `wake was cancelled` → `sleep probe: request aborted` → abort | Same |
| In a microtask queued as the body read ends | Leaks the key | Scrubbed (`█`) |

Qualification: once the body read completes, the path from building the refusal to `readsSleeping`'s `signal.aborted` check is all microtasks (`fetch-json.ts:116-130` → `reachability.ts:51-76`). A cancel fired from a timer, a socket or a request handler cannot land there. A cancel fired from another promise chain's continuation in the same turn can. That window is narrow, and in practice probably unreachable, but it is real. That is why the commit is right to scrub at the boundary instead of relying on cancel timing.

## Commands

| Command | Result |
| - | - |
| `pnpm test` on `sleep-read-scrub.test.ts`, `sleep-key.int.test.ts`, `wake-refused.int.test.ts`, `sleep-route-missing.int.test.ts`, `declared-path-origin.int.test.ts`, `send-availability-endpoint.int.test.ts` (lane worktree) | 6 files, 18 tests passed |
| Scratch driver `review-reach-probe.mts` (parent-behaviour and commit runs, plus the real-egress cancel table) | As in the tables above |
| Scratch driver `review-notjson-probe.mts` (keyed `fetchJson`, 2xx non-JSON) | `synthetic-` survives in the `SyntaxError` cause |
| `codegraph_callers createReachabilityProber` | `createOpenAiCompatBackend` (`index.ts:104`) and the new test |
| `codegraph_impact ReachabilityProbe` | `endpointVerdict`, `availabilityFold`, `resolve/index.ts` |
| `pnpm depcruise` (lane worktree) | No violations: 11345 modules, 76806 dependencies |

The lane's commit floor lists no `pnpm depcruise`, though the commit edits `.dependency-cruiser.ts`. The run above covers that gap.

## New board items

1. Title: "A not-JSON reply's cause quotes no key fragment". What: `notJsonError` in `packages/inference/src/backends/http/fetch-json.ts` keeps V8's `SyntaxError`, which quotes 10 body characters past the by-value scrub. Why: a 2xx body that echoes the key leaves a key prefix in any log line that walks the cause chain. Done: a keyed `fetchJson` read of a 200 non-JSON body that starts with the key leaves no key prefix down the cause chain. The test is red on the current source.
2. Title: "The task wake's sleep read scrubs with the connection's set, proven through the backend". What: drive `createOpenAiCompatBackend`'s woken task with the echoing, cancelling fetch. Why: `index.ts:57` can regress to `NO_PROVIDER_SECRETS` with every suite green. Done: that test goes red when `index.ts:57` passes `NO_PROVIDER_SECRETS`.
