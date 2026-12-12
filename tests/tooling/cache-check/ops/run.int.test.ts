// The whole run against a loopback stand-in for the stage's tRPC mount. A run on a band another run holds is refused as
// a tool error before it writes anything to the stage, and a SIGTERM in the middle of a run puts the stage's turn cap
// back, frees the band and exits with the shell's code for the signal.
import { existsSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { expect, test } from "@orb/testkit/tooling";
import { runCacheCheck } from "@orb/tooling/cache-check";
import type { StopHost } from "../../../../tooling/src/cache-check/ops/drive.ts";
import type { CacheCheckSeams } from "../../../../tooling/src/cache-check/ops/run.ts";
import { EXIT } from "../../../../tooling/src/floor/cli/exit-contract.ts";
import { holdDirLock } from "../../../../tooling/src/floor/process/dir-lock.ts";

const LOOPBACK = "127.0.0.1";
const TRPC_PREFIX = "/api/trpc/";
const STAGE_TURN_CAP = 30;
const SIGTERM_EXIT = 143;
// One route keeps the run to one probe step after the cap is raised.
const ARGV = ["--routes=direct"];

interface StageCall {
  readonly procedure: string;
  readonly input: unknown;
}

// The stage's answers the run reaches before its first route: the cap read and write, then credential storage. Storage
// answers "off", so a route ends refused before it would store a key.
function answerOf(procedure: string): unknown {
  switch (procedure) {
    case "settings.getAppSettingsWithOverrides":
      return { resolved: { rateLimits: { aiTurn: STAGE_TURN_CAP } }, overrides: {} };
    case "settings.updateAppSettings":
      return {};
    case "credentials.storageStatus":
      return { enabled: false };
    default:
      throw new Error(`the stand-in stage has no answer for ${procedure}`);
  }
}

interface StandInStage extends AsyncDisposable {
  readonly baseUrl: string;
  readonly calls: StageCall[];
  // Resolves when the run first asks for credential storage, and holds that answer until `release` or disposal.
  readonly heldAtRoute: () => { readonly reached: Promise<void>; readonly release: () => void };
}

async function standInStage(): Promise<StandInStage> {
  const calls: StageCall[] = [];
  let hold: { readonly reached: PromiseWithResolvers<void>; readonly release: PromiseWithResolvers<void> } | null = null;
  const answer = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const url = new URL(request.url ?? "/", `http://${LOOPBACK}`);
    const procedure = url.pathname.slice(TRPC_PREFIX.length);
    const body = await text(request);
    const raw = request.method === "POST" ? body : url.searchParams.get("input");
    calls.push({ procedure, input: raw === null || raw === "" ? undefined : JSON.parse(raw) });
    if (procedure === "credentials.storageStatus" && hold !== null) {
      hold.reached.resolve();
      await hold.release.promise;
    }
    response.writeHead(200, { ["content-type"]: "application/json" }).end(JSON.stringify({ result: { data: answerOf(procedure) } }));
  };
  const server = createServer((request, response) => {
    answer(request, response).catch((error: unknown) => response.writeHead(500).end(String(error)));
  });
  const listening = Promise.withResolvers<number>();
  server.listen(0, LOOPBACK, () => {
    const address = server.address();
    if (address === null || typeof address === "string") {
      listening.reject(new Error("the stand-in stage bound no TCP port"));
      return;
    }
    listening.resolve(address.port);
  });
  const port = await listening.promise;
  return {
    baseUrl: `http://${LOOPBACK}:${String(port)}`,
    calls,
    heldAtRoute: (): { readonly reached: Promise<void>; readonly release: () => void } => {
      const held = { reached: Promise.withResolvers<void>(), release: Promise.withResolvers<void>() };
      hold = held;
      return { reached: held.reached.promise, release: (): void => held.release.resolve() };
    },
    [Symbol.asyncDispose]: (): Promise<void> => {
      // A held answer would keep its connection, and the close, open forever.
      hold?.release.resolve();
      const closed = Promise.withResolvers<void>();
      server.close(() => closed.resolve());
      return closed.promise;
    },
  };
}

interface RecordingHost {
  readonly host: StopHost;
  readonly stop: (signal: NodeJS.Signals) => void;
  readonly exited: Promise<number>;
}

// A stand-in for `process`: it keeps the listeners the run registers and records the exit instead of ending the worker.
function recordingHost(onExit: (code: number) => void): RecordingHost {
  const listeners = new Map<NodeJS.Signals, Set<Parameters<StopHost["on"]>[1]>>();
  const exited = Promise.withResolvers<number>();
  return {
    host: {
      on: (signal, listener): void => {
        listeners.set(signal, (listeners.get(signal) ?? new Set()).add(listener));
      },
      off: (signal, listener): void => {
        listeners.get(signal)?.delete(listener);
      },
      exit: (code): void => {
        onExit(code);
        exited.resolve(code);
      },
    },
    stop: (signal): void => {
      for (const listener of listeners.get(signal) ?? []) {
        listener(signal);
      }
    },
    exited: exited.promise,
  };
}

function seamsFor(stage: StandInStage, runLockPath: string, host: StopHost): CacheCheckSeams {
  return { mainEnv: () => ({}), bootStage: () => Promise.resolve({ baseUrl: stage.baseUrl, runLockPath }), host };
}

const capWrites = (calls: readonly StageCall[]): unknown[] => calls.filter((call) => call.procedure === "settings.updateAppSettings").map((call) => call.input);

test("a run on a band another run holds is refused as a tool error and writes nothing to the stage", async ({ scratch }) => {
  await using stage = await standInStage();
  const lockPath = join(scratch, "cache-check-band0.lock");
  const { host } = recordingHost(() => undefined);
  {
    using _otherRun = holdDirLock(lockPath, "the other run", 0);
    expect(await runCacheCheck(ARGV, seamsFor(stage, lockPath, host))).toBe(EXIT.toolError);
    expect(stage.calls).toEqual([]);
  }
  // Positive control: with the band free the same run reaches the stage and raises its cap.
  await runCacheCheck(ARGV, seamsFor(stage, lockPath, host));
  expect(stage.calls.map((call) => call.procedure)).toContain("settings.getAppSettingsWithOverrides");
  expect(capWrites(stage.calls)[0]).toMatchObject({ partial: { rateLimits: { aiTurn: expect.any(Number) } } });
});

test("a SIGTERM mid-run puts the stage's turn cap back, frees the band and exits 128+15", async ({ scratch }) => {
  await using stage = await standInStage();
  const lockPath = join(scratch, "cache-check-band0.lock");
  // The cap writes the stage saw when the process exited.
  let writesAtExit: unknown[] = [];
  const { host, stop, exited } = recordingHost(() => {
    writesAtExit = capWrites(stage.calls);
  });
  const { reached, release } = stage.heldAtRoute();
  const run = runCacheCheck(ARGV, seamsFor(stage, lockPath, host));
  await reached;
  // Positive control: the run holds the band and has raised the cap.
  expect(existsSync(lockPath)).toBe(true);
  expect(capWrites(stage.calls)).toEqual([{ partial: { rateLimits: { aiTurn: expect.any(Number) } } }]);

  stop("SIGTERM");
  expect(await exited).toBe(SIGTERM_EXIT);
  expect(writesAtExit).toEqual([{ partial: { rateLimits: { aiTurn: expect.any(Number) } } }, { partial: { rateLimits: null } }]);
  expect(existsSync(lockPath)).toBe(false);
  release();
  await run;
});
