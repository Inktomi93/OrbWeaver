// The run: boot the stage, then for each route bind one probe connection as the chat connection, run every
// selected case on it, print one line per case, and restore the binding and remove every probe row, on a stop signal
// too. A run holds its band's run lock throughout, so a second run on the same stage is refused, never interleaved.
import process from "node:process";
import { cacheMinTokensOf } from "@orb/contracts/inference";
import { clampRateLimit } from "@orb/contracts/settings";
import { print } from "../../floor/artifacts/artifacts.ts";
import { refuseDirectInvocation } from "../../floor/cli/entrypoint.ts";
import { EXIT } from "../../floor/cli/exit-contract.ts";
import { warn } from "../../floor/cli/log.ts";
import type { OrbApi } from "../../floor/http/stage-trpc.ts";
import { connectOrb } from "../../floor/http/stage-trpc.ts";
import { DirLockTimeoutError, holdDirLock } from "../../floor/process/dir-lock.ts";
import type { EnvFile } from "../../floor/process/operator-keys.ts";
import { operatorKey, readMainEnv } from "../../floor/process/operator-keys.ts";
import { printVerdict } from "../../floor/verdict/evidence.ts";
import type { RoomRun } from "../contract/plan.ts";
import type { CacheCase, CacheCheckOptions, CacheRoute, CaseOutcome, RouteRefusal, RouteSpec } from "../contract/types.ts";
import { parseCacheCheckArgs } from "../lib/argv.ts";
import { REPLY_MAX_TOKENS, roomRuns, routeTurnRequests } from "../lib/fixture.ts";
import { missingCredential, ROUTE_SPECS } from "../lib/routes.ts";
import { CACHE_READ_FLOOR, formatOutcome, formatSpend, judgeCase, runVerdict } from "../lib/verdict.ts";
import type { ProbeRows, StopHost } from "./drive.ts";
import { PROBE_PREFIX, ProbeRun, runRoom } from "./drive.ts";
import type { CacheCheckStage } from "./stage.ts";
import { bootStage, CACHE_CHECK_TOOL as TOOL } from "./stage.ts";

refuseDirectInvocation(import.meta.url, "pnpm cache:check");

// A run never waits for the band: the run holding it is minutes from done.
const NO_WAIT_MS = 0;
const CHAT_TASK = "chat";
const RUN_ID_RADIX = 36;

function warnLeftover(leftover: string): void {
  warn(`[${TOOL}] probe row not removed: ${leftover}`);
}

type CredentialId = Awaited<ReturnType<OrbApi["credentials"]["add"]["mutate"]>>["id"];

/** A route ready to run, or the refusal every case on it prints. */
type RoutePrep = { readonly kind: "ready"; readonly cacheMinTokens: number } | ({ readonly kind: "refused" } & RouteRefusal);

/** The credential a route runs on: a probe key (added now, removed after), or for an optional route a
 *  credential of its provider already in the stage DB (used, never removed). */
async function routeCredential(api: OrbApi, spec: RouteSpec, key: string | null, rows: ProbeRows): Promise<CredentialId | null> {
  if (key !== null) {
    const added = await api.credentials.add.mutate({ provider: spec.providerId, label: `${PROBE_PREFIX} probe`, key });
    rows.add(() => api.credentials.remove.mutate({ credentialId: added.id }));
    return added.id;
  }
  if (spec.required) {
    return null;
  }
  const stored = (await api.credentials.list.query()).find((c) => c.provider === spec.providerId && c.revokedAt === null);
  return stored?.id ?? null;
}

async function prepareRoute(api: OrbApi, spec: RouteSpec, key: string | null, rows: ProbeRows): Promise<RoutePrep> {
  if (!(await api.credentials.storageStatus.query()).enabled) {
    return {
      kind: "refused",
      verdict: "ERROR",
      reason: "credential storage is off on the stage (booted without CREDENTIALS_KEY); run `pnpm snap --stage-down` and retry",
    };
  }
  const credentialId = await routeCredential(api, spec, key, rows);
  if (credentialId === null) {
    return { kind: "refused", ...missingCredential(spec) };
  }
  const connection = await api.connection.create.mutate({
    label: `${PROBE_PREFIX} ${spec.providerId}`,
    providerId: spec.providerId,
    credentialId,
    baseUrl: null,
    model: spec.model,
  });
  rows.add(() => api.connection.remove.mutate({ connectionId: connection.id }));
  const read = await api.connection.capabilities.query({ reach: "full", connectionId: connection.id });
  if (read.state === "no-server-url") {
    return { kind: "refused", verdict: "ERROR", reason: `${spec.providerId} names no server URL; nothing to measure` };
  }
  const { capability } = read;
  if (capability.kind !== "generation" || capability.generation.turns?.explicitPromptCache !== true) {
    return { kind: "refused", verdict: "ERROR", reason: `${spec.model} on ${spec.providerId} states no explicit prompt cache; nothing to measure` };
  }
  // The probe connection becomes the chat connection for the run; the previous binding comes back after.
  const previous = (await api.connection.listBindings.query()).find((b) => b.task === CHAT_TASK)?.binding?.connectionId ?? null;
  await api.connection.setBinding.mutate({ task: CHAT_TASK, connectionId: connection.id });
  rows.add(() => api.connection.setBinding.mutate({ task: CHAT_TASK, connectionId: previous }));
  // A reply's output ceiling is a preset knob: the probe's own preset carries it for the run, and the prior default comes back after.
  const priorDefaultPresetId = (await api.settings.getUserSettings.query()).config.seeds.defaultPresetId;
  const preset = await api.preset.create.mutate({ name: `${PROBE_PREFIX} ${spec.providerId}`, kind: "chat" });
  rows.add(() => api.preset.remove.mutate({ id: preset.id }));
  await api.preset.update.mutate({ id: preset.id, config: { ...preset.config, params: { ...preset.config.params, maxOutputTokens: REPLY_MAX_TOKENS } } });
  await api.settings.updateUserSettingsSection.mutate({ section: "seeds", patch: { defaultPresetId: preset.id } });
  rows.add(() => api.settings.updateUserSettingsSection.mutate({ section: "seeds", patch: { defaultPresetId: priorDefaultPresetId } }));
  return { kind: "ready", cacheMinTokens: cacheMinTokensOf(capability.generation) };
}

async function judgeRoom(
  api: OrbApi,
  prep: Extract<RoutePrep, { kind: "ready" }>,
  key: { readonly route: CacheRoute; readonly roomRun: RoomRun },
  probe: { readonly tag: string; readonly rows: ProbeRows; readonly replyCosts: (number | null)[] },
): Promise<CaseOutcome[]> {
  const { route, roomRun } = key;
  const result = await runRoom(api, roomRun, { tag: probe.tag, rows: probe.rows });
  probe.replyCosts.push(...result.prefixCosts);
  return result.cases.map((r): CaseOutcome => {
    if ("error" in r) {
      return { route, case: r.case, verdict: "ERROR", reason: r.error };
    }
    probe.replyCosts.push(...r.run.replyCosts);
    const judged = judgeCase({ calls: r.run.calls, floor: CACHE_READ_FLOOR, cacheMinTokens: prep.cacheMinTokens });
    return "worst" in judged ? { route, case: r.case, ...judged, knownCause: ROUTE_SPECS[route].knownFailures[r.case] } : { route, case: r.case, ...judged };
  });
}

async function runRoute(
  api: OrbApi,
  route: CacheRoute,
  cases: readonly CacheCase[],
  ctx: { runId: string; mainEnv: EnvFile; leftovers: string[]; probes: ProbeRun },
): Promise<CaseOutcome[]> {
  const spec = ROUTE_SPECS[route];
  const rows = ctx.probes.open();
  const outcomes: CaseOutcome[] = [];
  const replyCosts: (number | null)[] = [];
  try {
    const prep = await prepareRoute(api, spec, operatorKey(spec.credentialEnv, ctx.mainEnv), rows);
    for (const roomRun of roomRuns(cases)) {
      const judged =
        prep.kind === "ready"
          ? await judgeRoom(api, prep, { route, roomRun }, { tag: `${ctx.runId}-${route}-${roomRun.room}`, rows, replyCosts })
          : roomRun.cases.map((c): CaseOutcome => ({ route, case: c, verdict: prep.verdict, reason: prep.reason }));
      for (const outcome of judged) {
        for (const line of formatOutcome(outcome)) {
          print(line);
        }
        outcomes.push(outcome);
      }
    }
    if (replyCosts.length > 0) {
      print(formatSpend(route, replyCosts));
    }
  } finally {
    ctx.leftovers.push(...(await ctx.probes.close(rows)));
  }
  return outcomes;
}

/** Raise the stage's per-user ai-turn cap by every turn request the run makes, so no case trips the stage's own rate
 *  limit, and register the restore of the stored cap override. The stage is the only deployment this touches: the
 *  cap is its own app setting, written through its admin verb, and the run's probe user is its only user. The added
 *  headroom covers turns an earlier run left inside the current window. The stored value is the original only
 *  because the run holds the band's run lock: an overlapping run would read this run's raise as its original. */
async function raiseTurnCap(api: OrbApi, turns: number, rows: ProbeRows): Promise<void> {
  const { resolved, overrides } = await api.settings.getAppSettingsWithOverrides.query();
  const stored = overrides.rateLimits ?? null;
  const raised = clampRateLimit(resolved.rateLimits.aiTurn + turns);
  if (raised === null) {
    return;
  }
  await api.settings.updateAppSettings.mutate({ partial: { rateLimits: { ...stored, aiTurn: raised } } });
  // The settings merge recurses into the cap object, so the restore clears it whole, then writes back what was stored.
  rows.add(async () => {
    await api.settings.updateAppSettings.mutate({ partial: { rateLimits: null } });
    if (stored !== null) {
      await api.settings.updateAppSettings.mutate({ partial: { rateLimits: stored } });
    }
  });
}

/** The box-facing half of a run: the main checkout's env, the stage, and the process a stop arrives through. Every
 *  caller but a test takes {@link LIVE_RUN_SEAMS}. */
export interface CacheCheckSeams {
  readonly mainEnv: () => EnvFile;
  readonly bootStage: (options: CacheCheckOptions, mainEnv: EnvFile) => Promise<CacheCheckStage>;
  readonly host: StopHost;
}

const LIVE_RUN_SEAMS: CacheCheckSeams = {
  mainEnv: readMainEnv,
  bootStage,
  host: {
    on: (signal, listener) => process.on(signal, listener),
    off: (signal, listener) => process.off(signal, listener),
    exit: (code) => process.exit(code),
  },
};

/** The whole check. Returns the house exit: 0 every judged case passed, 1 a case failed, 2 a case or the stage
 *  could not measure (or probe rows were left behind), 3 misuse. */
export async function runCacheCheck(argv: readonly string[], seams: CacheCheckSeams = LIVE_RUN_SEAMS): Promise<number> {
  const options = parseCacheCheckArgs(argv);
  const mainEnv = seams.mainEnv();
  const stage = await seams.bootStage(options, mainEnv);
  // Two runs on one band would rebind each other's chat connection and default preset and restore each other's raise
  // as the original cap, so a second run is refused while the first holds the band.
  let runLock: Disposable;
  try {
    runLock = holdDirLock(stage.runLockPath, `the ${TOOL} run already on this stage`, NO_WAIT_MS);
  } catch (error) {
    if (error instanceof DirLockTimeoutError) {
      warn(`[${TOOL}] another run holds this stage; wait for it to finish (${error.message})`);
      return EXIT.toolError;
    }
    throw error;
  }
  using _runLock = runLock;
  const host: StopHost = {
    ...seams.host,
    // An exit skips every `using` disposal, so the stop path frees the band itself.
    exit: (code) => {
      runLock[Symbol.dispose]();
      seams.host.exit(code);
    },
  };
  using probes = new ProbeRun(host, warnLeftover);
  const api = connectOrb(stage.baseUrl);
  const runId = Date.now().toString(RUN_ID_RADIX);
  const leftovers: string[] = [];
  const outcomes: CaseOutcome[] = [];
  const stageRows = probes.open();
  try {
    const turns = options.routes.length * routeTurnRequests(options.cases);
    await raiseTurnCap(api, turns, stageRows);
    for (const route of options.routes) {
      outcomes.push(...(await runRoute(api, route, options.cases, { runId, mainEnv, leftovers, probes })));
    }
  } finally {
    leftovers.push(...(await probes.close(stageRows)));
  }
  for (const leftover of leftovers) {
    warnLeftover(leftover);
  }
  return printVerdict(TOOL, runVerdict(outcomes, leftovers.length));
}
