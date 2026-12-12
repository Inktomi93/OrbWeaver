# if11: inference-flow 5289 and 5287

Commit `efe58d023c` on `wt/agent-a792bc53ad2ead79a` (base `5ce0ca2f5c`), with `Closes: 5287` and `Closes: 5289`. Main gained one board-only commit (`ff63011aab`) since the base; no overlap.

## Survey

| Item | codegraph | ast-grep (scanned ts=8954, tsx=2490; tsx hits 0 for every pattern) |
| - | - | - |
| A1 plugin | `codegraph_explore` createUserRuntimeDirs, spawnPlugin, AGENT_SDK_PLUGIN_FILES, user-runtime-dir.ts, runtime-plugin.ts; `codegraph_impact createUserRuntimeDirs` (20 symbols: services.ts createServices, lifecycle boot, seed tooling, the harness) | `$X.spawnPlugin()` 2 production sites (`services.ts:814`, `translate.ts:54`) plus the new suite |
| A1 cache-check | `codegraph_impact raiseTurnCap` (runCacheCheck, cli main); `codegraph_callers ProbeRows` (9, all in run.ts/drive.ts); `codegraph_callers bootStage` (runCacheCheck, stage.int.test); `codegraph_callers withDirLock` (3 production: artifacts.ts, stage-marker.ts, session-registry.ts, plus dir-lock.int.test) | `withDirLock($$$)` 3 production + 8 test; `bootStage($$$)` 1 production caller (snap's `stage.ts:313` is a different local); `new ProbeRows()` now 1 (drive.ts ProbeRun.open) |
| A2 | `codegraph_callers buildSeedFrames` (store.ts x3, session-seed-fold test); `codegraph_callers turnStore` (runner.ts turnSessionStore, lineage test) | `buildSeedFrames($$$)` 3 production + 1 test; `$X.turnStore($$$)` 1 production + 1 test |

Read whole: user-runtime-dir.ts, runtime-plugin.ts, storage contract.ts, run.ts, stage.ts (cache-check), dir-lock.ts, store.ts, frames.ts, runtime-host-context.int.test.ts, session-cache-lineage.test.ts, sdk-wire-proxy.ts; ProbeRows and proc-signals.ts excerpts.

## A1 (5289)

### Missing plugin path: measured

A scratch probe through the real bundled runtime and the capture proxy ran a turn, deleted `<USER_RUNTIME_DIR>/agent-sdk-plugin`, and ran a second turn (`/tmp/claude-1000/s/543703579903/scratchpad/if11-missing-plugin.json`). The runtime raised no error and the turn answered. Body 1 was clean; body 2 carried `Primary working directory`, `Platform: linux`, `OS Version: Linux 7.0.0-43-generic`, the model line and `Today's date`. The fail-open the review suspected is real.

### Fix

`spawnPlugin()` no longer memoizes. On every spawn it reads each `AGENT_SDK_PLUGIN_FILES` entry and rewrites any file that is missing or differs, through `<file>.rewrite` plus `renameSync`. Options weighed:

- Rewrite on every spawn: refused, because a plain rewrite truncates `register.mjs` while a concurrent child may be loading it.
- Write at compose time: does not cover a delete after boot.
- Verify per spawn and rewrite on mismatch: chosen. Three small reads per spawn, next to a process spawn.

The register module's own header line now says it is restored before each spawn.

### Tests and reds

- `tests/server/infra/storage/user-runtime-dir.int.test.ts` (new, integration over `createUserRuntimeDirs` through `#server/infra/storage`):
  - exact file set and content against `AGENT_SDK_PLUGIN_FILES`, directories 0700, files 0600 (skipped on win32, which has no modes);
  - a spawn after the directory is deleted finds it whole at the same path;
  - an emptied manifest and a rewritten `register.mjs` are restored with no staging file left.
  - Red on the HEAD writer: cases 2 and 3 fail (ENOENT scandir; the tampered texts stay) — `if11-urd-red.log`. Case 1 pins existing behaviour; it went green on old source, as a pin should.
- `tests/inference/backends/agent-sdk/runtime-host-context.int.test.ts`:
  - Turn 2 now commits `first.reply` (the runtime's own recorded reply), so it is a true resume. The test reads the per-turn `provider.turn` receipt's `disposition` from `root.observability.logLines()` and asserts `["seeded", "resumed", "reseeded"]`.
  - The plugin directory is deleted between turn 1 and turn 2.
  - Comments at the old lines 9 and 96-97 are rewritten; the learned-context carry is gone from them.
  - Red on the HEAD writer: the resume body carries the env reminder with the worktree path (`if11-hc-red.log`, failing on `not to contain '/tmp/.../orb-host-context-repo-…'`).
  - Control for the resume witness: committing `"None."` instead gives `['seeded', 'forked', 'reseeded']` and fails (`if11-hc-fork.log`).
  - The resumed body is clean of every host fact with the plugin present, so the true resume is captured clean.

### Cache-check stage cap: signals and overlap

Options weighed for overlap:

- Compare-and-restore (the review's suggestion): still leaks when run B finishes after run A. B's stored value is A's raise, so B restores it.
- Cross-process refcount: needs a shared counter file plus crash recovery.
- Stored original in the process: invisible to the other process.

Overlap is also broken beyond the cap. Both runs rebind the probe user's chat connection and default preset, so A's cases would run on B's route. Chosen: a per-band run lock.

- `tooling/src/floor/process/dir-lock.ts`: new `holdDirLock(path, what, waitMs): Disposable`. `withDirLock` is now `using` over it, so the dir-lock mechanics have one home.
- `tooling/src/snap/lib/stage-plan.ts`: `stageToolLockPath(home, band, tool)` beside `stageKeeperLogPath`, exported through the snap door. The lock sits under the shared marker root, so every checkout reusing the band finds it.
- `bootStage` returns `{ baseUrl, runLockPath }`. `runCacheCheck` takes the lock with no wait. A second run prints one warn line and exits `EXIT.toolError`. The stop path disposes the lock before `process.exit`, which skips `using`.
- `ProbeRun` (drive.ts) tracks every open `ProbeRows` set:
  - The first SIGINT/SIGTERM releases each open set newest first and waits for a release already under way.
  - It warns every failed undo and exits with 128+n.
  - A second stop exits at once.
  - Disposal unregisters the listeners.
  - The host (`on`/`off`/`exit`) is injected; run.ts passes `process`.
- `CACHE_CHECK_TOOL` is the tool name's one home; run.ts imports it as `TOOL`.

Tests:

- `tests/tooling/cache-check/ops/probe-run.test.ts` (new), 4 cases. Seven hand plants in drive.ts (test:mutation refuses tooling), each killed (`if11-plants.out`):
  - in-flight release not awaited;
  - second stop ignored;
  - dispose keeps listening;
  - oldest first;
  - failures unreported;
  - wrong exit code;
  - never registered.
- `tests/tooling/floor/process/dir-lock.int.test.ts`: a held lock refuses a second holder across awaits until disposed. Plant (dispose never releases) killed it and the crowd case (`if11-plant-lock.log`).

Not proven by a test: runCacheCheck's wiring itself (lock refusal branch, `process` host). It needs a booted stage and live keys. The owner's next `pnpm cache:check` exercises it.

### Wording

- `docs/law/model-matrix-anthropic.md`, Turn order and roles:
  - The Sonnet 5 row now says the row was accepted on each wire, its place is read on the direct wire and OpenRouter and inferred on agent-sdk, and the model on OpenRouter accepted the row and declined the instruction.
  - Same class, fixed in the `system`-row line above it: "each wire keeps a mid-array Sonnet 5 row in place" now separates read from inferred.
- `packages/inference/src/capability/sources/curated/anthropic.ts`, agent-sdk `SYSTEM_ROW_MODELS` cite: the live call proves acceptance only, and the placement in place is inferred from the capture-proxy probe. Evidence is outside the curated digest, and the capability suite passed.

## A2 (5287)

Baseline (`if11-mut0.log`) over `frames.ts:175-191` and `store.ts:297-317`, with the session suites plus the real-runtime suite:

- Killed=6, Survived=6.
- The survivors were `common → {}`, `userType → ""`, turnStore `marked = true`, the two load-scope conditions (session id, subpath) and the returned `delete`.
- `isSidechain → true` died to the real runtime. It drops sidechain entries from the main chain, and the runtime and SDK read `isSidechain` in their chain selection.

New cases in `tests/inference/backends/agent-sdk/session-cache-lineage.test.ts`, through `SessionCache.ensureSeededSession` and the `turnStore` the runner hands the runtime:

1. Every seeded frame carries `isSidechain` and `userType` equal to the recorded SDK 0.3.306 runtime entry (`RECORDED_ENVELOPE`, captured data, not production).
2. The cache pin:
   - It lands on the turn's own main transcript.
   - It never lands on another session or on a subagent subpath. Both loads are unmarked and `marked()` stays false.
   - Positive control: the own load is marked and `marked()` becomes true.
3. A delete through the turn's store removes the session from the cache's store. Positive control: 2 frames before the delete.

After (`if11-mut1.log`): `Killed=12 Survived=0 Timeout=0 NoCoverage=0`. Command:

```bash
pnpm test:mutation packages/inference/src/backends/agent-sdk/session/frames.ts:175-191 packages/inference/src/backends/agent-sdk/session/store.ts:297-317 --tests tests/inference/backends/agent-sdk/session-cache-lineage.test.ts tests/inference/backends/agent-sdk/session-seed-fold.test.ts tests/inference/backends/agent-sdk/turn-seed.int.test.ts tests/inference/backends/agent-sdk/turn-cache-pin.int.test.ts tests/inference/backends/agent-sdk/turn-system-rows.int.test.ts tests/inference/backends/agent-sdk/runtime-host-context.int.test.ts
```

The three turnStore load-scope and `marked` survivors were not named in the item; they sit in the same function and died to the same suite.

## Closes map

| Done-when clause | Test |
| - | - |
| 5289: a spawn after the plugin directory is deleted carries no host fact | `runtime-host-context.int.test.ts` (delete before the resume turn) and `user-runtime-dir.int.test.ts` case 2 |
| 5289: modes and content pinned | `user-runtime-dir.int.test.ts` cases 1 and 3 |
| 5289: stage cap restores on a signal | `probe-run.test.ts` cases 1-3 |
| 5289: overlapping runs do not leave the raise | `dir-lock.int.test.ts` held-lock case; the refusal wiring in run.ts has no test (above) |
| 5289: a true resume captured clean | `runtime-host-context.int.test.ts` disposition `resumed` plus the clean-body loop |
| 5289: law and curated wording | text change, no test |
| 5287: no survivor over the common fields and turnStore's delete | test:mutation run above, 0 survived |

## Checks

| Check | Result |
| - | - |
| `pnpm typecheck packages/inference/tsconfig.json packages/server/tsconfig.json tooling/tsconfig.json tsconfig.node.json` | exit 0 (rerun after the last edit) |
| `pnpm test tests/inference/backends/agent-sdk tests/server/infra/storage tests/inference/capability` | 51 files, 507 passed |
| `pnpm test:tools tests/tooling/cache-check tests/tooling/floor/process/dir-lock.int.test.ts` | 76 passed (after the last drive.ts edit) |
| `pnpm test:mutation` (above) | 12 killed, 0 survived |
| `pnpm lint:eslint:changed` | 16 files; first run 1 error (no-floating-promises on the stop handler's `void`), fixed with a rejection handler that still exits; `pnpm lint:eslint tooling/src/cache-check/ops/drive.ts` exit 0 |
| Biome, error level, on every changed file | clean (commit hook also passed) |
| `pnpm depcruise` | exit 0, no violations (11451 modules) |

Owed to the orchestrator: whole-tree `tests/tooling/doc/comment-path-citations.repo.int.test.ts` and `tests/tooling/doc/ops/check.int.test.ts` over the law edit.

## Flags

1. `userType` on seed frames has no reader on the runtime's resume path. The bundled `claude` binary copies `userType` onto branched entries and reads its own process user type; the SDK client never reads it; the mutant survived the real-runtime suite. It is now pinned as fidelity with the runtime's recorded envelope. `cwd`, `version` and `sessionId` in `common` are in the same state (`common → {}` survived the real runtime). The frames.ts header says "bare frames get SDK-rejected, the full metadata bundle resumes", which this runtime version does not bear out for these fields. Default: keep the envelope; see draft 1.
2. Fork from the brief: a run lock instead of a refcount or stored original, for the reasons above. Message sent mid-run.
3. Shell-rule slip: I wrote one scratch script through a heredoc (`if11-law.py`) and left a stray `cat` waiting on stdin. I killed that process by its own pid.

## Leg 2: both drafts taken in lane (commit `8508cdc283`, `Refs 5287 5289`)

### Draft 1: seed-frame envelope, decided by evidence

- The runtime's own transcript writer writes every one of these fields on its main-chain entries:
  - The recorded SDK 0.3.306 session entry (`RECORDED_ENVELOPE` in `session-cache-lineage.test.ts`, captured from the runtime's session file) carries `isSidechain`, `userType`, `cwd`, `sessionId` and `version`, plus `entrypoint` and `gitBranch`.
  - The bundled `claude` binary copies `cwd`, `userType`, `entrypoint`, `version` and `gitBranch` onto branched entries (`{...t,cwd:p.cwd,userType:p.userType,entrypoint:p.entrypoint,version:p.version,gitBranch:p.gitBranch`).
- The resume path reads only `isSidechain`:
  - `common → {}` survives the real-runtime suite.
  - A planted `isSidechain: true` fails that suite with `ProviderError: No conversation found with session ID …` (`if11-sidechain.log`).
- Decision: keep the fields. The `frames.ts` header now states this exactly. The frames carry the envelope the runtime writes on its own main-chain entries; resume reads only `isSidechain`, and a sidechain seed fails with "No conversation found"; the others are written for that likeness alone. The old "bare frames get SDK-rejected" line is gone. The existing pin (`isSidechain` and `userType` equal the recorded entry) stays as the likeness check.

### Draft 2: run-level test

- `runCacheCheck(argv, seams = LIVE_RUN_SEAMS)`: `CacheCheckSeams` holds `mainEnv`, `bootStage` and the stop `host`, so the test reads no env file and boots no stage. The live seams are `readMainEnv`, `bootStage` and `process`.
- `tests/tooling/cache-check/ops/run.int.test.ts` runs the whole check against a loopback HTTP stand-in for the stage's tRPC mount. The stand-in answers the cap read and write and reports credential storage as off, so no key is ever stored.
  - A run on a held band returns `EXIT.toolError` and the stage sees no call. Positive control: with the band free, the same run reads the cap and raises it.
  - A SIGTERM while the run waits at its first route:
    - exits 143;
    - by exit time the stage has seen the raise and then `{ partial: { rateLimits: null } }`;
    - the band's lock directory is gone.
    - Positive control before the stop: lock present, one raise.
- Planted breaks in run.ts, each red (`if11-plants-run.out`):
  - lock not taken: both cases;
  - refusal returns clean: case 1;
  - ProbeRun on the live process instead of the seam: case 2;
  - stage rows closed before the raise, so the stop cannot release them: case 2;
  - exit path keeps the band: case 2.
- Checks:
  - `pnpm typecheck tooling/tsconfig.json tsconfig.node.json` exit 0;
  - `pnpm test:tools tests/tooling/cache-check tests/tooling/floor/process/dir-lock.int.test.ts` 78 passed;
  - `pnpm lint:eslint` on the three changed files exit 0;
  - Biome clean;
  - `pnpm depcruise` exit 0 (imports changed).

Both draft items below are now done in lane and need no filing.

## Draft items (closed in leg 2)

1. **Seed frames carry envelope fields no runtime reader uses.**
   - What: `buildSeedFrames`' `common` writes `userType`, `cwd`, `version` and `sessionId`. The bundled runtime's resume path does not read them: `common → {}` survives the real-runtime host-context suite, and the frames.ts header's "bare frames get SDK-rejected" claim does not hold for them on SDK 0.3.306.
   - Why: a field crossing a boundary is used only when the receiver reads it. Either a reader exists (SDK session listing, branch copy) and a test should show it, or the fields go.
   - Done: each field is deleted with a real-runtime run showing resume unchanged, or kept with a test through the reader that needs it.
2. **The cache:check run lock and stop path have no run-level test.**
   - What: runCacheCheck's lock refusal branch and its `process` host are proven only through their parts.
   - Why: a refactor of run.ts could drop the lock or the ProbeRun wiring with every suite green.
   - Done: a test drives `runCacheCheck` against an injected stage double, or the wiring moves behind a testable seam, and a planted removal fails it.
