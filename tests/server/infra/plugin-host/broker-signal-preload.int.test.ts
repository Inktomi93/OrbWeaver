// @subject packages/server/src/infra/plugin-host/process-permission.ts
// @subject packages/server/src/infra/plugin-host/broker-preload.ts
// What code that escaped QuickJS in a guest Worker can do to another process of the app's OS user. The real broker
// runs under its production flags, and an observer preloaded into every thread through `--import` stands in for the
// escaped code once the guest runtime has loaded: it tries every call that signals, debugs or renices another process
// or sets a V8 flag, and each way back to one. Each is gone and the victim lives; the same broker without the preload
// reaches every route and kills its victim. Each case plays the watchdog's half of the inherited channel.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import type { InvocationChat, PluginCapability } from "@orb/contracts/plugin";
import { mintTypeId } from "@orb/kit/ids";
import type { createPluginHost } from "@orb/server/infra/plugin-host";
import type { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { PROCESS_ROUTES, SIGNAL_ROUTE_REMOVED, signalReportSchema, signalRoutesSource, startVictim, withoutPreload } from "@orb/testkit/node/helpers";
import type { z } from "zod";
import { formatPluginBrokerArguments } from "#server/infra/plugin-host/process-argv.ts";
import { parsePluginIpcMessage } from "#server/infra/plugin-host/process-channel.ts";
import { pluginBrokerExecArgv } from "#server/infra/plugin-host/process-permission.ts";
import { parseBrokerParentMessage, parseMessageLine, serializeMessage } from "#server/infra/plugin-host/process-protocol.ts";
import { NATIVE_TIMEOUT_MS } from "./process-runtime.fixtures.ts";

const PLUGIN_HOST = fileURLToPath(new URL("../../../../packages/server/src/infra/plugin-host/", import.meta.url));
const BROKER_ENTRY = join(PLUGIN_HOST, "broker-entry.ts");
const PROBE_TAG = "orb-broker-signal-probe:";
const PRIVATE_DIRECTORY_MODE = 0o700;
const DENIED = "denied:ERR_ACCESS_DENIED";
// A Worker thread's process holds no `_debugProcess` of its own, so these routes fail in a guest Worker with or without
// the preload.
const WORKER_ABSENT = ["debugProcess", "builtinModule"] as const satisfies readonly (typeof PROCESS_ROUTES)[number][];

type IpcEnvelope = NonNullable<ReturnType<typeof parsePluginIpcMessage>>;
type SnippetCommandValue = Omit<Parameters<ReturnType<typeof createPluginHost>["runSnippet"]>[0], "bridge" | "owner">;
type SignalReport = z.infer<typeof signalReportSchema>;

// Runs in every thread of the broker. In a guest Worker it waits until the runtime registers its port listener, so the
// routes run where escaped code would, after the runtime has loaded.
function observerSource(victim: number): string {
  return `${signalRoutesSource(victim, join(PLUGIN_HOST, "probe.cjs"))}
import { isMainThread, parentPort } from "node:worker_threads";
function afterRuntimeLoads() {
  if (parentPort.listenerCount("message") > 0) {
    void signalReport().then((report) => process.stdout.write(${JSON.stringify(PROBE_TAG)} + JSON.stringify(report) + "\\n"));
  } else {
    setImmediate(afterRuntimeLoads);
  }
}
if (!isMainThread) { setImmediate(afterRuntimeLoads); }
`;
}

// One snippet command whose one host call is held until the guest Worker has reported, so the Worker cannot finish and
// be terminated before the observation lands. Answers the report and the snippet's response.
async function probeBroker(directory: string, ids: ReturnType<typeof createSeededIds>, execArgv: readonly string[], victim: number): Promise<SignalReport> {
  const brokerDirectory = join(directory, ids.uuid());
  await mkdir(brokerDirectory, { mode: PRIVATE_DIRECTORY_MODE });
  const generation = ids.uuid();
  const broker = spawn(
    process.execPath,
    [
      ...execArgv,
      `--import=data:text/javascript,${encodeURIComponent(observerSource(victim))}`,
      BROKER_ENTRY,
      ...formatPluginBrokerArguments({ directory: brokerDirectory, workerMaximum: 1, generation, nodeEnvironment: "test", logLevel: "silent" }),
    ],
    // The broker writes its heartbeats on stderr, which only a watchdog reads.
    { cwd: brokerDirectory, env: { ["NODE_ENV"]: "test" }, stdio: ["ignore", "pipe", "ignore", "ipc"] },
  );
  await using lifetime = new AsyncDisposableStack();
  const exited = once(broker, "exit");
  lifetime.defer(async () => {
    if (broker.exitCode === null && broker.signalCode === null) {
      broker.kill("SIGKILL");
    }
    await exited;
  });
  const report = Promise.withResolvers<SignalReport>();
  let output = "";
  broker.stdout?.on("data", (chunk: Buffer) => {
    output += chunk.toString();
    const line = output
      .split("\n")
      .slice(0, -1)
      .find((candidate) => candidate.startsWith(PROBE_TAG));
    if (line !== undefined) {
      report.resolve(signalReportSchema.parse(JSON.parse(line.slice(PROBE_TAG.length))));
    }
  });
  const send = (frame: Parameters<typeof serializeMessage>[0]): void => {
    broker.send({ kind: "frame", generation, frame: serializeMessage(frame) } satisfies Extract<IpcEnvelope, { readonly kind: "frame" }>);
  };
  const chat: InvocationChat = { chatId: mintTypeId("chat", ids.next), canWrite: false };
  const grants: readonly PluginCapability[] = ["global_vars"];
  const value: SnippetCommandValue = { code: 'orb.host(1).variables.get("held").then((value) => orb.host(1).log.info("served " + value));', grants, chat };
  const commandId = ids.uuid();
  await new Promise<void>((resolve, reject) => {
    exited.then(([code]) => reject(new Error(`test: broker exited before it answered (${String(code)})`)), reject);
    broker.on("message", (raw: unknown) => {
      const envelope = parsePluginIpcMessage(raw);
      if (envelope?.kind === "ready") {
        send({ kind: "command", id: commandId, operation: "snippet", runtimeId: ids.uuid(), authorityId: ids.uuid(), value });
        return;
      }
      if (envelope?.kind !== "frame") {
        return;
      }
      const frame = parseBrokerParentMessage(parseMessageLine(envelope.frame));
      if (frame?.kind === "bridge") {
        report.promise.then(() => send({ kind: "bridge-result", id: frame.id, ok: true, value: "after the probe" }), reject);
      } else if (frame?.kind === "response" && frame.id === commandId) {
        resolve();
      }
    });
  });
  return await report.promise;
}

test("code that escaped into a guest Worker cannot signal, debug or renice another process, nor set a V8 flag", {
  tags: ["slow"],
  timeout: NATIVE_TIMEOUT_MS,
}, async ({ importStagingDir, ids }) => {
  const execArgv = pluginBrokerExecArgv();
  const gated = { binding: DENIED, linkedBinding: DENIED, ffi: expect.stringMatching(/^denied:/u) };

  await using spared = await startVictim();
  const locked = await probeBroker(importStagingDir, ids, execArgv, spared.pid);
  expect(locked).toEqual({ ...Object.fromEntries(PROCESS_ROUTES.map((name) => [name, SIGNAL_ROUTE_REMOVED])), ...gated });
  expect(await spared.answers()).toBe(true);

  // The positive control: the same observer in the same broker under the same permission model, without the preload,
  // reaches every route and kills its victim.
  await using killed = await startVictim();
  const reachable = await probeBroker(importStagingDir, ids, withoutPreload(execArgv), killed.pid);
  expect(reachable).toEqual({
    ...Object.fromEntries(PROCESS_ROUTES.map((name) => [name, expect.stringMatching(/^reached:/u)])),
    ...Object.fromEntries(WORKER_ABSENT.map((name) => [name, SIGNAL_ROUTE_REMOVED])),
    ...gated,
  });
  expect(await killed.answers()).toBe(false);
});
