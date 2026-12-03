# 4627 — the contributor Home capture runs at minutes per module

Lane `capture-proof`, worktree `/home/inktomi/.local/share/opencode/worktree/4337ed/capture-proof`,
commit `f6e9ac51a7` on branch `lane/capture-proof` (detached HEAD at spawn; the branch is pinned at the commit).

## What failed, under which input

The workflow's capture step ran `pnpm snap --cold-start … --map --aria --json` directly, with no bound of its
own, under a 360-minute job cap. On the macOS runner the dev server served one module per two minutes
(`vite:load 132629.58ms [fs] /src/features/rpg/...`, item 4627), so the capture never got a page to drive and
consumed the job. A capture that never returns is indistinguishable from a hung Chromium in the log: the step
ended with nothing naming the module or the phase that spent the time.

## The bound, and how an overrun fails

- `scripts/ci/contributor-capture.ts` — same argv as the old step, ceiling
  `budget(CAPTURE_BASE_MS = 240s)` (load-stretched, capped at the house 600s by `budgetCeilingMs`).
  On overrun: SIGTERM the process group, 5s, SIGKILL, print `ORB-LOAD-KILL` + `CAPTURE_OVERRUN` +
  `MODULE_EVIDENCE` (the five slowest `vite:load`/`vite:transform` rows from the dev server's own log) +
  `SNAP_TAIL` (the capture's last lines), append the same block to `$RUNNER_TEMP/contributor-snap.log`
  (uploaded artifact and job summary both read it), exit 2.
- `scripts/ci/contributor-ready.ts:60` — the same `MODULE_EVIDENCE` block on the readiness budget
  (`:106`) and the client-settle timeout (`:147`); the READY line now prints the measured wait
  (`:113`, `READY … after 16135 ms`).
- `.github/workflows/contributor.yml:159,167` — step `timeout-minutes: 15` on ready and `12` on capture
  as backstops behind the scripts' 600s. The job cap stays 360 for the rest of the job.
- `tooling/src/dev/lib/dev-log.ts` — the parser home (`slowestModuleLines`), exported through
  `@orb/tooling/dev`. No new dependency; `stripVTControlCharacters` is `node:util`.
- The assertions did not move: the snap argv is identical, `--cold-start` still waits on the app's own
  `html[data-app-ready]`, and Snap's nonzero exit passes through (a red Home still fails the step).

## Cause, from local measurement

Receipts first: the `[fs]` number is printed after `await fsp.readFile` RESOLVES
(`node_modules/vite/dist/node/chunks/node.js` `loadAndTransform`), so it is event-loop queue delay, not disk.
Vite binds the port only after `initServer(true)` → `environments.client.listen()` (wrapped by
`devPreparation`) drains the authenticated graph (`node_modules/vite/dist/node/chunks/node.js:25100,25108`;
proven by `tests/tooling/vite-dev-preparation.int.test.ts`), which is why the existing readiness fetch was
already honest.

Measured 2026-12-03, 24-core / 125 GB Linux, a sibling lane running a 6.5 GB ESLint concurrently (real
contention, recorded so the numbers are not read as a quiet box):

| observation | number |
| - | - |
| cold boot to READY (cold dep cache) | 69 901 ms Vite `/src` crawl; second boot 16 135 ms, warm 8 597 ms |
| transforms in the cold crawl | 3 002; mean 10 865 ms, median 11 126 ms, max 30 083 ms each |
| worst transforms, file size | `/src/main.tsx`, `/src/dev/agent-handles/index.ts` (62 lines) ≈ 30 s each |
| `vite:load` queue delay | max 39 196 ms this run; 7 121 ms p90 on the exact files CI saw at 132 629 ms |
| vite process RSS | 5.46–5.49 GB peak (85 threads); `@orb/server` child ~1.9 GB; tree ~6.5 GB |
| runner memory | macOS arm64 standard runner = 3 vCPU / **7 GB** (GitHub's own runner table) |

So: the dependency prebundle is fine (`optimizeDeps.entries` covers the app; the warm crawl is 1.1 s mean per
transform). The cold cost is the per-source-module transform pipeline running on one thread while a 5.5 GB
Vite process fits against a 7 GB runner with a ~1.9 GB server beside it — swap plus a 3-vCPU box turns a
queue into minutes per module. Tiny files taking 30 s is the proof it is the queue, not the file.

## Verification run here

| check | result |
| - | - |
| `pnpm typecheck tsconfig.node.json` | clean |
| `pnpm test:tools tests/tooling/dev/lib/dev-log.test.ts tests/tooling/contributor-workflow.int.test.ts tests/tooling/ci-workflow.int.test.ts` | 21 passed |
| `pnpm test:tools tests/tooling/workflow-security-policy.test.ts` | 10 passed |
| `pnpm exec biome check <changed>` | clean |
| `pnpm lint:eslint:changed` | clean |
| `proj-ci .` | workflows clean; shellcheck warning is `.claude/hooks/session-onboard.sh:65` (pre-existing, not this change); zizmor no findings |
| real cold boot → capture | `READY … after 16 135 ms`; `CAPTURE wall=7360 ms ceiling=240000 ms exit=0`; snap `nav=OK map=6 console-errors=0` |
| capture before/after | raw `pnpm snap` 8.18 s warm; through the door 7.36 s (7.61 s second run) — the door adds the bound and the evidence, not latency |

Negative control on the test: removing the ceiling race (`await child.wait()`) makes the overrun test fail
(118 ms, timeout), restored and green — the test detects a missing bound rather than merely exercising the
happy path.

## Residual risk

- The observation phase inside Snap (`page.evaluate`/`page.screenshot` with no per-call timeout) is still
  unbounded in Snap itself. The step ceiling now kills it and names where it stood; a per-op Snap deadline is
  a separate change and was deliberately not folded into a CI bound.
- `budget()` scales the 240 s base by host load; on a quiet box the ceiling is 240 s (29× the measured 8.2 s
  capture). If a future graph grows past that, the evidence row names the module that ate it.
