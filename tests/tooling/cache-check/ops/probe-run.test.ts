// A stopped cache:check run still removes what it put on the stage: the first SIGINT or SIGTERM releases every open
// probe row set newest first, waits for a release already under way, reports each failed undo and exits with the
// shell's code for the signal; a second stop exits at once.
import { setImmediate } from "node:timers/promises";
import { expect, test } from "@orb/testkit/tooling";
import type { StopHost } from "../../../../tooling/src/cache-check/ops/drive.ts";
import { ProbeRun } from "../../../../tooling/src/cache-check/ops/drive.ts";

type Listener = Parameters<StopHost["on"]>[1];

// The shell's codes for a stop: 128 plus the signal number.
const SIGINT_EXIT = 130;
const SIGTERM_EXIT = 143;

interface RecordingHost {
  readonly host: StopHost;
  readonly stop: (signal: NodeJS.Signals) => void;
  readonly exited: Promise<number>;
  readonly exits: number[];
  readonly listening: () => number;
}

// A stand-in for `process`: listeners by signal, and the codes `exit` was called with.
function recordingHost(): RecordingHost {
  const listeners = new Map<NodeJS.Signals, Set<Listener>>();
  const exits: number[] = [];
  const exited = Promise.withResolvers<number>();
  const host: StopHost = {
    on: (signal, listener) => {
      listeners.set(signal, (listeners.get(signal) ?? new Set()).add(listener));
    },
    off: (signal, listener) => {
      listeners.get(signal)?.delete(listener);
    },
    exit: (code) => {
      exits.push(code);
      exited.resolve(code);
    },
  };
  return {
    host,
    stop: (signal): void => {
      for (const listener of listeners.get(signal) ?? []) {
        listener(signal);
      }
    },
    exited: exited.promise,
    exits,
    listening: (): number => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
  };
}

test("a stop releases every open row set newest first, reports the failed undos and exits with the signal's code", async () => {
  const { host, stop, exited } = recordingHost();
  const undone: string[] = [];
  const reported: string[] = [];
  using run = new ProbeRun(host, (leftover) => reported.push(leftover));
  const stage = run.open();
  stage.add(() => Promise.resolve(undone.push("turn cap")));
  const route = run.open();
  route.add(() => Promise.resolve(undone.push("probe key")));
  route.add(() => Promise.reject(new Error("binding restore refused")));
  route.add(() => Promise.resolve(undone.push("chat binding")));
  stop("SIGINT");
  expect(await exited).toBe(SIGINT_EXIT);
  expect(undone).toEqual(["chat binding", "probe key", "turn cap"]);
  expect(reported).toEqual(["binding restore refused"]);
});

test("a stop during a release already under way waits for it before the process exits", async () => {
  const { host, stop, exited, exits } = recordingHost();
  const held = Promise.withResolvers<void>();
  const order: (string | number)[] = [];
  const exitAfterOrder = (code: number): void => {
    order.push(code);
    host.exit(code);
  };
  using run = new ProbeRun({ ...host, exit: exitAfterOrder }, () => undefined);
  const route = run.open();
  route.add(async () => {
    await held.promise;
    order.push("probe connection");
  });
  const closing = run.close(route);
  stop("SIGTERM");
  // Every pending callback runs first, so a handler that did not wait would have exited by now.
  await setImmediate();
  expect(exits).toEqual([]);
  held.resolve();
  expect(await exited).toBe(SIGTERM_EXIT);
  expect(order).toEqual(["probe connection", SIGTERM_EXIT]);
  expect(exits).toEqual([SIGTERM_EXIT]);
  expect(await closing).toEqual([]);
});

test("a second stop exits at once, while the first is still releasing", async () => {
  const { host, stop, exits } = recordingHost();
  const held = Promise.withResolvers<void>();
  using run = new ProbeRun(host, () => undefined);
  run.open().add(() => held.promise);
  stop("SIGINT");
  await setImmediate();
  expect(exits).toEqual([]);
  stop("SIGTERM");
  expect(exits).toEqual([SIGTERM_EXIT]);
  held.resolve();
});

test("a run listens for both stops while it runs, and a finished run stops listening", async () => {
  const { host, stop, exited, listening } = recordingHost();
  const undone: string[] = [];
  {
    using run = new ProbeRun(host, () => undefined);
    expect(listening()).toBe(2);
    const route = run.open();
    route.add(() => Promise.resolve(undone.push("probe key")));
    expect(await run.close(route)).toEqual([]);
    stop("SIGINT");
    expect(await exited).toBe(SIGINT_EXIT);
    expect(undone).toEqual(["probe key"]);
  }
  expect(listening()).toBe(0);
});
