// @instrument-proof: a session call whose `--watch` window outlasts the client's mute ceiling (#4448). The client
// bounded SILENCE, not work, at 120000ms, so `--watch 210000 --every 30000` died with
// `SESSION DEAD … the session daemon sent nothing for 120000ms` before the watch ever printed its first tick.
//
// This drives a REAL CLI against a fake daemon that stays silent past the base ceiling and then answers, the way a
// daemon that finished its watch does. The 2-minute wall clock IS the subject: the base cannot be shrunk without
// changing production, and a shorter silence would not cross the boundary the bug lived on. `ORB_BOX_LOAD` pins the
// box factor to 1 so the child's ceiling is the shipped 120000ms, not a load-scaled one.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import process from "node:process";
import { createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import { beforeEach, vi } from "vitest";
import { EXIT } from "../../../../tooling/src/floor/cli/exit-contract.ts";
import { BOX_LOAD_ENV } from "../../../../tooling/src/floor/host/load-budget.ts";
import type { SessionRow } from "../../../../tooling/src/snap/contract/session.ts";
import { SESSION_PROTOCOL_VERSION } from "../../../../tooling/src/snap/contract/session.ts";
import { diskSafeArgv, diskSafeUrl } from "../../../../tooling/src/snap/lib/disk-safe-argv.ts";
import { sessionSocketPath } from "../../../../tooling/src/snap/lib/session-plan.ts";
import { writeRow } from "../../../../tooling/src/snap/ops/session-registry.ts";
import { scaledBudget } from "../../_load-budget.ts";

const CLI_TIMEOUT_MS = scaledBudget(180_000);
vi.setConfig({ testTimeout: CLI_TIMEOUT_MS });

const NAME = "watch-silence";
/** The registry override the session client reads at module load (session-registry.ts). */
const SESSION_HOME_ENV = "ORB_SNAP_SESSION_HOME";
/** A live row's binding: the fake daemon never navigates, so the URL only has to parse. */
const BASE = "http://127.0.0.1:1";
/** The watch the caller asked for — LONGER than the shipped base ceiling, which is the shape that died. */
const WATCH_MS = 130_000;
/** The daemon's silence: past the base ceiling by a second, so the pre-fix clock cut the socket at 120000ms. */
const SILENCE_MS = 121_000;

beforeEach(() => {
  vi.stubEnv(BOX_LOAD_ENV, "0.2/24");
});

test("a watch longer than the mute ceiling keeps the session socket for its whole window", async ({ repoRoot, runCli, scratch }) => {
  const home = mkdtempSync(join(scratch, "session-home-"));
  using _home = { [Symbol.dispose]: (): void => rmSync(home, { recursive: true, force: true }) };
  const socketPath = sessionSocketPath(home, NAME);
  const requests: string[] = [];
  const server = createServer((socket) => {
    socket.setEncoding("utf8");
    let buffer = "";
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline === -1) {
        return;
      }
      requests.push(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      // MUTE for the whole watch window: no tick line, no warn. The client must read the work, not the silence.
      setTimeout(() => {
        socket.write(`${JSON.stringify({ kind: "line", text: "RESULT snap exit=0 watch=done" })}\n`);
        socket.write(`${JSON.stringify({ kind: "done", exit: 0, pairs: [] })}\n`);
        socket.end();
      }, SILENCE_MS);
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(socketPath, resolve);
  });
  await using _server = {
    async [Symbol.asyncDispose](): Promise<void> {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };

  const now = new Date(createFrozenClock().now()).toISOString();
  const row: SessionRow = {
    v: SESSION_PROTOCOL_VERSION,
    name: NAME,
    ownerCheckout: repoRoot,
    // The test runner is alive for the child's whole call, so the row reads LIVE and no daemon is booted.
    daemonPid: process.pid,
    pgid: process.pid,
    socket: socketPath,
    cdpEndpoint: null,
    slotDir: join(home, "slot"),
    binding: { kind: "base", url: diskSafeUrl(BASE) },
    environment: {
      viewport: { width: 1280, height: 800 },
      device: null,
      colorScheme: null,
      reducedMotion: false,
      contrast: null,
      reducedTransparency: false,
      deviceScaleFactor: null,
    },
    bootArgv: diskSafeArgv([]),
    createdAt: now,
    lastUsedAt: now,
    inflightOp: null,
    lastOp: null,
    ttlMs: 30 * 60_000,
    headless: true,
    calls: 0,
  };
  writeRow(home, row);

  const started = performance.now();
  const run = await runCli("snap", ["--session", NAME, "--watch", String(WATCH_MS), "--no-shot", "--no-deadcss", "--no-failure-evidence"], {
    env: { [BOX_LOAD_ENV]: "0.2/24", [SESSION_HOME_ENV]: home },
    timeoutMs: scaledBudget(160_000),
  });
  const elapsed = performance.now() - started;

  expect(run.code).toBe(EXIT.clean);
  // The positive control: the daemon's own words reach the client AFTER a silence the old clock refused to wait out.
  expect(run.stdout).toContain("RESULT snap exit=0 watch=done");
  expect(requests).toHaveLength(1);
  expect(elapsed).toBeGreaterThan(120_000);
});
