// @subject packages/server/src/domain/plugin/substrate/failure-log.ts
// @subject packages/server/src/infra/plugin-host/marshal.ts
// A guest's uncaught failure reaches the server log with the kind the host knows, across the real broker and Worker:
// an invocation whose own host call ran past its bound logs as the host's deadline, by the host's record of its timer.
// A guest error that names itself after a host failure, by its name, its message or a mark it wrote, and a real
// deadline error the guest kept and throws again in a later invocation, log as the guest's. The remote end of
// `net.fetch` is scripted at the network edge.
import { spawn } from "node:child_process";
import type { PluginCapability } from "@orb/contracts/plugin";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PluginHostDeadlineError, pluginManifestSchema } from "@orb/contracts/plugin";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, makePluginBundle } from "@orb/testkit/node/composed";
import type { invokeFailureKind } from "#server/domain/plugin/substrate/failure-log.ts";
import { pluginFailureLine } from "#server/domain/plugin/substrate/failure-log.ts";

type FailureKind = ReturnType<typeof invokeFailureKind>;
const HOST_DEADLINE: FailureKind = "host-deadline";
const GUEST_ERROR: FailureKind = "guest-error";
// The message every failure line carries; the kind is a field beside it.
const FAILURE_MESSAGE = pluginFailureLine("any", GUEST_ERROR, "").message;

const NET_HOST = "peer.test";
const HELD_URL = `https://${NET_HOST}/held`;

// The remote end that never answers: it gives up only when its request is aborted, as the host's deadline aborts it.
const heldFetch: typeof fetch = (_input, init) =>
  new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("the held request was aborted")), { once: true });
  });

// What an invoke rejects with: the host's error class, or the message the guest threw.
type Rejection = string | typeof PluginHostDeadlineError;

// One resident guest: its slug, the capabilities it holds, and each command's handler source by name.
interface Guest {
  readonly slug: string;
  readonly capabilities: readonly PluginCapability[];
  readonly commands: Readonly<Record<string, string>>;
}

// Install and enable the guest, and return the door that runs one of its commands to the rejection the case names.
async function installGuest(root: ServerTestHarness, { slug, capabilities, commands }: Guest): Promise<(name: string, rejection: Rejection) => Promise<void>> {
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
  return async (name, rejection) => {
    await expect(
      root.services.plugin.invokeUiCommand({ signal: new AbortController().signal, caller, pluginId: installed.id, name, chatId: null, args: "{}" }),
    ).rejects.toThrow(rejection);
  };
}

// The failure kinds the server log holds for one guest, in no order the case relies on.
function failureKinds(root: ServerTestHarness, slug: string): unknown[] {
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
      "kind" in entry
        ? [entry.kind]
        : [],
    );
}

test("an invocation whose host call outlives its bound logs the host's deadline, and the deadline error thrown again later logs as the guest's", {
  tags: ["slow"],
}, async () => {
  await using root = await createServerHarness({
    pluginSpawn: spawn,
    logLevel: "warn",
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]), fetch: heldFetch },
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
  await run("hold", PluginHostDeadlineError);
  expect(failureKinds(root, "held-caller")).toEqual([HOST_DEADLINE]);
  await run("replay", "exceeded");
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

  await runNamed("named", namedMessage);
  await runNamed("marked", markedMessage);
  await runWorded("worded", lossMessage);
  expect(failureKinds(root, "named-guest")).toEqual([GUEST_ERROR, GUEST_ERROR]);
  expect(failureKinds(root, "worded-guest")).toEqual([GUEST_ERROR]);
});
