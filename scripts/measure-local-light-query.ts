// Measure local-light query embeds against indexing on the production runtime, with the shared worker alone and with
// the dedicated query worker. Each scenario runs in a fresh process pinned to one CPU over the real cached weights.
//
//   taskset -c 2 pnpm measure:local-light-query --cache=<model cache dir> [--repeats=3] [--out=<dir>] [--only=<scenario>]
//
// `--cache` is a local-light model cache that holds jinaai/jina-clip-v2 at q8 and the seeded reranker, each with the
// record a finished load leaves. The script links them into scratch trees and never writes there. Linux only: the CPU
// pin is the CPU affinity the script is started with, which every scenario process inherits, and memory reads
// `/proc/self/status`. The report records the CPUs the run could use.

import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { availableParallelism, loadavg, tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { performance } from "node:perf_hooks";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { admitFunder, handleSchema, OWNER_HANDLES_KEY } from "@orb/contracts/identity";
import type { LocalLightQueryWorker } from "@orb/contracts/inference";
import { LOCAL_LIGHT_SEED_ROWS } from "@orb/contracts/inference";
import { createBuddyDb, createDb, runMigrations } from "@orb/db";
import { buddyDatabaseHandle, databaseHandle } from "@orb/db/wiring-driver";
import type { AdmittedFunder } from "@orb/kit/ids";
import { buildCardEmbedText, DEFAULT_CHARACTER_CARDS } from "@orb/server/domain/character";
import { createResolveUserEnabled, createSessionsRolePolicy } from "@orb/server/domain/sessions";
import { createHostPrincipalResolver } from "@orb/server/entry/auth";
import { createServices, NO_SHARE_RELAY, SessionsCrypto, UNSUPERVISED_RESTART } from "@orb/server/entry/compose";
import { createProcessSeams } from "@orb/server/entry/compose/process-seams";
import { env } from "@orb/server/foundation/env";
import { createAuditWiring } from "@orb/server/foundation/observability";
import { LOADED_MARKER_PREFIX } from "#inference/backends/local-light/local-light-copy.ts";

const SCRIPT = fileURLToPath(import.meta.url);
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SCENARIOS = ["contention", "cold", "signup"] as const;
type Scenario = (typeof SCENARIOS)[number];
const MODES = ["off", "on"] as const satisfies readonly LocalLightQueryWorker[];
// The weights every scenario loads: the seeded encoder and reranker.
const MODELS = LOCAL_LIGHT_SEED_ROWS.map((row) => row.model);
const QUERY = "a lighthouse keeper who writes letters to the sea";
// Long enough after an indexing call is submitted for it to be inside the native model: nothing else is queued.
const ACTIVE_DELAY_MS = 500;
const WARM_QUERIES = 5;
const CONTENTION_ROUNDS = 3;
const SIGNUP_QUERY_GAP_MS = 100;
const SEARCH_RETRY_MS = 100;
const SEARCH_GIVE_UP_MS = 60_000;
const KIB_PER_GIB = 1_048_576;
const GIB_DIGITS = 3;
const OWNER = handleSchema.parse("measure-owner");
const JOINER = handleSchema.parse("measure-joiner");

function flag(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
}

function parsed<T extends string>(name: string, allowed: readonly T[]): T {
  const value = flag(name);
  const found = allowed.find((member) => member === value);
  if (found === undefined) {
    throw new Error(`--${name} must be one of ${allowed.join(", ")}`);
  }
  return found;
}

// Resident memory from the kernel's own accounting: VmRSS now, VmHWM the peak. It covers every worker thread.
async function memory(): Promise<{ readonly rssGiB: number; readonly peakGiB: number }> {
  const status = await readFile("/proc/self/status", "utf8");
  const kib = (key: string): number => Number(new RegExp(`^${key}:\\s+(\\d+) kB`, "mu").exec(status)?.[1] ?? Number.NaN);
  const giB = (value: number): number => Number((value / KIB_PER_GIB).toFixed(GIB_DIGITS));
  return { rssGiB: giB(kib("VmRSS")), peakGiB: giB(kib("VmHWM")) };
}

// The host as a run starts: the one-minute load and the memory the kernel says is available.
async function host(): Promise<{ readonly load1: number; readonly availableGiB: number }> {
  const meminfo = await readFile("/proc/meminfo", "utf8");
  const available = Number(/^MemAvailable:\s+(\d+) kB/mu.exec(meminfo)?.[1] ?? Number.NaN);
  return { load1: Number((loadavg()[0] ?? Number.NaN).toFixed(2)), availableGiB: Number((available / KIB_PER_GIB).toFixed(GIB_DIGITS)) };
}

// Linux reports thread CPU time in clock ticks of 10 ms (USER_HZ 100).
const MS_PER_TICK = 10;
const STAT_UTIME_FIELD = 13;
const STAT_STIME_FIELD = 14;
const BUSIEST_THREADS = 6;

// CPU time of each thread of this process, keyed by thread id. Worker threads start in order, so the pool's shared worker
// has a lower id than its query worker.
async function threadCpu(): Promise<Map<number, { readonly name: string; readonly ms: number }>> {
  const threads = new Map<number, { readonly name: string; readonly ms: number }>();
  for (const tid of await readdir("/proc/self/task")) {
    const stat = await readFile(`/proc/self/task/${tid}/stat`, "utf8").catch(() => "");
    const name = (await readFile(`/proc/self/task/${tid}/comm`, "utf8").catch(() => "")).trim();
    // The name field is parenthesized and may hold spaces, so the numeric fields are counted after its close.
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const ticks = Number(fields[STAT_UTIME_FIELD - 2]) + Number(fields[STAT_STIME_FIELD - 2]);
    if (Number.isFinite(ticks)) {
      threads.set(Number(tid), { name, ms: ticks * MS_PER_TICK });
    }
  }
  return threads;
}

// The threads that used the most CPU between two readings.
function busiest(
  before: Map<number, { readonly name: string; readonly ms: number }>,
  after: Map<number, { readonly name: string; readonly ms: number }>,
): { readonly tid: number; readonly name: string; readonly ms: number }[] {
  return [...after]
    .map(([tid, { name, ms }]) => ({ tid, name, ms: ms - (before.get(tid)?.ms ?? 0) }))
    .toSorted((a, b) => b.ms - a.ms)
    .slice(0, BUSIEST_THREADS);
}

const round = (ms: number): number => Number(ms.toFixed(1));

async function timed<T>(run: () => Promise<T>): Promise<{ readonly ms: number; readonly value: T }> {
  const start = performance.now();
  const value = await run();
  return { ms: round(performance.now() - start), value };
}

type Built = Awaited<ReturnType<typeof createServices>>;
type Roles = ReturnType<Built["runtime"]["roleClientsFor"]>;

interface Measured {
  readonly built: Built;
  readonly roles: Roles;
  readonly signal: AbortSignal;
  readonly principalOf: ReturnType<typeof createHostPrincipalResolver>;
}

interface ContentionRound {
  readonly queryMs: number;
  readonly submittedAfterIndexingMs: number;
  readonly indexingMs: number;
  readonly queryFinishedBeforeIndexing: boolean;
}

const queryOf = (clients: Roles, signal: AbortSignal): Promise<unknown> => clients.embed(QUERY, { signal, inputType: "query" });

// No finished-load record in this tree, so nothing warmed: the first query pays every load it needs.
async function coldRun({ roles, signal }: Measured): Promise<object> {
  const first = await timed(() => queryOf(roles, signal));
  const second = await timed(() => queryOf(roles, signal));
  return { firstQueryMs: first.ms, warmQueryMs: second.ms, memory: await memory() };
}

async function contentionRun({ roles, signal }: Measured): Promise<object> {
  const warm: number[] = [];
  for (let index = 0; index < WARM_QUERIES; index += 1) {
    warm.push((await timed(() => queryOf(roles, signal))).ms);
  }
  const cards = DEFAULT_CHARACTER_CARDS.map((card) =>
    buildCardEmbedText({
      name: card.input.name,
      description: card.input.description,
      personality: card.input.personality ?? null,
      scenario: card.input.scenario ?? null,
      greetings: card.input.greetings ?? [],
    }),
  );
  const rounds: ContentionRound[] = [];
  for (let index = 0; index < CONTENTION_ROUNDS; index += 1) {
    const indexingStart = performance.now();
    let indexingDoneAt: number | undefined;
    const indexing = roles.embed(cards, { signal }).then(() => {
      indexingDoneAt = performance.now();
    });
    await delay(ACTIVE_DELAY_MS);
    const submittedAt = performance.now();
    const queried = await timed(() => queryOf(roles, signal));
    const queryDoneAt = performance.now();
    await indexing;
    rounds.push({
      queryMs: queried.ms,
      submittedAfterIndexingMs: round(submittedAt - indexingStart),
      indexingMs: round((indexingDoneAt ?? Number.NaN) - indexingStart),
      queryFinishedBeforeIndexing: indexingDoneAt === undefined || queryDoneAt < indexingDoneAt,
    });
  }
  return { cards: cards.length, warmQueryMs: warm, rounds };
}

// A new account joins a booted box whose owner's models are warm: query embeds run while its sign-up seed does, then
// its first search is retried until it answers.
async function signupRun({ built, signal, principalOf }: Measured): Promise<object> {
  const signupStart = performance.now();
  const at = (): number => round(performance.now() - signupStart);
  const cpuBefore = await threadCpu();
  const joiner = await principalOf(await built.sessions.ensureUser(JOINER));
  const joinerRoles = built.runtime.roleClientsFor(joiner);
  const seeding = { done: false };
  const seed = built.backgroundSeeder
    .ensureSeeded(joiner)
    .then(() => built.contentSeeder.ensureSeeded(joiner))
    .then(() => {
      seeding.done = true;
    });
  const queries: { readonly atMs: number; readonly ms: number }[] = [];
  while (!seeding.done) {
    const startedAt = at();
    queries.push({ atMs: startedAt, ms: (await timed(() => queryOf(joinerRoles, signal))).ms });
    await delay(SIGNUP_QUERY_GAP_MS);
  }
  await seed;
  const seedMs = at();
  const seedThreadCpuMs = busiest(cpuBefore, await threadCpu());
  // The joiner is a stored account, not a request, so its searches spend only after a fresh enabled read.
  const ownerId = await admitFunder(createResolveUserEnabled(built.sessions), joiner.userId);
  if (ownerId === null) {
    throw new Error("measure: the joining account is disabled");
  }
  return { seedMs, seedThreadCpuMs, queries, ...(await firstSearches({ built, signal, ownerId, at })) };
}

// Retry the account's first search until it answers, and keep each change in which of its spaces is moving.
async function firstSearches(input: {
  readonly built: Built;
  readonly signal: AbortSignal;
  readonly ownerId: AdmittedFunder;
  readonly at: () => number;
}): Promise<object> {
  const { built, signal, ownerId, at } = input;
  const searches: { readonly atMs: number; readonly ms: number; readonly outcome: string }[] = [];
  const spaces: { readonly atMs: number; readonly status: string }[] = [];
  while (true) {
    const startedAt = at();
    const attempt = await timed(() =>
      built.services.search.search({ signal, ownerId, query: QUERY, topN: 5, over: "characters", scope: { kind: "owner" }, rerank: false }).then(
        () => "ok",
        (error: unknown) => (typeof error === "object" && error !== null && "code" in error ? String(error.code) : String(error)),
      ),
    );
    searches.push({ atMs: startedAt, ms: attempt.ms, outcome: attempt.value });
    const status = JSON.stringify(await built.services.search.spaceStatus({ ownerId }));
    if (spaces.at(-1)?.status !== status) {
      spaces.push({ atMs: at(), status });
    }
    if (attempt.value === "ok" || startedAt > SEARCH_GIVE_UP_MS) {
      return { searches, spaces };
    }
    await delay(SEARCH_RETRY_MS);
  }
}

// ── child: one scenario in this process ─────────────────────────────────────────────────────────────────────────────

async function child(scenario: Scenario, mode: LocalLightQueryWorker, cacheDir: string): Promise<unknown> {
  const scratch = await mkdtemp(join(tmpdir(), "orb-measure-query-"));
  process.chdir(scratch);
  const db = await createDb(pathToFileURL(join(scratch, "measure.sqlite")).href);
  await runMigrations(db, join(ROOT, "packages/db/src/migrations"));
  const buddyDb = await createBuddyDb(pathToFileURL(join(scratch, "measure-buddy.sqlite")).href);
  await runMigrations(buddyDb, join(ROOT, "packages/db/src/buddy/migrations"));
  const seams = createProcessSeams();
  const built = await createServices({
    ...seams,
    audit: createAuditWiring(databaseHandle(db), seams.idSource, seams.logger),
    db: databaseHandle(db),
    buddyDb: buddyDatabaseHandle(buddyDb),
    now: Date.now,
    ownerId: undefined,
    rolePolicy: createSessionsRolePolicy({ ...env, [OWNER_HANDLES_KEY]: OWNER }),
    secretBoxKey: null,
    sessionSecret: null,
    sessionsCrypto: SessionsCrypto.production(),
    casDir: join(scratch, "cas"),
    variantDir: join(scratch, "variants"),
    serverRestart: UNSUPERVISED_RESTART,
    share: NO_SHARE_RELAY,
    providerSeams: { localLight: { cacheDir, device: "cpu", embedDtype: "q8", allowRemoteModels: false, queryWorker: mode } },
  });
  const signal = new AbortController().signal;
  const principalOf = createHostPrincipalResolver(built.sessions);
  try {
    const owner = await principalOf(await built.sessions.ensureUser(OWNER));
    if (scenario === "signup") {
      // As a booted box does: the jobs run the embed sweeps a sign-up starts.
      built.startJobs();
    } else {
      // Only the indexing this script starts runs, so a query meets exactly the call it submitted.
      await built.services.settings.updateAppSettings({ principal: owner, partial: { corpusAutoindex: false } });
    }
    const roles = built.runtime.roleClientsFor(owner);
    const encoder = await roles.resolved("embed", signal);
    if (encoder === null) {
      throw new Error("the owner has no local encoder");
    }
    const measured: Measured = { built, roles, signal, principalOf };
    if (scenario === "cold") {
      return { scenario, mode, ...(await coldRun(measured)) };
    }
    // The warm-up a booted box runs: every worker loads the encoder before the measured calls.
    const warmed = await timed(() => built.runtime.localLight.readiness.warm({ slot: "embed", modelId: encoder.model }));
    await built.settleBackground();
    const steady = await memory();
    const result = scenario === "contention" ? await contentionRun(measured) : await signupRun(measured);
    return { scenario, mode, warmLoadMs: warmed.ms, steady, ...result, memory: await memory() };
  } finally {
    await built[Symbol.asyncDispose]();
    await rm(scratch, { recursive: true, force: true });
  }
}

// ── parent: scratch trees, pinned children, the report files ────────────────────────────────────────────────────────

// Link every file of the measured models into `tree`, with or without the records a finished load leaves.
async function linkTree(source: string, tree: string, withRecords: boolean): Promise<void> {
  for (const model of MODELS) {
    const walk = async (directory: string): Promise<void> => {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const from = join(directory, entry.name);
        if (entry.isDirectory()) {
          await walk(from);
        } else if (withRecords || !entry.name.startsWith(LOADED_MARKER_PREFIX)) {
          const to = join(tree, relative(source, from));
          await mkdir(dirname(to), { recursive: true });
          await symlink(from, to);
        }
      }
    };
    await walk(join(source, model));
  }
}

function runChild(scenario: Scenario, mode: LocalLightQueryWorker, cacheDir: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [SCRIPT, `--child=${scenario}`, `--mode=${mode}`, `--cache=${cacheDir}`], {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "inherit"],
    });
    let out = "";
    proc.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString();
    });
    proc.on("error", reject);
    proc.on("exit", (code) => {
      const last = out.trim().split("\n").at(-1) ?? "";
      if (code !== 0 || !last.startsWith("{")) {
        reject(new Error(`${scenario}/${mode} exited ${String(code)}`));
        return;
      }
      resolve(JSON.parse(last));
    });
  });
}

type Runs = Record<LocalLightQueryWorker, Record<Scenario, { readonly host: unknown; readonly result: unknown }[]>>;

async function runAll(input: { readonly repeats: number; readonly scenarios: readonly Scenario[]; readonly trees: string }): Promise<Runs> {
  const runs: Runs = { off: { contention: [], cold: [], signup: [] }, on: { contention: [], cold: [], signup: [] } };
  for (let repeat = 0; repeat < input.repeats; repeat += 1) {
    for (const scenario of input.scenarios) {
      for (const mode of MODES) {
        process.stderr.write(`run ${String(repeat + 1)}/${String(input.repeats)} ${scenario} queryWorker=${mode}\n`);
        const before = await host();
        const tree = join(input.trees, scenario === "cold" ? "cold" : "warm");
        runs[mode][scenario].push({ host: before, result: await runChild(scenario, mode, tree) });
      }
    }
  }
  return runs;
}

async function parent(): Promise<void> {
  const source = flag("cache");
  if (source === undefined) {
    throw new Error("--cache=<model cache dir> is required");
  }
  const repeats = Number(flag("repeats") ?? "3");
  const out = flag("out") ?? join(ROOT, "reports/alpha-product-completion");
  const only = flag("only") === undefined ? undefined : parsed("only", SCENARIOS);
  const scenarios = only === undefined ? SCENARIOS : [only];
  const trees = await mkdtemp(join(tmpdir(), "orb-measure-trees-"));
  try {
    await linkTree(source, join(trees, "warm"), true);
    await linkTree(source, join(trees, "cold"), false);
    const runs = await runAll({ repeats, scenarios, trees });
    const conditions = {
      harness: "scripts/measure-local-light-query.ts",
      command: `pnpm measure:local-light-query --cache=<model cache> --repeats=${String(repeats)}`,
      cpusAvailable: availableParallelism(),
      encoder: "jinaai/jina-clip-v2 q8, cached weights",
      indexingText: "production seed-card embed text (DEFAULT_CHARACTER_CARDS through buildCardEmbedText)",
      activeDelayMs: ACTIVE_DELAY_MS,
      freshProcessPerRun: true,
      pageCacheCleared: false,
    };
    await mkdir(out, { recursive: true });
    const write = (name: string, body: unknown): Promise<void> => writeFile(join(out, name), `${JSON.stringify(body, null, 2)}\n`);
    // A run of one scenario writes only that scenario's report, so it never empties another's.
    if (scenarios.includes("contention") || scenarios.includes("cold")) {
      await write("query-worker-shared.json", { conditions, queryWorker: "off", contention: runs.off.contention, cold: runs.off.cold });
      await write("query-worker-dedicated.json", { conditions, queryWorker: "on", contention: runs.on.contention, cold: runs.on.cold });
    }
    if (scenarios.includes("signup")) {
      await write("query-priority-remeasurement.json", { conditions, signup: { off: runs.off.signup, on: runs.on.signup } });
    }
    process.stderr.write(`wrote the reports to ${out}\n`);
  } finally {
    await rm(trees, { recursive: true, force: true });
  }
}

const scenarioArg = flag("child");
if (scenarioArg === undefined) {
  await parent();
} else {
  const result = await child(parsed("child", SCENARIOS), parsed("mode", MODES), flag("cache") ?? "");
  process.stdout.write(`${JSON.stringify(result)}\n`);
}
