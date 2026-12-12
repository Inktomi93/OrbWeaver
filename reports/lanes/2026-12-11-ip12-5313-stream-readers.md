# ip12 leg 2: every server-side stream reader cancels its request (5313)

Base: main `12dd1cb16b` (fast-forwarded). One commit on `wt/agent-a85ede1656c9f3c44`.

## Survey

- `rg "getReader\(|releaseLock\("` over `packages/inference/src` and `packages/server/src` (2384 tracked src files): 10 stream sites, in `ollama-native.ts:411`, `response-body.ts:118,127,168`, `egress.ts:1091,1509,1530`, `zip.ts:397,407`, `import.ts:64`. Plus `releaseLock(db, …)` at `chat/engine.ts:2540,2544`, a DB lock function, not a stream; the rule does not match it (fixture "a lock function that is no stream's").
- `ast-grep '$R.getReader($$$)'` `-l ts` over inference, server and kit src: 5 hits (the 3 non-egress server/inference sites above plus `kit/bounded-read/index.ts:39` and `kit/png-card-chunk/index.ts:416`); `-l tsx`: 0 hits.
- `codegraph_explore` drainStream parseOpenAiSse sseFromNdjson reshapedStream; read `stream.ts`, `sse.ts`, `ollama-native.ts`, `response-map.ts`, `egress.ts` (openFetch, cappedChunks, createScopedEgress), `response-body.ts` (ownBranch) in the ranges named.

## A1: the one shared reader

`drainStream` and `parseOpenAiSse` already read with `for await`, which cancels the source on every early exit. That covers a consumer that pulls. It does not cover a transform that hands out a new stream: a generator's `return()` queues behind its pending `next()`, so a consumer's cancel while the body is quiet would never reach the body. The one home is `readableFrom(source, transform)` in `packages/inference/src/backends/http/stream-read.ts`: it holds the source's reader so its `cancel` settles a pending read at once, cancels the source when the transform throws, and cancels it at the transform's end. Exported through `#backends/http`.

## A2: the rule

`orb/no-unbounded-reply-read` (`tooling/src/eslint/inference-http.ts`) refuses a raw `getReader()` on a `ReadableStream` and a `releaseLock()` on a `ReadableStreamDefaultReader` or `ReadableStreamBYOBReader`, by the lib declaration the checker resolves the called member to (no name or text match). New options: `readerHomes: [{ path, reason }]` and `replyBodies` (server runs only the reader check). Homes in `eslint.config.ts`:

- `packages/inference/src/backends/http/stream-read.ts`: the shared reader.
- `packages/server/src/infra/network/egress.ts`, `packages/server/src/infra/network/response-body.ts`: an abort or a lifetime discard must cancel a reader with a read pending, which iteration cannot (orchestrator ruling).

Fixtures in `tests/tooling/eslint-inference-http.test.ts`: refused at an inference backend path and at a server path (a planted reader released in `finally`, 2 findings; a stream's reader; a default and a byte reader released; a byob reader; a computed `["getReader"]`); allowed in each of the three homes; passing controls (`for await`, `cancel()`, a `releaseLock` function, an object's own `getReader`/`releaseLock`). The existing "no reply read" passes now run in the shared reader's home, so a Request body's own reader is judged only by the reply-body check.

Red: `isRawReaderCall` forced false: 6 refused cases fail. Home match forced false: the 3 home cases and the 2 Request-body passes fail.

## A3: sseFromNdjson and reshapedStream on the helper

- `sseFromNdjson` (`ollama-native.ts`) is a generator over the body's chunks inside `readableFrom`; the over-limit line throws `ProviderError` from inside the generator.
- `reshapedStream` (`response-map.ts`) runs `parseOpenAiSse(chunks)` inside `readableFrom`; `parseOpenAiSse` now takes `AsyncIterable<Uint8Array>`.
- Test: `tests/inference/backends/openai-compat/reply-transform-cancel.test.ts` (entry: `fromOllamaChat`, `responseMapTranslation(...).translateResponse`; body scripted as a stream held open). Per translation: a refused line fails the reply with `ProviderError` and cancels the body; a consumer cancel while a body read is pending cancels the body and the pending read settles.
- Red before the change: the Ollama refused-line case. Green before the change, reported honestly: the reshape refused-line case (leg 1's `for await` in `parseOpenAiSse` already cancelled) and both consumer-cancel cases (Ollama's `cancel` called `reader.cancel`; reshape's `source.return()` reached the body through the platform iterator in this scripted shape). The review's "`reshapeEvent` throws" path has no throw site for a parsed event; I found none to script.
- Helper red: removing the cancel in `pull`'s catch fails both refused-line cases; removing it in `cancel` fails both consumer-cancel cases.

## A4: review P3-1, fold throws

`tests/inference/backends/language-model/stream-error-parts.test.ts` "a fold that throws cancels the parts stream it was draining" (entry: `drainStream`). Red with `drainStream` on `getReader`/`releaseLock`: `expected false to be true` on the cancel line.

## Server sites moved off raw readers

- `zip.ts`: `toAsyncIterable` deleted; `bufferCapped` iterates the source with `for await`.
- `import.ts` `stageCapped`: `for await` with `break` past the cap; the loop exit cancels the upload.

## Egress homes keep their promise

- Abort with a pending read, `response-body.ts`: `tests/server/infra/network/response-body.test.ts` "a pending read cannot settle ownership before upstream cancellation finishes", and `tests/server/infra/network/scoped-endpoint-admission.test.ts` "caller abort after forced GC=%s cancels the locked physical response and closes its unfinished socket".
- Discard, `response-body.ts`: `response-body.test.ts` "shutdown starts every requested clone cancellation before joining their held physical upstream".
- `egress.ts` `cappedChunks` (the owned byte reader of `safeFetch`): no test held a read pending at abort or discard. Added to `tests/server/infra/network/egress-public-policy.int.test.ts` (entry: `root.app.egress.safeFetch` on the composed harness): "a caller abort while the owned byte reader waits on a read cancels the public body" and "disposing the root while the owned byte reader waits on a read cancels the public body". Red with `discard`'s `held.cancel()` removed: both fail (`TypeError: Invalid state: Releasing reader` instead of the abort), and the existing maxBytes case times out. No egress code changed.

## A5: count

`pnpm lint:eslint packages/inference/src packages/server/src`, rule `orb/no-unbounded-reply-read`: before 4 (`ollama-native.ts:411`, `import.ts:64`, `zip.ts:397`, `zip.ts:407`); after 0 (2338 files linted, 0 messages of any rule).

## Checks

- `pnpm typecheck packages/inference/tsconfig.json packages/server/tsconfig.json tooling/tsconfig.json tsconfig.node.json`: pass.
- `pnpm test tests/inference`: 3282 passed, 1 failed: `tests/inference/backends/local-light/model-cache-kernel.int.test.ts:430` poll timeout plus a worker-closed unhandled rejection, under load. Rerun alone: 23/23 pass. The file runs no code this leg touched.
- After the last edits: `pnpm test tests/inference/backends/http tests/inference/backends/openai-compat`: 555 passed; with `language-model`: 644 passed.
- `pnpm test tests/server/infra/storage tests/server/infra/network tests/server/entry/http/{bundle-body-limit.disk.int,bundle-body-limit.int,portability-routes.int,import-tree-batches.int}.test.ts`: 144 passed (20 files).
- `pnpm test:tools tests/tooling/eslint-inference-http.test.ts`: 81 passed.
- `pnpm lint:eslint:changed`: 14 files, 0 problems.
- `pnpm exec biome check <changed paths> --diagnostic-level=error`: clean.
- Not run (orchestrator's): `pnpm depcruise` (no import edges changed beyond `#backends/http` inside inference), whole-tree ESLint parts.

## Late fix

The helper first swallowed a rejecting cancel in its throw path, which `orb/no-blind-catch` refused. Now it skips the cancel only when the source's own read failed (the source is already errored, and its cancel would replace the transform's reading of that failure), and lets a failing cancel of a healthy source surface. Pinned by `tests/inference/backends/http/stream-read.test.ts` (entry: `readableFrom`); red with the guard removed: `expected Error: socket reset to be an instance of TornReply`.

## Done line, clause by clause

- "A planted raw reader with a release-only exit fails the rule": `eslint-inference-http.test.ts` "a planted reader released on every exit outside the reader homes is refused".
- "the rule runs at zero": A5 count above.
- "the shared helper's cancel-on-throw is pinned by a test": `reply-transform-cancel.test.ts` refused-line cases (red with the catch's cancel removed) and `stream-error-parts.test.ts` fold-throw case for `drainStream`.

## Draft items (leg 2)

1. Kit and client raw readers were outside the rule's scope. Closed in leg 3 below; nothing left to file.

# Leg 3: the shared reader moves to kit; the rule covers kit and client

Merged main (`a40800bf7c`) into the branch first (`f2a87493c1`).

## Survey

- `rg "getReader\(|releaseLock\("` over `packages/kit/src` and `packages/client/src`: `kit/bounded-read/index.ts:39,51`, `kit/png-card-chunk/index.ts:416`, `client/data/bus/post-event-source.ts:275,317`. `rg bounded-read|readBounded` over packages, tests, tooling and configs: 5 importers or citers (`capped-body.ts`, `model-cache.ts`, `drain-bound.test.ts`, `eslint.config.ts` comment, the rule's message). After the move, `rg bounded-read|readableFrom` across the tracked tree outside `reports/` returns nothing.
- Kit compiles with lib `es2025` only (`tsconfig.base.json`); `platform-iso.d.ts` declares only `URL`. So kit cannot name a platform `ReadableStream`, and its readers were local interfaces the lib-based rule could not see.
- `eslint-plugin-react-web-api` rules turned on in `eslint.config.ts`: `no-leaked-event-listener`, `-fetch`, `-intersection-observer`, `-interval`, `-resize-observer`, `-timeout`. None judges a stream reader, so nothing is enforced twice.

## A1: the shared reader in kit (orchestrator approved the design)

`packages/kit/src/stream-read/index.ts` (renamed from `bounded-read`; export `@orb/kit/stream-read`) is the one home of kit's WHATWG stream slice (`ItemSource`, `ItemReader`, `ItemController`, `ReadingSource`) and of every raw read:
- `readingSource(source, transform)`: the leg-2 helper as an underlying source; callers build the stream in their own world (`new ReadableStream<Uint8Array>(readingSource(...))` in `ollama-native.ts` and `response-map.ts`). No platform constructor and no cast in kit. Inference's `stream-read.ts` is deleted.
- `itemsOf(source)`: a reader-loop iteration (Safari cannot iterate a ReadableStream) that cancels the source on every exit it leaves unread and hands the lock back once settled.
- `readBounded` is now `for await` over `itemsOf`, so a `take` that throws cancels the source. Its contract (a throw is carried as `tearDown`) is unchanged.
- Type note: a platform stream's overloaded `getReader` (the BYOB overload) defeats inference of `T`, so callers over a platform stream name `T` (`readingSource<Uint8Array, Uint8Array>`). Documented on `ItemSource`.

Tests (entry: the kit door):
- `tests/kit/stream-read/drain-bound.test.ts` "a take that throws cancels the stream it was draining and is carried as the tear-down". Red on main's `bounded-read`: `expected false to be true` on the cancel line.
- `tests/kit/stream-read/reading-source.test.ts`: the source-failure case moved from inference (proven red in leg 2 with the guard removed); a `break` out of `itemsOf` cancels the source and unlocks it.

## A2: the rule covers kit and client

- Kit: a new `readerShapes` option names the shape home and the exported types whose methods read raw (`ItemSource.getReader`, `ItemReader.releaseLock`). The rule resolves those declarations from the home module instead of the lib. Per the orchestrator's ruling, it also refuses an interface or type literal outside the reader homes that declares its own `getReader`, or a `releaseLock` beside a `read`. An inherited member does not count, so an interface extending `ItemSource` passes.
- Client: lib declarations, with one declared home: `packages/client/src/data/bus/post-event-source.ts`, reason "an abort or a lifetime discard must cancel a reader with a read pending, which iteration cannot". Its `finally` cancels and releases on every exit.
- Inference no longer has a home.
- Fixtures (`tests/tooling/eslint-inference-http.test.ts`): refused at an inference, a server and a client path; allowed in egress, response-body and post-event-source; in kit, refused: a planted release-only reader (2), a shared source's reader, a shared reader released, a source shape as an interface, as a type literal, and a reader shape beside its read; allowed: the home reading raw and declaring the shapes; passing controls: `itemsOf`, a lock shape with no `read`, an interface extending `ItemSource`.
- Red: shape check off fails the 3 declaration cases; home-module resolution off fails the 3 kit call cases; home match off fails the 4 home cases.
- `png-card-chunk` inflate now iterates `itemsOf(stream.readable)`, and its readable side is typed `ItemSource<Uint8Array>`. No red: the old loop ended only on done or on an errored stream, so it had no exit that left the source unread (as stated to the orchestrator). `tests/kit/png-card-chunk` passes.
- Post-event-source's promise: `tests/client/data/bus/post-event-source.dom.test.ts` already had "a stream idle past the inactivity deadline is cancelled and retried..." (a deadline abort with a read pending) and "unsubscribe suppresses a queued late frame and releases the response reader". I added "unsubscribe while the response reader waits on an idle body cancels the body and releases the reader". Red with the `finally`'s `reader.cancel()` removed: all three fail (`expected +0 to be 1`).

## A3: counts

- Before:
  - client 2, measured with the rule and no home (`post-event-source.ts:275,317`).
  - kit: a probe copy of main's files was refused by the guard, so this is by the rule's definitions: 3 shape declarations (`bounded-read`'s `ByteSource` and `ByteChunkReader`, png's `readable` type literal), covering kit's 3 raw calls.
  - inference and server: 0 since leg 2.
- After: 0 in all four. `pnpm lint:eslint packages/kit/src packages/inference/src` (382 files), `packages/server/src` (2049), `packages/client/src` (2082), 0 messages of any rule.

## Checks (leg 3)

- `pnpm typecheck packages/kit packages/inference packages/client packages/server tooling tsconfig.node.json`: pass.
- `pnpm test tests/kit/stream-read tests/kit/png-card-chunk tests/client/data/bus/post-event-source.dom.test.ts`: 22 passed.
- `pnpm test tests/inference`: 3283 passed, 0 failed.
- `pnpm test:tools tests/tooling/eslint-inference-http.test.ts`: 91 passed.
- `CT_PORT=3917 pnpm test:ct tests/client/data/bus/room-failed-notice.ct.tsx`: 5 passed. This is the only CT under `tests/client/data/bus`.
- `pnpm lint:eslint:changed`: 19 files, 0 problems. Scoped Biome: clean after `--write`, which made import-order and format fixes only.
- Not run, and owed by the orchestrator: `pnpm depcruise` (kit's export map changed from `./bounded-read` to `./stream-read`), whole-tree ESLint parts, knip.

# The red on main: commit-fence-races (Refs: 5294)

- Bisect, in a scratch worktree (since removed) at each commit:
  - `cda0d3e2c9^` (173ac9d1ae): "a physical provider error named AbortError remains a fault when the actual turn signal is live" passes.
  - `cda0d3e2c9`: fails at `commit-fence-races.int.test.ts:171`, `expected true to be false`.
  - So the red comes from the 5294 change I made in leg 1.
- What the test observes: `request.signal` at the scripted provider boundary. That is the request's own signal (the attempt's `IdleAbort`), not the turn's. Since 5294, `attempt` aborts it with the fault on a failing exit, by design. The turn's signal stays live: the engine still answers `turnAborted{reason:"error"}`, which the test asserts.
- So the observable was stale, not a leak. The case now asserts:
  - the request was live when the provider failed (`abortedAtFault === false`);
  - its abort reason is the fault itself. A turn cancel would have aborted it first, with the turn's flattened reason.
- Red proofs, each against package source:
  - `abortReasonFor` (`engine.ts`) counts a provider error of kind `aborted` as `"user"`: the case fails at `expect(result.status).toBe("rejected")`. This is the classification break.
  - `attempt` aborts with any other reason: the case fails at `expect(observed.reason).toBe(failure)`.
- Finding:
  - Planting the name belt the engine comment warns about (`failure.name === "AbortError"` → `"user"`) does NOT turn the case red. By the time the error reaches the engine, the provider error's cause is rebuilt with name `Error`, so the name is already gone. The engine's guard against "a name is never proof" is now also held by the inference layer's cause rebuild.
  - The inference classifier (`classifyTransportName`, `error-classify.ts:206`) gives this fault kind `aborted`. The engine ignores kind, which is why the case stays green.
  - No board item: the behavior is correct. Noted in case someone ever makes the engine read `kind`.
- Commit `df42bbe4ae`, `Refs: 5294`.

# 5313 review fixes (reports/code-reviewer/2026-12-11-ip12-5313-review.md)

- P2-1: the raw-reader half of the rule moved into its own module, `tooling/src/eslint/raw-stream-reader.ts`, and now judges the declaration, not one way of calling it:
  - every member reference that resolves to a raw-reader method, plus destructured method keys (`ObjectPattern > Property`, through the pattern's type);
  - every value reference to `ReadableStreamDefaultReader` or `ReadableStreamBYOBReader`. That is an identifier resolving to the lib global with a construct signature (a type position has none), plus `globalThis.X` through the member check.
  - In kit and contracts (shapes mode): a declared `getReader` member, and a declared `releaseLock` member whose outermost declared type also has `read`, on interfaces, type literals, intersections, aliases, inherited reads, classes and object literals.
  - The reply-body check claims the node it reports, so a reply-body drain is still one finding.
  - Fixtures added: 8 lib, 5 kit, 1 type-position control.
  - Mutations, each turning its cases red:
    - call-only member: 3 failures;
    - no destructure: 3;
    - no constructor: 3;
    - no class or object members: 2;
    - no outer container: 1, the intersection case.
  - Suite: 105 passed.
- P3-1: the role-meaning comment sits beside `ROLE_MEANING_HOME` again. The stream homes block moved above it and now carries its own comment.
- P3-2: `zip.int.test.ts` "a streamed archive past the total cap is refused at the cap and its stream is cancelled, never read on". It is red with the release-only read the reviewer planted as mutation F (`values({ preventCancel: true })`), at `expect(cancelled).toBe(true)`.
- P3-3: the rule runs on `packages/*/src/**`. kit and contracts run in shapes mode, and inference also checks reply bodies; the homes are one list, `STREAM_READER_HOMES`. A shapes home outside a program (contracts that never import it) now leaves nothing to match instead of throwing, because no file in that program can reach its declarations. Count over all packages after: 0 messages over 5417 files (kit, contracts and inference 655; server 2049; client 2082; ui, db, default-content, plugin-toolchain, showcase-plugins and workbench 631).
- Suspicion closed: `readingSource.cancel` now also awaits `output.return()`, so a transform's `finally` runs when the consumer cancels between pulls. `reading-source.test.ts` "a consumer's cancel between pulls closes the transform as well as the source" was red first (`closed` false).
- Leg-3 stray: a reviewer's mutation-F edit to `zip.ts` was briefly present in my worktree, and it was gone again before I touched anything. Nothing of it is committed.
- Checks:
  - `pnpm typecheck` on kit, tooling and `tsconfig.node.json`: pass.
  - `pnpm test` on kit stream-read, png, openai-compat, zip and post-event-source: 484 passed.
  - `test:tools`: 105 passed.
  - `lint:eslint:changed`: 22 files, 0 problems.
  - Scoped Biome: clean.

# Leg 6: merge of main at 509337da50 (sl13 and rp16)

Merge commit `ec1df8e7d5`; the branch is 7 commits ahead of main and 0 behind.

## Conflicts and how each was resolved

- `capped-body.ts`: kept main's `ScrubbedText`, `ownText` and the moved `#src/contract` sanitize imports, plus my `readBounded` import from `@orb/kit/stream-read`.
- `ollama-native.ts`: kept my `readingSource` body for `sseFromNdjson`, now taking `label: ScrubbedText`. Its over-limit `ProviderError` message is built with `ownText`, as sl13 does everywhere else.
- `eslint-inference-http.test.ts`: kept my reader-home constants, with main's new `SANITIZE` path (`packages/inference/src/contract/sanitize.ts`).

## Follow-on fix in the merge

- sl13 types `drainStream`'s label as `ScrubbedText` and adds `secrets`. My fold-throw case in `stream-error-parts.test.ts` now passes `ownText` and `NO_PROVIDER_SECRETS`.
- Vitest had run it green either way; `pnpm typecheck` caught it.

## Raw-reader survey after the merge

`rg "getReader(|releaseLock("` over `packages` finds no new raw reader outside the homes. The only other hits are chat's DB `releaseLock`.

## Checks

- `pnpm typecheck` on kit, inference, server, tooling and `tsconfig.node.json`: pass, after the fix above.
- `pnpm test tests/kit/stream-read tests/inference/backends tests/server/domain/chat/persistence/commit-fence-races.int.test.ts`: 1274 passed (147 files). That run predates the one-line test type fix, which I reran alone: 12 passed.
- `pnpm test:tools tests/tooling/eslint-inference-http.test.ts`: 105 passed.
- `pnpm lint:eslint:changed`: 0 problems over 330 files changed against main before the merge commit.
- `pnpm depcruise`: no violations (11475 modules).
- `pnpm knip`: clean.
- `pnpm knip:prod`: clean.

# Leg 5: depcruise and knip on the combined tree (Refs: 5313)

## 1. depcruise: reply-transform-cancel reached past the public surface

- I rebuilt the cases through the public door: `runChatTurn` on an Ollama row and on a custom row with a response map, with a held body scripted at the provider fetch, as `ollama-native-wire` and `reply-reshape` do. All four passed.
- They could not fail when the subject broke. I removed `readingSource`'s cancel on a throwing pull, then its cancel on a consumer cancel; all four stayed green both times. Through the door the body has two more cancel paths:
  - the failed-turn abort (5294) aborts the request signal on a refused line;
  - the turn's abort reaches the server egress's owned response body (`response-body.ts`), which cancels the physical body on abort.
- So no door isolates the reader's own cancel. That is defense in depth, not a gap. I deleted the test instead of keeping decoration.
- The helper's contract is now pinned at its own public door, `@orb/kit/stream-read`, in `tests/kit/stream-read/reading-source.test.ts`:
  - "a transform that throws on a healthy source cancels the source with its error, and the consumer sees that error". Red with the pull catch's cancel removed.
  - "a consumer's cancel while a read is pending cancels the source and settles the pending read". Red with the consumer-cancel's `reader.cancel` removed; the run hangs to its timeout. The between-pulls case fails under the same mutation.
- `orb/no-unbounded-reply-read` keeps the two routes on the helper: a raw reader in `ollama-native.ts` or `response-map.ts` is refused.

## 2. knip: ItemReader and ItemController were exported with no importer

- Neither is exported any more.
- The rule's `readerShapes` option is now `{ path, source }`. The rule resolves `getReader` on the exported `ItemSource`, then `releaseLock` on each `getReader` signature's return type through the checker. The config names only `ItemSource`, which has importers (`png-card-chunk`).
- Red: skipping the return-type walk fails the two kit `releaseLock` fixtures.
- The rule test's kit prelude reaches the reader type as `ReturnType<ItemSource<T>["getReader"]>`.

## Checks

- `pnpm typecheck` on kit, inference, tooling and `tsconfig.node.json`: pass.
- `pnpm test tests/kit/stream-read`: 9 passed.
- `pnpm test:tools tests/tooling/eslint-inference-http.test.ts`: 105 passed.
- `pnpm depcruise`: no violations (11465 modules).
- `pnpm knip`: clean.
- `pnpm lint:eslint` on kit, contracts and inference src: 0 messages over 655 files.
- `pnpm lint:eslint:changed`: 21 files, 0 problems.
- Scoped Biome: clean.
