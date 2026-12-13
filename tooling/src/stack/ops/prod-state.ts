// The prod launcher's OBSERVATION half: where its state lives on disk, what env/port it resolves, and
// what it can prove about whoever holds the port right now. Nothing here spawns or kills.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { isPlainObject } from "@orb/kit/guards";
import { budgets } from "@orb/tooling/floor/host/load-budget";
import { print, REPO_ROOT } from "../../floor/artifacts/artifacts.ts";
import { refuseDirectInvocation } from "../../floor/cli/entrypoint.ts";
import { listeningPids, socketTableOrThrow } from "../../floor/host/platform.ts";
import { DEV_PORTS } from "../../floor/host/ports.ts";
import type { DebugPosture, InstanceClassification, ObservedInstance, ProdRecord } from "../contract/types.ts";
import { envFilePath, parseEnvText, readEnvText } from "../lib/env-file.ts";
import { classifyInstance } from "../lib/identity.ts";
import { parseProdRecord } from "../lib/prod-record.ts";
import { PORT_ENV, RUN_DIR_ENV, stackRunDir } from "../lib/stack-plan.ts";
import { classifyDebugPosture } from "../lib/verdicts.ts";

refuseDirectInvocation(import.meta.url, "pnpm stack <verb> prod");

const DEFAULT_PORT = DEV_PORTS.server;
// A CEILING, load-scaled through the one policy: the literal is the QUIET-BOX base.
const CEILINGS_MS = budgets({ probeTimeout: 2000 });
export const POLL_INTERVAL_MS = 500;
export const MS_PER_SECOND = 1000;

function errnoIs(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

// biome-ignore lint/style/noProcessEnv: runSetup retains this live bag across awaiting input and re-reads AUTH_MODE afterward; even a call-time inheritedProcessEnv snapshot would freeze that second observation.
export const AMBIENT = process.env;

export function runDir(): string {
  return stackRunDir(REPO_ROOT, AMBIENT[RUN_DIR_ENV]);
}

export const PIDFILE = (): string => join(runDir(), "prod.json");
export const LOG_PATH = (): string => join(runDir(), "prod.log");
export const TOKEN_PATH = (): string => join(runDir(), "debug-token");
export const LOCK_PATH = (): string => join(runDir(), "prod.spawn.lock");

export function log(msg: string): void {
  print(`stack[prod]: ${msg}`);
}

/** The final `RESULT stack …` machine line (probe convention: the LAST line is the parseable one). */
export function result(line: string): void {
  print(`\nRESULT stack ${line}`);
}

// ── env + port resolution (must MATCH foundation/env, which loads .env with override:true) ───────────

/** The app's `.env`: the file foundation/env loads from the repo root, where every launcher starts the server. */
export const ENV_FILE_PATH = (repoRoot = REPO_ROOT): string => envFilePath(repoRoot);

export function readEnvFile(repoRoot = REPO_ROOT): Readonly<Record<string, string | undefined>> {
  return parseEnvText(readEnvText(ENV_FILE_PATH(repoRoot)) ?? "");
}

/** The port the server will ACTUALLY bind. `.env` wins over the shell — the same precedence
 *  foundation/env applies — so probing the shell's PORT alone would watch the wrong socket. */
export function resolvePort(fileEnv: Readonly<Record<string, string | undefined>>): number {
  const raw = fileEnv[PORT_ENV] ?? AMBIENT[PORT_ENV];
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_PORT;
}

// ── probes ───────────────────────────────────────────────────────────────────────────────────────────

async function probeHealthz(port: number): Promise<{ healthy: boolean; harness: boolean | null }> {
  // healthy:false is data classifyInstance reads: nothing listening and unhealthy is absent, a live recorded pid that does not answer is ours-unhealthy (both `classifyInstance` in `tooling/src/stack/lib/identity.ts`), and status prints healthz unreachable (doStatus in prod-down.ts). Ownership comes from pid identity, never from health. Ends if unhealthy can authorize ownership.
  try {
    const res = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(CEILINGS_MS.probeTimeout) });
    if (!res.ok) {
      return { healthy: false, harness: null };
    }
    const body: unknown = await res.json();
    const harness = isPlainObject(body) ? body["harness"] : undefined;
    return { healthy: true, harness: typeof harness === "boolean" ? harness : null };
  } catch {
    return { healthy: false, harness: null };
  }
}

/** Read the operator debug token WITHOUT minting one — the minting path mints on miss, which a probe must
 *  never do. Returns null when no token is on disk (debug not armed). */
function readDebugToken(): string | null {
  try {
    const token = readFileSync(TOKEN_PATH(), "utf8").trim();
    return token.length > 0 ? token : null;
  } catch (error) {
    if (errnoIs(error, "ENOENT")) {
      return null;
    }
    throw error;
  }
}

/** Credential-free posture classification — never presents the token (see {@link observe} #1). */
export async function probeDebugPosture(port: number): Promise<DebugPosture> {
  // an unanswered probe is the "unknown" posture: `debugPostureText` in `tooling/src/stack/lib/verdicts.ts` words it for the operator (printed at doStatus in prod-down.ts and reportDebugPosture in prod-support.ts), and observe presents no token unless the posture is token or open (observe in prod-state.ts). Ends if unknown can authorize control.
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/_debug/info`, { signal: AbortSignal.timeout(CEILINGS_MS.probeTimeout) });
    return classifyDebugPosture(res.status);
  } catch {
    return "unknown";
  }
}

/** The token-bearing pid read (see {@link observe} #2). Null when no token is on disk or the gate refuses it. */
async function probeDebugPid(port: number): Promise<number | null> {
  const token = readDebugToken();
  if (token === null) {
    return null;
  }
  const res = await fetch(`http://127.0.0.1:${port}/api/_debug/info`, {
    headers: { "x-debug-token": token },
    signal: AbortSignal.timeout(CEILINGS_MS.probeTimeout),
  });
  if (!res.ok) {
    return null;
  }
  const body: unknown = await res.json();
  const pid = isPlainObject(body) ? body["pid"] : undefined;
  return typeof pid === "number" ? pid : null;
}

/** The socket table's owner of `port`, or null when it is free. An unreadable table, or a port bound by an owner
 *  the OS will not name, throws: a null here reads as "not bound", and the identity verdict built on it would be a
 *  guess. */
function listenerPid(port: number): number | null {
  const owner = socketTableOrThrow(listeningPids()).get(port);
  if (owner?.kind === "unknown") {
    throw new Error(`:${String(port)} is bound, but the OS names no owner for it; the prod instance cannot be identified`);
  }
  return owner === undefined ? null : owner.pid;
}

export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (errnoIs(error, "ESRCH")) {
      return false;
    }
    if (errnoIs(error, "EPERM")) {
      return true;
    }
    throw error;
  }
}

/** Who holds `port`. The debug surface is asked TWO questions in TWO requests, because they are different questions:
 *
 *  1. POSTURE — is the surface reachable WITHOUT a credential? A credential-free GET: 404 = off, 401 = the
 *     token gate is armed (normal), 200 = reachable un-credentialed (post-AUTHFIX-2 an anomaly to
 *     investigate). This request MUST stay credential-free — presenting a token would turn every armed
 *     stack into a 200 and destroy the question.
 *  2. PID — what process is serving? The pid body sits BEHIND the gate, so the un-credentialed posture
 *     fetch cannot read it. Present `x-debug-token` and, on 200, the body carries the SERVING PROCESS'S
 *     OWN `pid`, which then wins over the socket table's owner. Skipped when the surface is off, no token
 *     is on disk, or the socket table does not name `record.pid` as the port's owner.
 *
 *  SECURITY: the token unlocks /api/_debug, and anything can answer 401 on a port — another local user can
 *  bind it while prod is down. So the OS socket table, never the HTTP answer, decides whether the listener
 *  is the process this tool spawned, and only that process is ever shown the token. A same-user process
 *  that passes this check could already read the 0600 token file. */
export async function observe(port: number, record: ProdRecord | null): Promise<ObservedInstance & { readonly posture: DebugPosture }> {
  const health = await probeHealthz(port);
  const posture = await probeDebugPosture(port);
  const owner = listenerPid(port);
  const armed = posture === "token" || posture === "open";
  const servedPid = armed && record !== null && owner === record.pid ? await probeDebugPid(port) : null;
  return {
    healthy: health.healthy,
    harness: health.harness,
    listenerPid: servedPid ?? owner,
    posture,
  };
}

export function readRecord(): ProdRecord | null {
  try {
    return parseProdRecord(readFileSync(PIDFILE(), "utf8"));
  } catch (error) {
    if (errnoIs(error, "ENOENT")) {
      return null;
    }
    throw error;
  }
}

export async function classify(
  port: number,
): Promise<{ record: ProdRecord | null; observed: ObservedInstance & { readonly posture: DebugPosture }; classification: InstanceClassification }> {
  const record = readRecord();
  const observed = await observe(port, record);
  return { record, observed, classification: classifyInstance({ record, observed, recordProcessAlive: record !== null && processAlive(record.pid) }) };
}
