import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { SHUTDOWN_MESSAGES } from "@orb/server/infra/network";
import { installOutputSink } from "@orb/tooling/floor/cli/log";
import type { DrainOutcome } from "../../../../tooling/src/stack/index.ts";
import { doDown, serializeProdRecord } from "../../../../tooling/src/stack/index.ts";
import { expect, test } from "./prod-stop-fixtures.ts";

test("identity-gated Windows stop removes the private record only after the captured tree is gone", async ({ stop }) => {
  expect(await doDown({ port: stop.record.port, process: stop.process, now: stop.now, pause: stop.pause })).toBe(0);
  expect(stop.state.tasks).toEqual([["/PID", String(stop.record.pid), "/PID", String(stop.leaf.pid), "/F"]]);
  expect(existsSync(stop.pidfile)).toBe(false);
  expect(stop.root.hasExited()).toBe(false);
});

test("taskkill permission refusal retains the actual production record", async ({ stop }) => {
  stop.state.status = 5;
  stop.state.remove = "none";
  await expect(doDown({ port: stop.record.port, process: stop.process, now: stop.now, pause: stop.pause })).rejects.toThrow("taskkill failed");
  expect(stop.state.tasks).toHaveLength(1);
  expect(readFileSync(stop.pidfile, "utf8")).toBe(stop.original);
  expect(stop.root.hasExited()).toBe(false);
});

test("POSIX root TERM and group KILL permission refusals retain the actual production record", async ({ stop }) => {
  for (const refused of ["SIGTERM", "SIGKILL"] as const) {
    const calls: (readonly [number, string | number])[] = [];
    await expect(
      doDown({
        port: stop.record.port,
        now: stop.now,
        pause: stop.pause,
        process: {
          platform: "linux",
          signal: (pid, signal) => {
            calls.push([pid, signal]);
            if (signal === refused) {
              throw Object.assign(new Error(`planted ${refused} permission refusal`), { code: "EPERM" });
            }
            return true;
          },
        },
      }),
    ).rejects.toThrow(`planted ${refused} permission refusal`);
    // The refused signal ends the sequence: nothing is sent after a permission refusal.
    const term = [stop.record.pid, "SIGTERM"] as const;
    expect(calls.filter(([, signal]) => signal !== 0)).toEqual(refused === "SIGTERM" ? [term] : [term, [-stop.record.pid, "SIGKILL"]]);
    expect(readFileSync(stop.pidfile, "utf8")).toBe(stop.original);
  }
});

test("unreadable or malformed process observations preserve the actual production record", async ({ stop }) => {
  for (const observation of [
    { status: 1, stdout: "[]", stderr: "planted refusal" },
    { status: 0, stdout: "{}", stderr: "" },
  ]) {
    stop.state.observation = observation;
    await expect(doDown({ port: stop.record.port, process: stop.process, now: stop.now, pause: stop.pause })).rejects.toThrow("observation");
    expect(readFileSync(stop.pidfile, "utf8")).toBe(stop.original);
  }
  expect(stop.state.tasks).toEqual([]);
});

test("a surviving descendant after root termination retains the actual production record", async ({ stop }) => {
  stop.state.remove = "root";
  await expect(doDown({ port: stop.record.port, process: stop.process, now: stop.now, pause: stop.pause })).rejects.toThrow("remained live");
  expect(stop.state.tasks).toEqual([
    ["/PID", String(stop.record.pid), "/PID", String(stop.leaf.pid), "/F"],
    ["/PID", String(stop.leaf.pid), "/F"],
  ]);
  expect(readFileSync(stop.pidfile, "utf8")).toBe(stop.original);
});

test("a foreign listener fails the real identity gate before process-tree observation or signaling", async ({ stop }) => {
  const record = { ...stop.record, pid: stop.leafPid, pgid: stop.leafPid };
  const text = serializeProdRecord(record);
  writeFileSync(stop.pidfile, text);
  expect(await doDown({ port: stop.record.port, process: stop.process })).toBe(1);
  expect(stop.state.tasks).toEqual([]);
  expect(readFileSync(stop.pidfile, "utf8")).toBe(text);
  expect(stop.root.hasExited()).toBe(false);
});

test("an absent listener cannot delete a record when Windows descendant ownership cannot be established", async ({ stop }) => {
  stop.root.kill("SIGKILL");
  await stop.exited;
  stop.state.rows = stop.state.rows.filter((row) => row.pid !== stop.record.pid);
  await expect(doDown({ port: stop.record.port, process: stop.process })).rejects.toThrow("cannot be identified");
  expect(readFileSync(stop.pidfile, "utf8")).toBe(stop.original);
  expect(stop.state.tasks).toEqual([]);
  expect(stop.leaf.hasExited()).toBe(false);
});

// The drain watch reads the server's own shutdown lines from the log written after the stop signals it. The stage lines
// share the `shutdown: ` prefix, so a stage worded "shutdown: complete db housekeeping" would make `down` declare a clean
// shutdown while the process was still checkpointing: only `complete` and the drain deadline end the watch.
const logged = (messages: readonly string[]): string => messages.map((message) => `${JSON.stringify({ msg: message })}\n`).join("");
const { complete, draining, drainDeadline, ...stages } = SHUTDOWN_MESSAGES;
// the drain the RESULT line reports
const DRAIN_FIELD = /\bdrain=(\S+)/u;
const DRAINS = [
  { lines: ["boot: listening", complete], drain: "complete" },
  { lines: [drainDeadline], drain: "deadline-hit" },
  { lines: [draining, ...Object.values(stages)], drain: "pending" },
  { lines: [...Object.values(stages), complete], drain: "complete" },
] as const satisfies readonly { readonly lines: readonly string[]; readonly drain: DrainOutcome }[];

test.for(DRAINS)("a stop whose log ends $drain reports that drain", async ({ lines, drain }, { stop }) => {
  stop.state.drain = logged(lines);
  const printed: string[] = [];
  const release = installOutputSink({ line: (line) => printed.push(line), warn: () => undefined });
  try {
    expect(await doDown({ port: stop.record.port, process: stop.process, now: stop.now, pause: stop.pause })).toBe(0);
  } finally {
    release();
  }
  expect(printed.flatMap((line) => DRAIN_FIELD.exec(line)?.slice(1) ?? [])).toEqual([drain]);
});
