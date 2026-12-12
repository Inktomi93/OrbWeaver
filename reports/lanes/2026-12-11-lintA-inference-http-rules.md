# lintA: inference HTTP lint rules (5244, 5245, 5246)

Commits: 8ee93adc5d (rules, head-download cap, wake through the door), a76c7351d6 (reachability scrub set, on its own for security review), 36ac8a07cd (security-review follow-up: not-JSON cause dropped, wake scrub set pinned at the backend).

## Survey

- 5244: ast-grep `$R.text()|json()|arrayBuffer()|blob()` with `-l ts` and `-l tsx` over packages/inference/src (284 tracked files). 1 hit: local-light/model-cache.ts:433 `res.arrayBuffer()`. Second method: rg `\.(text|json|arrayBuffer|blob|bytes|formData)\(` found the same single hit. Codegraph: callers of readCapped (13), impact of readRepoFile (4 symbols, all in model-cache).
- 5245: ast-grep `fetch($$$)` (ts + tsx) found 1 hit, catalog/mirror.ts:162, which is a parameter named fetch and outside backends. rg over `\bfetch\b|fetchImpl` in backends outside http listed every injected-fetch site. The one direct send was openai-compat/reachability.ts:198, the wake POST. Codegraph: callers of createReachabilityProber (openai-compat/index.ts:102). The global fetch is already refused tree-wide in inference by orb/no-raw-egress (tooling/src/eslint/ambient.ts rawEgressRule).
- 5246: ast-grep `sanitizeApiError(redactSecretsFromText($$$))` found 0. ast-grep `new Error($$$)` found 14 hits; none is a scrubbed-text cause outside sanitize.ts. rg `\bcause\b\s*[:=]` listed every cause site; none is rebuilt from text. Commit 5722145bea had already removed the real shapes: `cause: new Error(safe)`, `new Error(lease.safeErrorMessage(err))` in a log field, and `new Error(scrubbedText(..))`. The rule encodes those shapes.

## Rules

All three are registered in the orb plugin (tooling/src/eslint/index.ts). They sit in one config block beside the inference route-identity blocks in eslint.config.ts.

1. `orb/no-unbounded-reply-read` (custom, typed). Selector `CallExpression > MemberExpression.callee` with a static name in {text, json, arrayBuffer, blob, bytes, formData}. It reports when the receiver's type (any union part, with any, unknown and never excluded) is assignable to the global `Response`, resolved with `checker.resolveName`. It is typed because a selector cannot tell a Response from a Blob, a Request or an SDK reply; the rule test admits all three. Files: packages/inference/src/**. Home: backends/http/capped-body.ts. The item names that file; the brief allowed all of backends/http/, but no other http file needs the home.
2. `orb/no-raw-injected-fetch` (custom, typed). Files: backends/** outside backends/http/. It refuses any call whose callee is mutually assignable with the global `typeof fetch` and answers a Response, whatever its name (deps.fetch, inner, post). Admitted: a call inside a function that is itself such a fetch, i.e. a decorator under the door or an SDK (wrapFetch, observingFetch, ollamaNativeFetch). Assignability had to run both ways: one-way assignability admitted a zero-argument thunk as a decorator, and the rule test's thunk case caught that. Ruling: a fetchImpl handed to a vendor SDK is allowed. It is not a call; the SDK is the door on that path, and the fetch it gets is wrapFetch's (host pin, capped scrubbed error body, capture). Known gap: transformers.js's `env.fetch` is typed `(input: string | URL, init?: any) => Promise<any>`, which is not a fetch type, so its calls are not seen. That site's body read is now bounded and judged by rule 1.
3. `orb/no-hand-built-scrub` (selectors through the house `restrictionRule`). A native `no-restricted-syntax` block would replace the inference block's SERVER_SYNTAX/CLOCK_SYNTAX list (eslint.config.ts `restrictedSyntax` blocks), so it is not used. Selectors:
   - `CallExpression[callee.name='sanitizeApiError'] > CallExpression.arguments[callee.name='redactSecretsFromText']`
   - `Property[key.name='cause'] > NewExpression.value[callee.name=/^(Error|TypeError|RangeError|ReferenceError|SyntaxError|EvalError|URIError)$/]`
   - `Property[key.name='cause'] > CallExpression.value[callee.name=/^(scrubbedText|sanitizeApiError|redactSecretsFromText)$/]`
   - `NewExpression[callee.name=<built-in errors>] > CallExpression.arguments:first-child:matches([callee.name=<scrub calls>], [callee.property.name='safeErrorMessage'])`

   Home: backends/http/sanitize.ts. Limit: a scrubbed string held in a variable and then passed to `new Error(x)` is not seen; a selector cannot follow it.

## Sites changed

- packages/inference/src/backends/local-light/model-cache.ts:403-432: new `readHeadFileBody`, called at :464 in place of `res.arrayBuffer()`. A head file past `HEAD_FILE_LIMIT_BYTES` (64 MiB, packages/inference/src/backends/local-light/local-light-copy.ts:17) is refused by name and never cached. The reader is local to the worker module, not in http/capped-body.ts, because policy `local-light-worker-no-door` bars the worker graph from every index.ts, and capped-body imports `#contract`. This is the one byte-bounded reader in the package. A test-reach row was updated for the constant (.dependency-cruiser.ts, local-light-copy row).
- packages/inference/src/backends/openai-compat/reachability.ts:~185-205: the wake POST goes through fetchJson with `answerAnyStatus`, so it keeps the host pin, drains the reply capped and gets the door's transport error. transportError lost its last outside caller: it is un-exported in http/fetch-json.ts and dropped from http/index.ts.
- Commit 2: ProbeTarget (openai-compat/contract.ts) and the ReachabilityProbe args (contract/runtime.ts) carry `secrets: ProviderScrubSet`, built with resolvedScrubSet in openai-compat/index.ts wakeBeforeSend and resolve/availability.ts endpointVerdict. readJson and the wake pass it instead of NO_PROVIDER_SECRETS. A test-reach row for reachability.ts was added in .dependency-cruiser.ts.

## Red-first evidence

- tests/inference/backends/local-light/head-download-cap.int.test.ts. Against HEAD model-cache.ts (the arrayBuffer read), the over-bound case failed: it got `1_Pooling/config.json is malformed`, not the download-bound refusal. The at-bound positive control passed both ways and caches the file.
- tests/tooling/eslint-inference-http.test.ts has 31 cases. With hand plants in tooling/src/eslint/inference-http.ts (empty read-method set, decorator test inverted, every scrub selector replaced with `Program > Never`), all 13 refused-read and refused-send cases and all 6 refused-scrub cases fail. The passing cases are each rule's admitted shapes and homes.
- The rules on real code: linting HEAD's model-cache.ts and reachability.ts reports orb/no-unbounded-reply-read at 433:38 and orb/no-raw-injected-fetch at 197:27. Linting 5722145bea^'s agent-sdk/catalog.ts reports orb/no-hand-built-scrub at 68:63 (`cause: new Error(safe)`) and 101:33 (`new Error(lease.safeErrorMessage(err))`).
- (Superseded in 36ac8a07cd, see below.) tests/inference/backends/openai-compat/sleep-read-scrub.test.ts. With NO_PROVIDER_SECRETS restored in reachability.ts, the chain held `sleep probe: HTTP 401 — invalid api key synthetic-sleep-read-key`. With the fix it holds no copy, and its positive control (the HTTP 401 refusal is in the chain) holds.
- (Retracted in 36ac8a07cd: a composed-root form works when the cancel waits for the end of the body.) The composed-root form of the echo test was tried three ways. Aborting in the transport, aborting after the body closes, and aborting on a headers read each ended as the egress's "This operation was aborted" before the refusal was worded (packages/server/src/infra/network/response-body.ts cancels the owned branch on abort). So the suite drives the prober with its injected fetch.
- The wake reroute has no red test. The request is the same (method, headers, redirect manual, deadline). The changes are that the reply body is now drained capped instead of left unread, and a transport cause is scrubbed under the connection set. Covered by wake-refused, sleep-key and sleep-route-missing (green).

## Commands

- `pnpm test:tools tests/tooling/eslint-inference-http.test.ts`: 31 passed.
- `pnpm test:tools` eslint-rule-scope, eslint-policy-configuration, eslint-tests-coverage, eslint-config-file-lists: passed. eslint-policy-configuration timed out once under the parallel run and passed alone (22/22).
- `pnpm test tests/inference` (after commit 1): 302 files passed, 12 skipped.
- `pnpm test tests/inference tests/server/domain/connection tests/server/domain/chat/verbs/send-availability-endpoint.int.test.ts` (after commit 2): 344 files passed, 13 skipped, 3370 tests.
- `pnpm typecheck packages/inference/tsconfig.json tsconfig.node.json`: 0 errors.
- `pnpm lint:eslint packages/inference/src`: 0 problems. `pnpm lint:eslint:changed`: exit 0, 16 files.
- Biome via the commit hooks: passed.

## Owed to the orchestrator

- Whole-tree `pnpm depcruise`. This lane added `#backends/http` imports in resolve/availability.ts (resolve sits above backends) and two test-reach rows.
- knip. transportError was un-exported, HEAD_FILE_LIMIT_BYTES is new, and HAND_BUILT_SCRUB_RESTRICTIONS is a new export.
- Merge with 5247 (eslint.config.ts and tooling/src/eslint/index.ts); my hunks are one config block and three index lines.

## Security-review follow-up (36ac8a07cd)

- packages/inference/src/backends/http/fetch-json.ts parseJson/notJsonError: a 2xx body that is not JSON no longer keeps V8's SyntaxError as the cause. That error's message quotes the body's first characters, which can be a key prefix the by-value scrub cannot match. The body is now read through parseJsonText, and the typed refusal carries no cause. Red: the new case in tests/inference/backends/http/fetch-json-failure.test.ts held `Unexpected token 's', "synthetic-"... is not valid JSON`. The reviewer's driver (scratchpad review-notjson-probe.mts) now prints only the typed ProviderError for both bodies.
- tests/inference/backends/openai-compat/sleep-read-scrub.int.test.ts replaces the direct-prober suite and its test-reach row. It drives the sleep read through the composed root and the executor's rerank, so it runs wakeBeforeSend in openai-compat/index.ts. The engine's 401 echoes the key, and its header read after the whole body cancels the task. Red twice: with NO_PROVIDER_SECRETS at index.ts, and with it in reachability readJson; both times the chain held `sleep probe: HTTP 401 — invalid api key synthetic-runtime-fixture-key`. My earlier claim that the composed root could not stage this was wrong. The earlier attempts cancelled before the egress's owned body branch had released.
- Same class, left (openai-compat is the 4044 lane's area; each needs its own red test):
  - openai-compat/response-map.ts:187 `notJsonError(label, cause)` keeps the raw SyntaxError of a declared-JSON reply body.
  - openai-compat/ollama-native.ts:399 does the same for a native line that is not JSON.
  - backends/http/sse.ts:43 puts `truncateSsePayload(payload)` in an Error message with the SyntaxError as its cause.
  - ollama-native.ts:86 does the same for replayed tool-call arguments. That text is our own history, so the risk is low.

  Proposed board item. Title: "Upstream parse failures keep no quoting SyntaxError". What: drop the parse-error cause, or quote nothing of the body, at the four sites. Why: a quoted prefix of the body can be a cut credential the scrub cannot match. Done: each site has an echo test with a long key at the body's start.
- Floor after the follow-up: tests/inference plus tests/server/domain/connection plus send-availability-endpoint: 344 files, 3371 tests passed. Typecheck of inference and node: 0. lint:eslint:changed: exit 0, 17 files.
