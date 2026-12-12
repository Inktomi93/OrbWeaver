# sdk6: agent-sdk items 5272, 5266, 5273, 5274, 5275

Lane worktree `agent-a050e905a4df44326`, base main `11542adde4`. Commit `80893902e2`, with `Closes: 5272, 5266, 5275`.

## Survey

- **A1/A2 (5272, 5266)**:
  - codegraph:
    - `codegraph_explore` on spawnCwd, agentSdkCwd, user-runtime-dir.ts, disciplineOptions and AgentSdkDeps.
    - `codegraph_impact disciplineOptions`: 10 symbols (translate, runner runChatTurn, index createAgentSdkBackend/chatTurn/verifyAuth, catalog fetchAgentSdkModels/verifyAuth).
    - callers of `RUNTIME_CONTEXT_KINDS`: runtimeContextSchema only.
    - callers of `createUserRuntimeDirs`: services.ts createServices.
  - ast-grep (scanned ts=8914, tsx=2488):

    | Pattern | Hits |
    | - | - |
    | `disciplineOptions($$$)` | 3 in 2 files, tsx 0 |
    | `RUNTIME_CONTEXT_KINDS` | 3 in 1 file |
    | `createUserRuntimeDirs($$$)` | 1 |
    | `$X.spawnCwd()` | 4 in 3 files |
- **A5 (5275)**:
  - Read whole: turn-input.ts, frames.ts, store.ts and the three suites.
  - The baseline mutation run (`sdk6-mut0.log`) listed the live survivors.
  - The lines changed were runtimeContextOf, learnContext and cachePinOf. Their callers: runtimeContextOf has turnStore only; cachePinOf has sessionTranscriptOf only.
- **A4 (5274)**:
  - Read whole: tooling/src/cache-check run.ts, stage.ts, drive.ts, routes.ts and argv.ts, plus the ai-turn limiter in packages/server/src/entry/rate-limit-gate.ts and the override resolver in effective-config/layer.ts.
  - `isTurnStep` had 1 definition (drive.ts:144) and 2 uses. The fixture test spelled out the same four kinds a second time; it now imports the predicate.
- **A3 (5273)**:
  - Read the curated SYSTEM_ROW_MODELS rows (anthropic.ts: direct, agent-sdk and OpenRouter rows) and model-matrix-anthropic.md, Turn order and roles.

## A1/A2: the door

The runtime (CLI 2.1.306) builds three per-turn attachments: `environment`, `model` and `date`. The environment one carries the working directory, the git repository and worktree lines, platform, shell, OS version and a feature-flagged downloads line. No env var, setting or SDK option turns them off; every lead the coordinator listed was checked in the runtime source (the list is in the commit's survey notes).

The supported door is the runtime's own mod hook `prompt.attachment`, loaded from a plugin through the SDK's typed `plugins: [{ type: "local", path }]`. Its typed contract is `{ text: string | null }`, and null means "left out" for that request only. The transcript keeps the record.

What changed:
- `packages/inference/src/backends/agent-sdk/runtime-plugin.ts` owns the plugin files (`AGENT_SDK_PLUGIN_FILES`). The register module's kind list comes from `RUNTIME_CONTEXT_KINDS`.
- `createUserRuntimeDirs().spawnPlugin()` writes the files once per process to `<USER_RUNTIME_DIR>/agent-sdk-plugin`.
- `disciplineOptions` passes the plugin directory on every spawn: chat turn, catalog and verifyAuth.

This is OS-neutral: it uses Node fs and path only, and the file modes are ignored on Windows.

A2 needs no change to the spawn directory. The repository and worktree lines live only in the environment attachment, which the plugin drops on every install kind.

Proof: `tests/inference/backends/agent-sdk/runtime-host-context.int.test.ts`.
- Production entry: `root.app.runtime.executor.runChatTurn` on `createServerHarness({ sdkNative: {} })`, which runs the real bundled runtime.
- Layer: integration, tagged slow, about 3.4 s.
- External edge: a new testkit loopback TLS proxy, `serveSdkWireProxy` in `tests/support/node/sdk-wire-proxy.ts`, reached through hostEnv `HTTPS_PROXY` and `NODE_EXTRA_CA_CERTS`. It uses a DNS-SAN certificate from `dnsCertificatePem` in x509.ts, and it refuses every other host.
- The data dir sits inside a temp git repo's linked worktree. The test runs three turns: a seed, a resume, and a reseed carrying learned context.
- It asserts:
  - no repository, worktree or home path, OS release, platform, model id, "git", "worktree" or ISO date appears in any body;
  - the seeded system row is sent as a `system` message;
  - the prompt is followed by the `UserPromptSubmit` hook's context as the last message.
- Red: in `translate.ts:54`, `plugins: []` fails the test on the worktree path. The failing body held the env reminder with "This is a git worktree", Platform, OS Version, the model line and Today's date.

Not used, and why:
- `CLAUDE_CODE_SIMPLE`: ruled out by the brief.
- `CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS`: it does not gate the environment attachment.
- `verbatimPrompts`: in this CLI it maps to `skipAttachments: "mentions"`, so the ambient attachments are still delivered.

## A5

The brief's listed mutants are all dead in the final run (`sdk6-mut2.log`: Killed 43, Survived 4, NoCoverage 0).

| Mutant | Fix |
| - | - |
| turn-input.ts:232 (`pinned > 0 && pinned < prompt.length`) | Killed by a new turn-cache-pin case: a depth on the prompt's last row, an empty committed line, and an empty seed row each place no breakpoint and leave the seed whole. A filled-row positive control is included. |
| turn-input.ts:235 | The `through === 0 \|\|` arm was an equivalent mutant: the next comparison already covers it. Deleted. The `{ seed }` return mutant is killed by the whole-seed assertion. |
| frames.ts runtimeContextOf (review 184-185) | Rewritten as one entry schema (attachment, renderedRole "system", rendered array, a context-kind attachment). New lineage case: an unrendered and a user-rendered context entry are never learned. |
| store.ts learnContext (review 338-339) | Killed by a new two-kind case: the newer date replaces the older one of its kind. The `entries.length === 0` early return was equivalent and is deleted. |
| frames.ts `index === 0` (review 218) | Killed by a new case: a regenerate (rewound) and a slid window (reseeded) each carry environment, model and date exactly once, chained after the first frame. Production already did this correctly: `replace` gets the context once per seed. |

Other A5 changes:
- The lineage suite's attachment shapes now come from a recorded SDK 0.3.306 session file (the envelope and the three context entries, with the working directory replaced).
- `formatSpend` has its JSDoc back.

Coordinator add-on (depcruise):
- The three session suites no longer import `contract/wire.ts`. They use `{ type: "ephemeral" } as const satisfies Parameters<SessionCache["turnStore"]>[2]`.
- I first tried adding a TEST_CONSTANT_HOMES row in `.dependency-cruiser.ts`. The auto-mode classifier denied it, so that file is unchanged.

## A4

`runCacheCheck` now raises the stage's ai-turn cap before any route runs, by the run's own turn count:
- The cap is set through the stage's admin `settings.updateAppSettings`, to `clampRateLimit(resolved aiTurn + turns)`, with `turns` from `routeTurnRequests`.
- A ProbeRows undo restores the stored override afterwards: clear with `null`, then write back what was stored. The deep merge would otherwise keep the raised value.
- Production limits and code are unchanged.

Test: `tests/tooling/cache-check/lib/fixture.test.ts` checks the turn count. Red: dropping the warm-up from `routeTurnRequests` fails it with "expected 3 to be 4".

The done line needs the owner's full run with `--routes=direct,openrouter,agent-sdk`, because agent-sdk is opt-in and plain `pnpm cache:check` skips it. No `Closes:` until that run is judged.

## A3

Blocked locally: the probe key is not in this lane's process env, and the auto-mode classifier denied the in-process main env read (`readMainEnv`). The owner runs the probes through `run-sdk6-probes.sh`, which calls `/tmp/claude-1000/s/543703579903/scratchpad/sdk6-midsys-probe.ts`.

The script covers:
- direct and OpenRouter (chat completions, with `debug.echo_upstream_body` for the upstream roles), each on three shapes: legal-mid, after-assistant and tail;
- agent-sdk through the new live suite `tests/inference/live/agent-sdk-system-row.int.test.ts`.

The curated fact and the model-matrix line wait for those results.

## Checks

| Check | Result |
| - | - |
| `pnpm typecheck` on packages/inference, packages/server, tsconfig.node.json and tooling | exit 0 |
| `pnpm test tests/inference/backends/agent-sdk tests/server/infra/storage` | 26 files, 287 tests passed |
| `pnpm test:tools tests/tooling/cache-check` | 7 files, 66 tests passed |
| `pnpm test:mutation` on turn-input 221-239, frames 185-236, store 330-352 | 43 killed, 4 survived (out of scope, below) |
| `pnpm lint:eslint:changed` | 33 files, exit 0 |
| Biome, error level, on all changed files | clean |
| `pnpm depcruise` (whole tree) | exit 5: 5 violations, none mine (4 tests-client-front-doors-only on word-risk.ts, 1 node-tests-closed-test-side-imports on word-lists seed.int.test.ts) |

## Leg 2: no nonessential traffic (Refs 5272, commit a8411dce19)

- What changed: `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` is now an isolation pin in env.ts. The name also joined `CLAUDE_ISOLATION_PIN_KEYS` in contracts, so a preset can neither set nor unset it.
- How it was checked: the wire proxy now records every contact other than a Messages request.
- What remains, over three turns: `GET /api/claude_code/settings` and `GET /api/claude_code/policy_limits` on api.anthropic.com, once per spawn. These read the key's organization policy, and the runtime keeps them under the flag.
- What is gone: eval, claude_cli/bootstrap, penguin_mode, organizations/metrics_enabled, event_logging and mcp-registry calls, the datadog host, and the haiku title-generation call. Every Messages body is the chat model's.
- Red: emptying the pin value fails the test, and the Set diff lists the five calls that came back.
- Floor: typecheck of contracts, inference and node exit 0; agent-sdk and contracts/preset suites, 419 passed; ESLint and Biome clean.

## Leg 3: A3 live suites (Refs 5273, commit 82f654cad8)

`tests/inference/live/system-row-sonnet-5.int.test.ts` runs the direct and OpenRouter cases through the product:
- `wireConnection` with the key from `keyFromNames`, plus `recordingFetch`;
- it asserts no role-floor reshape, that roles end `user, system, assistant, user`, and that the turn is answered;
- it annotates the request ids and an obeyed flag.

The agent-sdk suite annotates its reply the same way.

Command for the owner's run:

```
E2E_LIVE=1 pnpm test tests/inference/live/system-row-sonnet-5.int.test.ts tests/inference/live/agent-sdk-system-row.int.test.ts --reporter=verbose
```

## Leg 4: live results, the A3 suite fixes and draft 2 (commits 3d68768dce, e5ec7f674a)

**A4 (5274): passes.** The owner's `pnpm cache:check --routes=direct,openrouter,agent-sdk` judged every case: pass=54, fail=0, error=0, with no rate-limit error.
- Spend: direct $0.3186, openrouter $0.3078, agent-sdk $0.2847.
- Log: `/tmp/claude-1000/s/543703579903/scratchpad/sdk6-cache-check.log`.

**A3 (5273): the first run's failures were test defects, not verdicts.**
- Direct and OpenRouter: the turns returned without error, and each `provider.capability` line shows `historySystemRows: true`, `roleHandlingFloor: "slotted"` and no reshape warning. The suite then failed on `nonEmpty(turn.events)`, because a successful turn has no events. That check is replaced by the request body alone, which must be one body whose roles end user, system, assistant, user.
- On that evidence the row is kept in place and the vendor answers on both wires. The rerun is needed for the request ids and the role order read from the body.
- agent-sdk: the suite signed in with `ANTHROPIC_API_KEY`, which has no credit balance. It now takes the probe key first (`probeKeyFirst`), as cache:check's agent-sdk route does.
- Rerun command: `E2E_LIVE=1 pnpm test tests/inference/live/system-row-sonnet-5.int.test.ts tests/inference/live/agent-sdk-system-row.int.test.ts --reporter=verbose --reporter=junit --outputFile.junit=/tmp/claude-1000/s/543703579903/scratchpad/sdk6-a3.xml`. The JSON reporter does not carry vitest annotations; junit lists them as properties.

**Draft 2: both mechanisms removed, on evidence.**
- The learned-context carry is gone.
  - Evidence: three real-runtime turns captured with the carry on and off (a temporary dump probe in the worktree, since reverted). The bodies are byte-identical once the per-config-dir `metadata.user_id` device id is set aside: `sdk6-bodies-on.json` against `sdk6-bodies-off.json`.
  - `buildSeedFrames`, `ensureSeededSession` and `turnStore` are back to their pre-0150 signatures.
- The lineage suite now proves a rewind, a reseed in place and a new chat each seed only the chat's frames, after a runtime turn wrote its recorded reminders. A positive control shows the reminders really are in the session the runtime ran on.
- The cache:check warm-up is gone.
  - Its WARMUP turn read 0 of a 105-token prompt, which is under the 1024-token cache minimum, so it could never read cache and measured nothing.
  - Its printed reason, a reminder move, no longer happens.
  - The 18 judged agent-sdk cases read 0.986 to 1.000 from their own room prefixes.
- No old-API red proof was run for the rewritten lineage test. The prior code needs the removed `model` and `scope` arguments.
- A rerun of the agent-sdk route without the warm-up is owed: `pnpm cache:check --routes=agent-sdk`, about $0.28.

Floor for this leg:

| Check | Result |
| - | - |
| typecheck inference, tooling, node | exit 0 |
| `pnpm test tests/inference/backends/agent-sdk` | 268 passed |
| `pnpm test:tools tests/tooling/cache-check` | 66 passed |
| `pnpm lint:eslint:changed` | 38 files, exit 0 |
| Biome | clean |
| `pnpm depcruise` | exit 5, the same 5 foreign violations |

## Leg 5: rerun results (commit c149f0a4db)

- `pnpm cache:check --routes=agent-sdk` without the warm-up: pass=18 fail=0 error=0, spend $0.29. The warm-up removal holds.
- A3 agent-sdk: PASS. Sonnet 5 accepted a seeded system row after a user turn on the agent-sdk wire. It did not obey the canary: the reply was "Hi there! I'm Claude, an AI agent built on Anthropic's Claude Agent SDK...". The runtime has no request id on its HTTP response.
- A3 direct (req_011Chvn4AAk389QHH4N4AQNm) and OpenRouter (gen-1797030401-CeJcMQ0tt712Lx784IR4): the vendor answered, but the reply was empty.
  - The sampling lines show only `maxOutputTokens: 16` requested; the house effort default (high, on adaptive models) applies.
  - So the 16-token cap most likely went entirely to thinking. That is a fixture cap, not a route finding.
  - The cases now send `effort: "none"` with a 64-token cap, and annotate finishReason, reasoning length and usage.
- Rerun command: `E2E_LIVE=1 pnpm test tests/inference/live/system-row-sonnet-5.int.test.ts --reporter=verbose --reporter=junit --outputFile.junit=/tmp/claude-1000/s/543703579903/scratchpad/sdk6-a3.xml`. Direct and OpenRouter only; agent-sdk already passed.

## Leg 6: 5273 closed (commit e9ee8a2440, tip)

- Rerun passed 2/2. Direct req_011ChvnWaPFUQSW7VZf69Xr8 replied "PELICAN" (obeyed). OpenRouter gen-1797030759-0u7xSzjZsidSPPZ3cvy2 replied "I cannot comply with that." (accepted, not obeyed).
- The curated cites on the direct, OpenRouter and agent-sdk `SYSTEM_ROW_MODELS` rows now carry the per-wire run. They record obedience as an observation, not a capability. `dated` stays on each row's original probe; the cite carries the re-probe.
- `docs/law/model-matrix-anthropic.md` Turn order and roles names the direct wire, OpenRouter and agent-sdk. The Sonnet 5 row now states acceptance per wire and obedience as observed.
- Closes: 5273 and 5274 in e9ee8a2440. 5272, 5266 and 5275 were already closed in 80893902e2.
- Checks: `pnpm test tests/inference/capability` 218 passed (the curated digest pin unchanged, since evidence is outside the digest); inference typecheck, ESLint and Biome clean.
- Inherited reds, not mine: `tests/tooling/doc/ops/check.int.test.ts` (two `docs/work` items, 3154 and 5280, cite missing paths) and `comment-path-citations.repo.int.test.ts` (`tests/tooling/_source-homes.ts:20`).

## Draft items

1. **Seed frame common fields are untested.**
   - What: `buildSeedFrames`' `common` fields (`isSidechain`, `userType`) and `turnStore`'s returned `delete` survive mutation.
   - Why: a wrong field could change how the runtime reads a seed, and no test would catch it.
   - Done: a mutation run over frames.ts `common` and store.ts `turnStore` leaves no survivors.
2. **Retire or confirm the learned-context carry and the WARMUP exclusion.** Done in e5ec7f674a by ruling; no longer a draft.
   - What: with the plugin, the runtime context no longer reaches the wire. The 0150 learned-context carry and the cache:check WARMUP exclusion (`WARM_UP_REASON`, routes.ts `warmUp`) may now be unneeded.
   - Why: dead machinery that claims a wire effect.
   - Done: the owner's full cache:check shows WARMUP reading cached, and an owner ruling either keeps the carry or removes both.
3. **The runtime makes nonessential network calls.** Done in leg 2; no longer a draft.
   - What: production does not set `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`. The runtime contacts the api.anthropic.com settings, eval, event_logging, bootstrap and mcp-registry endpoints, plus a datadog intake host, all observed through the capture proxy.
   - Why: telemetry leaves a self-hosted install.
   - Done: a pin decision is recorded, and a capture shows the result.
