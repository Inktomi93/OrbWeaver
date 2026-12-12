// @subject packages/server/src/domain/plugin/substrate/failure-log.ts
// @subject packages/server/src/infra/plugin-host/marshal.ts
// A guest's uncaught failure reaches the server log with the kind the host knows, across the real broker and Worker:
// an invocation whose own host call ran past its bound logs as the host's deadline, by the host's record of its timer.
// A guest error that names itself after a host failure, by its name, its message or a mark it wrote, and a real
// deadline error the guest kept and throws again in a later invocation, log as the guest's. A deadline is charged only to
// the invocation that made the call, never to a later one it fires during, and a guest that met a deadline and then
// failed with its own error keeps that error as the logged cause. The remote end of `net.fetch` is scripted at the
// network edge.
import { spawn } from "node:child_process";
import type { PluginCapability, PluginUiOutcome } from "@orb/contracts/plugin";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PluginHostDeadlineError, pluginManifestSchema } from "@orb/contracts/plugin";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, makePluginBundle } from "@orb/testkit/node/composed";
import type { invokeFailureKind } from "#server/domain/plugin/substrate/failure-log.ts";
import { pluginFailureLine } from "#server/domain/plugin/substrate/failure-log.ts";
import { HOST_FN_DEADLINE_MS } from "#server/infra/plugin-host/budgets.ts";

type FailureKind = ReturnType<typeof invokeFailureKind>;
const HOST_DEADLINE: FailureKind = "host-deadline";
const GUEST_ERROR: FailureKind = "guest-error";
// The message every failure line carries; the kind is a field beside it.
const FAILURE_MESSAGE = pluginFailureLine("any", GUEST_ERROR, "").message;

const NET_HOST = "peer.test";
const HELD_URL = `https://${NET_HOST}/held`;
const SLOW_URL = `https://${NET_HOST}/slow`;
// Each slow answer lands inside the host's bound, and two in a row outlast it, still inside the invocation's wall.
const SLOW_ANSWER_MS = Math.ceil(HOST_FN_DEADLINE_MS * 0.54);

// The remote end: the held path never answers and gives up only when the host's deadline aborts it; the slow path
// answers within the bound.
const scriptedFetch: typeof fetch = (input, init) =>
  new Promise<Response>((resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("the held request was aborted")), { once: true });
    if (new Request(input, init).url === SLOW_URL) {
      setTimeout(() => resolve(new Response("ok")), SLOW_ANSWER_MS);
    }
  });

const scriptedNetwork = { resolver: (): Promise<string[]> => Promise.resolve([PUBLIC_PEER_ADDRESS]), fetch: scriptedFetch };

// One resident guest: its slug, the capabilities it holds, and each command's handler source by name.
interface Guest {
  readonly slug: string;
  readonly capabilities: readonly PluginCapability[];
  readonly commands: Readonly<Record<string, string>>;
}

// Install and enable the guest, and return the door that runs one of its commands.
async function installGuest(root: ServerTestHarness, { slug, capabilities, commands }: Guest): Promise<(name: string) => Promise<PluginUiOutcome>> {
  const caller = await root.principalFor(root.ownerId);
  const manifest = pluginManifestSchema.parse({
    id: slug,
    name: slug,
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "Fails its commands without catching.",
    capabilities: ["ui.surface", ...capabilities],
    ...(capabilities.length === 0 ? {} : { netHosts: [NET_HOST] }),
  });
  const registrations = Object.entries(commands).map(([name, onRun]) => `h.ui.registerCommand({ name: "${name}", describe: "fails", onRun: ${onRun} });`);
  const source = ["const h = orb.host(1);", ...registrations].join("\n");
  const installed = await root.services.plugin.install({ caller, bundle: makePluginBundle(manifest, source, root.clock.now()), grant: [] });
  await root.services.plugin.setGrant({
    caller,
    pluginId: installed.id,
    grant: manifest.capabilities,
    acknowledgedNetHosts: manifest.netHosts ?? [],
    enable: true,
  });
  return (name) =>
    root.services.plugin.invokeUiCommand({ signal: new AbortController().signal, caller, pluginId: installed.id, name, chatId: null, args: "{}" });
}

// The failure lines the server log holds for one guest, kind and cause, in no order the case relies on.
function failureLines(root: ServerTestHarness, slug: string): { readonly kind: unknown; readonly cause: unknown }[] {
  return root.observability
    .logLines(2000)
    .map((line): unknown => JSON.parse(line))
    .flatMap((entry) =>
      typeof entry === "object" &&
      entry !== null &&
      "msg" in entry &&
      entry.msg === FAILURE_MESSAGE &&
      "pluginSlug" in entry &&
      entry.pluginSlug === slug &&
      "kind" in entry &&
      "cause" in entry
        ? [{ kind: entry.kind, cause: entry.cause }]
        : [],
    );
}

const failureKinds = (root: ServerTestHarness, slug: string): unknown[] => failureLines(root, slug).map(({ kind }) => kind);

test("an invocation whose host call outlives its bound logs the host's deadline, and the deadline error thrown again later logs as the guest's", {
  tags: ["slow"],
}, async () => {
  await using root = await createServerHarness({
    pluginSpawn: spawn,
    logLevel: "warn",
    networkExecution: scriptedNetwork,
  });
  const run = await installGuest(root, {
    slug: "held-caller",
    capabilities: ["net.fetch"],
    commands: {
      hold: `async () => { try { await h.net.fetch("${HELD_URL}"); } catch (e) { globalThis.kept = e; throw e; } }`,
      replay: "() => { throw globalThis.kept; }",
    },
  });

  // No door shortens `HOST_FN_DEADLINE_MS`: the call waits the production deadline in real time.
  await expect(run("hold")).rejects.toThrow(PluginHostDeadlineError);
  expect(failureKinds(root, "held-caller")).toEqual([HOST_DEADLINE]);
  await expect(run("replay")).rejects.toThrow("exceeded");
  const kinds = failureKinds(root, "held-caller");
  expect(kinds).toHaveLength(2);
  expect(kinds).toEqual(expect.arrayContaining([HOST_DEADLINE, GUEST_ERROR]));
});

test("a guest error named after the host's deadline, marked as one, or worded as the broker's loss, logs as the guest's", { tags: ["slow"] }, async () => {
  await using root = await createServerHarness({ pluginSpawn: spawn, logLevel: "warn" });
  const deadlineName = new PluginHostDeadlineError("getVariables", 1).name;
  const namedMessage = "getVariables exceeded its bound";
  const markedMessage = "fetch exceeded its bound";
  const lossMessage = "plugin broker: worker exited (1)";
  // Two failures a guest: a third in a row would end the guest under the crash policy and log that too.
  const runNamed = await installGuest(root, {
    slug: "named-guest",
    capabilities: [],
    commands: {
      named: `() => { const e = new Error("${namedMessage}"); e.name = "${deadlineName}"; throw e; }`,
      marked: `() => { const e = new Error("${markedMessage}"); e.name = "${deadlineName}"; Object.defineProperty(e, "orb-deadline", { value: "5000:fetch:${"0".repeat(64)}" }); throw e; }`,
    },
  });
  const runWorded = await installGuest(root, { slug: "worded-guest", capabilities: [], commands: { worded: `() => { throw new Error("${lossMessage}"); }` } });

  await expect(runNamed("named")).rejects.toThrow(namedMessage);
  await expect(runNamed("marked")).rejects.toThrow(markedMessage);
  await expect(runWorded("worded")).rejects.toThrow(lossMessage);
  expect(failureKinds(root, "named-guest")).toEqual([GUEST_ERROR, GUEST_ERROR]);
  expect(failureKinds(root, "worded-guest")).toEqual([GUEST_ERROR]);
});

test("a deadline is charged to the invocation that made the call, and a guest's own error after one stays the logged cause", {
  tags: ["slow"],
}, async () => {
  await using root = await createServerHarness({ pluginSpawn: spawn, logLevel: "warn", networkExecution: scriptedNetwork });
  const ownBug = "the plugin's own bug";
  const runFloat = await installGuest(root, {
    slug: "float-guest",
    capabilities: ["net.fetch"],
    commands: {
      float: `() => { h.net.fetch("${HELD_URL}").catch(() => {}); return null; }`,
      own: `async () => { await h.net.fetch("${SLOW_URL}"); await h.net.fetch("${SLOW_URL}"); throw new Error("${ownBug}"); }`,
    },
  });
  const runOther = await installGuest(root, {
    slug: "other-guest",
    capabilities: ["net.fetch"],
    commands: { other: `async () => { try { await h.net.fetch("${HELD_URL}"); } catch {} throw new TypeError("${ownBug}"); }` },
  });

  // The floated call's deadline fires while `own` runs; `own` made no call that met its bound.
  await expect(runFloat("float")).resolves.toBeDefined();
  await expect(runFloat("own")).rejects.toThrow(ownBug);
  expect(failureKinds(root, "float-guest")).toEqual([GUEST_ERROR]);
  // The caller reads the host's sentence; the operator log keeps the guest's own error.
  await expect(runOther("other")).rejects.toThrow(PluginHostDeadlineError);
  expect(failureLines(root, "other-guest")).toEqual([{ kind: HOST_DEADLINE, cause: ownBug }]);
});
