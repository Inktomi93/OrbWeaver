// The prod launcher's SHARED READERS: client-bundle freshness, the prod log tail, the pidfile, uptime,
// the mint-once debug token, and the stop of a boot that failed. No verb lives here — up/restart are ops/prod-up.ts, down/status are
// ops/prod-down.ts, and both import from this file.
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { MS_PER_SECOND } from "@orb/kit/time";
import { REPO_ROOT } from "../../floor/artifacts/artifacts.ts";
import { refuseDirectInvocation } from "../../floor/cli/entrypoint.ts";
import type { ProcessGroup, ProcessGroupDeps } from "../../floor/process/proc.ts";
import { captureProcessGroup, runNicedSync } from "../../floor/process/proc.ts";
import type { DistVerdict, ProdRecord } from "../contract/types.ts";
import { mayRemovePidfile } from "./prod-record.ts";
import { LOG_PATH, log, PIDFILE, POLL_INTERVAL_MS, probeDebugPosture, readRecord, runDir, TOKEN_PATH } from "./prod-state.ts";
import type { SourceScanReads } from "./source-scan.ts";
import { newestSourceEntries } from "./source-scan.ts";
import { CLIENT_DIST_INDEX_REL } from "./spawn-plan.ts";
import { classifyDist, debugPostureText } from "./verdicts.ts";

refuseDirectInvocation(import.meta.url, "pnpm stack <verb> prod");

const TOKEN_BYTES = 24;
const TOKEN_FILE_MODE = 0o600;
const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_MINUTE = 60;
/** A log written on any OS; a file read is split on either line ending. */
const LINE_BREAK_RE = /\r?\n/u;
export const DEFAULT_LOG_LINES = 40;

function hasErrorCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

// The trees whose source can make the built bundle stale. The SERVER is deliberately absent: node runs its
// .ts directly, so no server edit ever needs a client rebuild.
const CLIENT_SOURCE_DIRS = [
  "packages/client/src",
  "packages/ui/src",
  // `publicDir` is copied verbatim into outDir on every build (vite config/shared-options: publicDir), so
  // an edit here changes the shipped bundle without touching a single module.
  "packages/client/public",
];
// Non-directory inputs that also invalidate a build. `index.html` is not an afterthought in vite — it IS
// the build entry and part of the module graph, and a config change requires a rebuild.
const CLIENT_SOURCE_FILES = ["packages/client/index.html", "packages/client/vite.config.ts"];

function safeMtimeMs(path: string, readStat: SourceScanReads["stat"] = statSync): number | null {
  try {
    return readStat(path).mtimeMs;
  } catch (error) {
    if (hasErrorCode(error, "ENOENT")) {
      return null;
    }
    throw error;
  }
}

export function distVerdict(repoRoot = REPO_ROOT, readStat: SourceScanReads["stat"] = statSync): DistVerdict {
  const newest = newestSourceEntries([...CLIENT_SOURCE_DIRS, ...CLIENT_SOURCE_FILES].map((rel) => join(repoRoot, rel))).at(0);
  return classifyDist({
    distIndexMtimeMs: safeMtimeMs(join(repoRoot, CLIENT_DIST_INDEX_REL), readStat),
    newestSourceMtimeMs: newest?.mtimeMs ?? null,
  });
}

/** The release build: showcase install artifacts, UI tokens, then the client bundle. It runs before
 * anything is stopped, so a failed build never leaves a live instance killed and an incomplete runtime
 * tree behind. */
export function buildClient(): boolean {
  log("building release artifacts (pnpm build)…");
  const res = runNicedSync("pnpm", ["build"], { cwd: REPO_ROOT, stdio: "inherit" });
  if (res.status !== 0) {
    log("release build FAILED — nothing was stopped; the running instance (if any) is untouched.");
    return false;
  }
  return true;
}

/** Mint-once-and-reuse: a re-launch that rotated the token would silently break every saved operator curl.
 *  The file is 0600 and its VALUE is never printed — status reports that debug is armed and where the
 *  token lives, never what it is (a credential echoed into a terminal is a credential leaked). */
export function debugToken(): string {
  const path = TOKEN_PATH();
  try {
    const existing = readFileSync(path, "utf8").trim();
    if (existing.length > 0) {
      return existing;
    }
  } catch (error) {
    if (!hasErrorCode(error, "ENOENT")) {
      throw error;
    }
  }
  const minted = randomBytes(TOKEN_BYTES).toString("hex");
  mkdirSync(runDir(), { recursive: true });
  writeFileSync(path, `${minted}\n`, { mode: TOKEN_FILE_MODE });
  return minted;
}

/** Report the live gate's posture after a launch — probed, never echoed from our own overlay. */
export async function reportDebugPosture(port: number): Promise<void> {
  const posture = await probeDebugPosture(port);
  log(`/api/_debug/*: ${debugPostureText(posture, TOKEN_PATH())}`);
}

export function uptimeText(startedAt: string): string {
  const started = Date.parse(startedAt);
  if (Number.isNaN(started)) {
    return "—";
  }
  const seconds = Math.round((Date.now() - started) / MS_PER_SECOND);
  return `${Math.floor(seconds / SECONDS_PER_HOUR)}h ${Math.floor((seconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE)}m ${seconds % SECONDS_PER_MINUTE}s`;
}

export function removePidfile(): void {
  try {
    unlinkSync(PIDFILE());
  } catch (error) {
    if (!hasErrorCode(error, "ENOENT")) {
      throw error;
    }
  }
}

export function safeSize(path: string): number {
  return safeMtimeMs(path) === null ? 0 : statSync(path).size;
}

export function readFrom(path: string, offset: number): string {
  // an unreadable log reads as an empty tail, which `classifyDrainTail` in `tooling/src/stack/lib/drain-verdict.ts` answers "pending" and doDown in prod-down.ts prints as drain=pending. Ends if an empty tail can classify as a clean drain.
  try {
    return readFileSync(path, "utf8").slice(offset);
  } catch {
    return "";
  }
}

export function tailLog(lines: number): string {
  // the "(no log)" sentinel is printed to the operator by waitForDetachedBoot in prod-up.ts, waitForDetachedBoot in prod-up.ts and runStackProd in prod.ts. Ends if missing logs become a clean shutdown claim.
  try {
    return `${readFileSync(LOG_PATH(), "utf8").split(LINE_BREAK_RE).slice(-lines).join("\n")}\n`;
  } catch {
    return "(no log)\n";
  }
}

// How long a failed boot gets to exit after SIGTERM before it is killed.
const BOOT_ABORT_GRACE_MS = 5000;

export interface FailedSpawnDeps {
  readonly process?: ProcessGroupDeps;
  readonly pause?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

async function waitForFailedSpawnExit(tree: ProcessGroup, deps: FailedSpawnDeps): Promise<boolean> {
  const now = deps.now ?? Date.now;
  const deadline = now() + BOOT_ABORT_GRACE_MS;
  while (now() < deadline && tree.alive()) {
    await (deps.pause ?? sleep)(POLL_INTERVAL_MS);
  }
  return !tree.alive();
}

/** Stop an owned failed boot, retaining the pre-exit tree observation until every descendant is gone. */
export async function terminateFailedSpawn(
  record: ProdRecord,
  deps: FailedSpawnDeps = {},
  tree: ProcessGroup = captureProcessGroup(record.pid, deps.process),
): Promise<void> {
  tree.signal("SIGTERM");
  if (!(await waitForFailedSpawnExit(tree, deps))) {
    tree.signal("SIGKILL");
    await waitForFailedSpawnExit(tree, deps);
  }
  if (tree.alive()) {
    throw new Error(`production server process tree ${record.pid} remained live after boot-timeout termination`);
  }
  if (mayRemovePidfile(readRecord(), record.pid)) {
    removePidfile();
  }
}
