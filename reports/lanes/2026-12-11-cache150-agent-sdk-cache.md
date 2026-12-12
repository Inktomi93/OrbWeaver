# 0150 agent-sdk prompt caching: lane report

Outcome: prompt caching works on the agent-sdk route. Live on claude-api, every judged case on both routes passes the 0.981 floor; group reads 0.994 on agent-sdk (was 0.018 simulated) and 0.995 on direct (pair 1 was 0 before the depth fix).

## Survey

Codegraph index was built for this worktree (`scripts/worktree-codegraph-index.sh`).

| Item | Codegraph | ast-grep (ts / tsx) |
| - | - | - |
| Depth axis and cue (`turnCue`) | explore on `computeHistoryBreakpoint`, `rowIndexAtCacheDepth`, `cacheDepthCovering`; callers recorded before compaction | not run for these symbols |
| Seed pin (`cachePinOf`, `withCachePin`) | explore on `splitAgentHistory`, `sessionTranscriptOf`; impact on `buildSeedFrames` | `buildSeedFrames($$$)`: 4 hits in 2 files / 0 |
| Store view and context carry | callers of `sessionMatchesSeed` (3 methods in store.ts plus the fold test) | `$O.ensureSeededSession($$$)`: 12 hits in 2 files; `$O.turnStore($$$)`: 3 hits in 2 files; tsx 0 |
| Neutral cwd | callers of `disciplineOptions` | `disciplineOptions($$$)`: 3 hits in 2 files / 0 |
| Native system rows | impact on `buildFrame` (8 symbols: frames.ts, store.ts, the fold test) | not run beyond the above |
| cache:check cases and warm-up | not run (tooling) | not run |

## What changed

- Chat depth: the turn's own cue row is `turnCue` and transparent to the depth axis on every route (`packages/inference/src/backends/wire/cache-control.ts`, `packages/server/src/domain/chat/assembly/shape.ts`), so a round-boundary generate pins the committed line above the cue. The role floor keeps the cue its own row.
- agent-sdk pin: one `ephemeral` marker, spent on the depth's seed frame through a per-turn store view that also strips stale persisted markers, or on a leading prompt block (`promptPinnedLength`). The runtime marks the system blocks and the last message itself; one breakpoint is left.
- Forks: a diverging speaker forks from the shared prefix and never resumes another speaker's session, so no cue or history crosses speakers.
- Runtime context reminder: learned per model from the runtime's own attachment entries and chained right after each seed's first frame, so a fork keeps it inside the cached prefix. The first fork after a process start pays one move; cache:check runs one `WARMUP` turn per agent-sdk route, printed with its own ratio and the reason it is outside the verdict.
- Neutral cwd: every spawn runs in `<USER_RUNTIME_DIR>/spawn-cwd` (`packages/server/src/infra/storage/user-runtime-dir.ts`), injected as `agentSdkCwd`.
- Native mid-chat system rows (ruling 1), behind the capability layer: the seed builder seeds whatever system row the role floor keeps, and the floor reads the resolved capability; no backend code names a model or holds the model list. a system row the role floor keeps after a user turn seeds as an `orbweaver_note` attachment entry; the runtime replays it as `role:"system"` in place inside `<system-reminder>`. The comparators read Orbweaver notes, so an edited note re-seeds; the runtime's own attachments stay out. Curated row in `packages/inference/src/capability/sources/curated/anthropic.ts` (agent-sdk wire, `SYSTEM_ROW_MODELS`, `historySystemRows: true`, `roleHandlingFloor: "slotted"`), evidence notes the wrapper.
- cache:check: agent-sdk runs on claude-api (opt-in), cases swipe, guided-swipe, edit-earlier, delete-last, nine note-{role}-{depth}; no known failures.
- Law: `docs/law/Tier-3b-Providers.md` §5 agent-sdk paragraph amended. Stale `wireMeta.cacheBreakpoint` doc in `packages/inference/src/contract/chat.ts` removed.
- Testkit: `tests/support/node/sdk-physical-scenario.ts` records each spawn's `cwd`.

## Red proofs

| Test | Break | Result |
| - | - | - |
| `tests/server/domain/chat/prompt-cache-prefix.suite.int.test.ts` round-boundary case | cue not flagged `turnCue` in shape.ts | red |
| `tests/inference/backends/agent-sdk/turn-cache-pin.int.test.ts` | old source (no pin) | red |
| `tests/inference/backends/agent-sdk/session-seed-fold.test.ts` strip/pin | `withCachePin` not stripping | red |
| `tests/inference/backends/agent-sdk/spawn-cwd.int.test.ts` | cwd dropped from `disciplineOptions` | red |
| `tests/inference/backends/agent-sdk/session-cache-lineage.test.ts` carry | `contextFor` returns nothing | red |
| same file, once-only fork case | carry placed after the last frame (frames.ts `buildSeedFrames`) | red, both carry cases |
| `tests/inference/backends/agent-sdk/turn-system-rows.int.test.ts` | system frame back to an announced user frame (turn-input.ts `AGENT_SEED_FRAMES`) | 2 cases red |
| same file | comparators blind to notes (frames.ts `entryRow`, `seedRuns`) | edited-note case red |

## Done lines

| Clause | Proof |
| - | - |
| Consecutive group speakers read the previous call's prefix on agent-sdk | live group 0.994 over 4 pairs; `turn-cache-pin.int.test.ts` fork case |
| `pnpm cache:check` group case passes on agent-sdk | `reports/lanes/cache150/cache150-live2a.log` |
| A runner test proves the fork/resume decision | `turn-cache-pin.int.test.ts`, `session-cache-lineage.test.ts`, `turn-system-rows.int.test.ts` |

## Measurements

Simulated (production spawn through the capture proxy, no spend): `reports/lanes/cache150/cache150-sim8a.log`, `cache150-sim8b.log`: 18 of 18 pass. Before: group 0.018 (run3), then 0.95 for every case with the reminder at the tail (sim5), continue 0.010 on the cold fork (sim7).

Live on claude-api, 36 of 36 judged cases pass (`reports/lanes/cache150/cache150-live2a.log`, `cache150-live2b.log`, `cache150-live2c.log`), worst pair per case:

| Case | direct | agent-sdk |
| - | - | - |
| solo | 0.999 | 1.000 |
| continue | 0.992 | 0.990 |
| swipe | 0.999 | 1.000 |
| guided-swipe | 0.999 | 0.997 |
| edit-earlier | 0.997 | 0.994 |
| delete-last | 0.999 | 0.998 |
| group (4 pairs) | 0.995 | 0.994 |
| narrator | 0.986 | 0.986 |
| note-system-0/1/2 | 0.998 / 0.998 / 0.996 | 0.998 / 0.998 / 0.996 |
| note-user-0/1/2 | 0.997 / 0.997 / 0.996 | 0.997 / 0.997 / 0.996 |
| note-assistant-0/1/2 | 0.997 / 0.997 / 0.997 | 0.997 / 0.997 / 0.996 |
| deep-note | 0.997 | 0.994 |

Warm-up on agent-sdk: read 0 of 762 (excluded, printed). Before on direct live (run4): group pair 1 read 0 of 15654, pairs 2-4 0.995.

Live spend: direct $0.2318 + $0.1465, agent-sdk $0.2100 + $0.0352 + $0.0630 (six cases rerun after the stage's ai-turn limit refused them), total about $0.69 for the final run, earlier probes about $0.08 (run4) and the item-3 probe.

## Case answers

- Swipe, edit-earlier, delete-last on agent-sdk: each forks and reads the whole shared prefix up to the changed row (ratios above); none forces a fresh uncached session.
- Guided swipe: the prefix above the guidance reads; the guidance rides the prompt tail below the pin, so it stays out of the cached prefix.
- Note variants: depth 0 system rides the hook tail; depth 1 sits after an assistant turn and folds into user text; depth 2 seeds as a native `system` message after its user row, with our pin on the row above it (proxy bodies 32-33). Direct places the depth and depth+2 markers above the injection in every variant.
- Mid-turn system prompt (item 3): Sonnet 5.5 and Opus 5.5 accept a system row after a user turn (req_011ChvRut6JW7KWVUmckF1aH, req_011ChvRv4NBz6rvDyxxfDa2H) and refuse one after an assistant turn (400); a tail system row below a cached prefix read all 9683 tokens.

## Checks

- `pnpm test tests/inference/backends/agent-sdk tests/inference/capability/sources/curated tests/inference/backends/wire/chat-request-witness.int.test.ts tests/server/domain/chat/prompt-cache-prefix.suite.int.test.ts --maxWorkers=4`: 29 files, 337 tests pass.
- Earlier wide run over `tests/inference/{backends/agent-sdk,capability,plan,backends/wire,resolve}`: 1087 pass, 2 failed then fixed (capture expectation gained `cachePin`; curated-id digests repinned for the 30 `SYSTEM_ROW_MODELS` ids the new row matches, as 715970cea0 did).
- `pnpm test:tools tests/tooling/cache-check`: 65 pass.
- `pnpm typecheck packages/inference/tsconfig.json packages/server/tsconfig.json tooling/tsconfig.json tsconfig.node.json`: exit 0.
- `pnpm lint:eslint:changed`: 43 files, exit 0 after fixing 4 findings.
- `pnpm exec biome check packages tooling tests --diagnostic-level=error`: exit 0.
- `pnpm depcruise`: not run; the brief forbids whole-tree depcruise. Owed on main.
- `turn-plugin-macros` timeout seen under stage load earlier: not rerun alone.

## Draft items

1. Title: agent-sdk environment reminder still states host facts. What: the runtime's context reminder names platform, shell, OS version, the model id, the date and a downloads instruction; no env switch removes them without also dropping hook context (`CLAUDE_CODE_SIMPLE`). Why: host facts reach the model on every agent-sdk chat. Done: the reminder carries no host fact, proven in a captured body. (The source-install git leak is filed by the orchestrator.)
2. Title: Sonnet 5 system-row fact disagrees with the vendor doc. What: docs.claude.com lists mid-conversation system messages from Sonnet 5.5, while `SYSTEM_ROW_MODELS` keeps `claude-sonnet-5`. Why: a wrong fact sends a row a model may refuse. Done: a live probe on claude-sonnet-5 settles the row.
3. Title: cache:check trips the stage's own ai-turn rate limit. What: a run of more than about 17 agent-sdk-sized cases errors with "rate limit exceeded (ai-turn)". Why: a full run cannot finish in one pass. Done: cache:check paces or the stage raises the bucket for its probe user, and a full run judges every case.

## Not done or deferred

- The once-only cold fork is runtime behavior, made visible by the `WARMUP` line rather than removed.

## Merge of main (fee127d8eb)

Tip: dba5983ea3. One conflict, `packages/inference/src/backends/agent-sdk/turn-input.ts`: main moved the pass-through fields (prefillReasoning, onEvent, chatId, buddyStep, onDelta, signal) into the exhaustive `copied` table; the lane passed `input.cacheBreakpointDepth` to `sessionTranscriptOf`. Kept main's table and the depth argument. Every other file merged cleanly, including main's hardening in the agent-sdk backend.

Checks on the merged tree: `pnpm typecheck` on the inference, server, tooling and node configs exit 0; `pnpm test` over agent-sdk, anthropic-messages, curated, wire, plan and the prompt-cache prefix suite: 62 files, 712 tests pass; `pnpm test:tools tests/tooling/cache-check`: 65 pass; `pnpm lint:eslint:changed` exit 0 (it linted 311 files during the uncommitted merge, a superset); Biome exit 0. `pnpm cache:check` not rerun: the resolution changed no marker placement, store or turn-input behavior, and the turn-input and pin suites pass. Main has since gained one docs/work commit (6411739949), not merged.

## Review P2: learned context scoped to the owner (7eec6dd307)

The learned runtime context was one process-wide map keyed by model (`packages/inference/src/backends/agent-sdk/session/store.ts`). It is now keyed by connection, which one owner holds, then model (`ContextScope`), and `runtimeContextOf` in `packages/inference/src/backends/agent-sdk/session/frames.ts` admits only `RUNTIME_CONTEXT_KINDS` (environment, model, date; confirmed in the runtime's own attachment builders). `turnStore` takes the scope; the runner passes the request's connection id and model.

Tests in `tests/inference/backends/agent-sdk/session-cache-lineage.test.ts`: a cross-owner case (owner B on its own connection gets no learned entry; owner A's next chat on its own connection does, as the positive control) and a foreign kind (`skill_listing`) in the carry case. Red proofs: `contextFor` reading every connection's bucket fails the cross-owner case; the kind check widened to any non-note kind fails the carry case.

Floor: typecheck of inference, server and node configs exit 0; 30 files, 406 tests pass over agent-sdk, anthropic-messages, the request witness and the prompt-cache prefix suite; `pnpm lint:eslint:changed` exit 0; Biome exit 0. cache:check not rerun: the carry's placement and bytes for one owner are unchanged.
