# structC lane: 5250, 5251, 5252

Outcome: all three checks built and red-proven; one real defect class fixed (SDK success bodies uncapped), one stale table fixed (turn steps), two ambiguous evidence cites fixed. Commit `b6333d9697`.

## Survey

- 5250: `codegraph_explore` on TURN_STEP_TABLE / TURN_STEPS / TURN_RUNNER_FILES / calledNames; `codegraph_callers TURN_STEP_TABLE` (1: the step test). Full reads: inference-turn-steps.ts, its test, every task file (openai-compat embed/image-embed/rerank/images/tokens/model, google embed/images/model, local-light tasks/index, http fetch-json/capped-body, language-model fetch, contract/backend.ts, dispatch.ts). Task set derived from `TASK_METHOD`/`SOLE_METHOD` in `packages/inference/src/contract/backend.ts` and each backend's index wiring; tokenize from `createTokenLexicon`/`measureTokensFor` consumers (`roles/runtime-reads.ts`). wrapFetch change: `ast-grep run -p 'wrapFetch($$$)'` over packages/inference/src: ts 7 matches in 3 files (anthropic-messages/model.ts, google/model.ts, openai-compat/model.ts), tsx 0.
- 5251: `codegraph_callers staleCitations` (5 sites, all in the test). Full read of the cite test and the head of `tooling/src/eslint/cites.ts`. `grep -c cite:` over curated (284) and measured (30) rows; non-literal spellings found: identifier (`LOGPROB_PROBE_CITE`) and template expressions (google.ts `ALIAS_PRICE_CITE`).
- 5252: `codegraph_impact NARROWING_BUILD_FEATURES` (legacy-features.ts, embedding-generation/index.ts). Sweep for other frozen declarations: `grep -rn -i "frozen|never (edit|change)|do not edit"` over packages and tooling: only legacy-features declares minted tables. `git diff f5df5c8c10 HEAD -- legacy-features.ts` is empty: HEAD holds the minted content.

## Decisions

- A1: cells cite the function holding the call (`{ at }`), not `RUNS`, because local-light's three paths share `tasks.ts` (rerank's clamp would mask embed's). The test extends the existing `calledNames` with a same-file reachability walk from each path's entries (references, not only calls, so dispatch tables and callbacks count). Skips are checked against the reachable closure.
- SDK model factories (`embeddingModelFor`, `imageModelFor`, `languageModelFor`, `googleProviderFor`) count for capped body and task headers, because each builds its model over `wrapFetch`, which now bounds a JSON reply and sends the transport's headers.
- wrapFetch gate is the declared JSON content type, not "not an event stream": the Ollama native route hands wrapFetch raw NDJSON, which a non-event-stream gate would buffer whole. Same gate `ollama-native.ts` and `response-map.ts` already use.
- A2 includes `measured/` (same field, same explain view). Cites built from constants, `+` and templates are resolved; any other spelling throws (fail closed).
- A3 marker: `FROZEN[<constant>]: <why>` in a comment, modelled on `FLAG[...]`, documented in `.claude/rules/comments.md`. Digest = sha256 of the initializer's token stream (no trivia, quotes normalized, trailing commas dropped), so a reformat or comment is free and a value edit is not. Pins live in the test; marker and pin sets must match one-to-one. Both tables marked: the header says "Each table".

## Red evidence

- wrapFetch cap: with `boundedSuccess` removed from `packages/inference/src/backends/language-model/fetch.ts:262`, `reply-body-guard.test.ts` "a declared-JSON success body past the success bound..." failed (`expected null to be an instance of ProviderError`) and `task-paths.int.test.ts` "a text embed reply body past the success bound..." failed (SDK drained the body: `kind: 'unknown'`, "Invalid JSON response"). Stream control: gate forced to always read, "an event stream as long passes to the SDK unread" failed with the two torn-tap cases.
- A1: planted `clampToTokenBudget` -> `text.slice` in rerank.ts clampToWindow: "openai-compat-rerank answers clamp" failed (`clampToWindow calls none of ...`). Planted a `providerErrorOf` wrap in tokens.ts measureTokensFor: "openai-compat-tokenize answers providerErrorWrap" failed (`measureTokensFor calls providerErrorOf`). Deleted local-light-rerank's measuredCost cell: `pnpm typecheck tooling/tsconfig.json` exit 2, TS2741 "Property 'measuredCost' is missing". All plants removed.
- A2: planted `docs/law/google-gemini-api-surface-planted.md` in `measured/google.ts:14`: real-tree test failed naming `measured/google.ts:14 docs/law/google-gemini-api-surface-planted.md`. Removed.
- A3: planted `verbosityField: false` into NARROWING_BUILD_FEATURES.google (the sweep-train F1 edit): failed with "...#NARROWING_BUILD_FEATURES is frozen (stored fingerprints hash exactly these values; an edit re-indexes every library.), and its content moved: it hashes 76f1..., pinned f7e1...". Removed.

## Defects found and fixed

1. SDK task paths read success bodies to the AI SDK's own 2 GiB bound (`readResponseWithSizeLimit`), not `SUCCESS_BODY_LIMIT`. Fixed in `wrapFetch` (orchestrator-approved). Side effect, adjusted test: a torn declared-JSON success now fails the send with the tear (as a torn error body already did); the torn-tap capture cases now use an event-stream reply so the tap alone pulls.
2. `TURN_STEP_TABLE` was red on main since the hosted-turn choreography merge: `servedTierNote` became `servedTierWarnings`, and `finishedTurn` moved inside `openHostedTurn`. Helper lists updated; tooling tests are hand-run, so nothing caught it.
3. Two open-weights evidence cites named Hugging Face repo files as `huggingface.co/<repo> docs/<file>.md`, which reads as a dead repo path. Now full URLs (both verified live with webread).

## Skips (A1)

- tokenize: providerErrorWrap (lexicon drops the word with its reason; passage count falls back to the estimate in `wire-history.ts` turnPassageCounter), taskHeaders (native server route no router serves; authHeaders), clamp (counts text, runs no model), measuredCost (no model, no bill).
- image generation (openai-compat, google): clamp (an over-long prompt draws a fast refusal; a cut prompt draws another picture).
- local-light embed / image-embed / rerank: deadline (native call cannot be interrupted; abortableWait honours cancel), providerErrorWrap (atBoundary types worker faults), capped body and headers (in-process, no HTTP), measuredCost (unpriced via observeLocal); embed and image-embed clamp (lossless windows in model-cache encodeTextWindows).

## Commands

- `pnpm test:tools tests/tooling/inference-turn-steps.test.ts` 96 passed; `tests/tooling/doc/comment-path-citations.repo.int.test.ts` 22 passed; `tests/tooling/frozen-tables.repo.int.test.ts` 3 passed (post-commit, clean status).
- `pnpm test tests/inference`: 3176 passed, 3 failed (two torn-tap cases, fixed after; chat-request-witness timeout under load). Re-run of reply-body-guard, chat-request-witness, task-paths and both embedding identity suites: 118 passed.
- `pnpm test tests/inference/capability/sources/curated`: 31 passed.
- `pnpm typecheck tooling/tsconfig.json packages/inference/tsconfig.json packages/server/tsconfig.json tsconfig.node.json`: exit 0.
- `pnpm lint:eslint <9 touched files>`: exit 0. Biome scoped --write on touched files.
- Not run: whole-tree depcruise, lint:eslint:changed, unscoped suites (orchestrator's).

## Unrelated

- `tests/tooling/doc/ops/check.int.test.ts` red on main: `docs/law/literouter-api-surface.md:118` carries a date (last touched by f62087067a). Not this lane's.

## Second leg (commit c21059a535)

- `tests/tooling/inference-turn-steps.test.ts` added to lefthook repo-integrity.
- Google image embed: `runGoogleImageEmbed` ran `imageParts` (the image transform) before `embedInputs` opened its wrap. Red: new case in `tests/inference/backends/google/embed-call.int.test.ts` failed with the raw `Error: Input buffer contains unsupported image format`. Fixed by wrapping the entry; green with a positive control (a decodable image embeds).
- Why the table missed it: the cell cited `embedInputs`, a function that wraps only part of the path. The old rule asked only that the cited site is reached and calls the helper. New rule: `TASK_WHOLE_PATH_STEPS` (providerErrorWrap) requires every await and returned call an entry makes to sit in a try or `.catch` whose handler calls the helper, or in a same-file function that holds the step the same way. Against the unfixed code it failed google-image-embed (imageParts, two Promise.all awaits) and openai-compat-embed (`prepareRun`'s `Promise.resolve(model.maxEmbeddingsPerCall)` and `forEachConcurrent` outside a wrap). Both entries of the openai-compat text embed now wrap their whole body. That fix is structural: no reproducible untyped failure was found on that path. Cells now cite the entries.
- Checks: step test 96 passed; google suites plus openai-compat embed and task-path suites 156 passed; typecheck tooling, inference, tsconfig.node exit 0; eslint on touched files exit 0.

## Owed / flags

- `tests/tooling/inference-turn-steps.test.ts` is not in the lefthook repo-integrity set, which is why the turn table went stale unnoticed. Recommend adding it.
- Whole server and client suites were not run against the wrapFetch change; CI and the merge floor should run `tests/server` provider paths.
- google image-embed: `imageParts` runs outside `embedInputs`'s providerErrorOf wrap, so a normalizer failure there leaves untyped. Small; candidate board item.

## Third leg: review F2 and F3 (commit b6ddd3cd82)

- F2: `boundedSuccess` (language-model/fetch.ts) catches a failed body read. A ProviderError (the over-limit refusal) passes through, and so does a cut caused by the send's own signal (an abort or deadline). Any other cut becomes a ProviderError built from `classifyHttpStatus(res.status)` with `apiErrorStatus` set to the status and the message "reply was cut off after HTTP <status>". For a 2xx that classifies as unknown and final, and the cause is scrubbed.
  - Red before the fix: 3 unit cases (ECONNRESET, UND_ERR_SOCKET, a plain Error) failed as raw TypeError/Error. The executor.embed int case failed as server/retryable/no status/"Cannot connect".
  - The abort control went red with the signal check removed.
- F3: I chose the image-path exemption with a bounded reader. No vendor documents a per-reply byte ceiling, and Gemini 3 Pro Image is bounded only by 32,768 output tokens at 2,000 per 4K picture (ai.google.dev model page and the Vertex 3-pro-image page, read via websearch). Base64 size depends on content, not on the resolution tier, so a scaled formula would guess.
  - `IMAGE_REPLY_BODY_LIMIT = buffer.constants.MAX_STRING_LENGTH - 1 MiB`.
  - A per-task `TASK_REPLY_LIMIT` with `replyBodyLimitOf(api)`, threaded to `WrapFetchArgs.successLimit`, `FetchJsonArgs.successLimit` and the images-API `readSuccessBody` (which gained an optional limit param).
  - Tests: 4×24 MiB pictures pass on Google (new tests/inference/backends/google/image-reply-size.int.test.ts) and on the images API (task-paths). A body past the image bound is refused as server/final, read up to that bound and then cancelled.
  - All 4 tests were red with generateImage mapped to SUCCESS_BODY_LIMIT.
- Floor:
  - pnpm test on tests/inference/backends, plan and roles: 1612 passed.
  - test:tools inference-turn-steps: 96.
  - typecheck on inference, server and node: 0.
  - lint:eslint on the touched files: 0. It first flagged 4 `AbortSignal | null | undefined` params; I fixed those by passing the RequestInit instead.
  - biome: 0.
  - depcruise was not run (the brief forbids whole-tree runs).
