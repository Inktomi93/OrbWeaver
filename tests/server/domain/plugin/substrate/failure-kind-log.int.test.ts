// @subject packages/server/src/domain/plugin/substrate/failure-log.ts
// @subject packages/server/src/infra/plugin-host/marshal.ts
// A guest's uncaught failure reaches the server log with the kind the host knows, across the real broker and Worker:
// a host call past its bound logs as the host's deadline by the host's own mark, and a guest error that names itself
// after a host failure, by its name or by its message, logs as the guest's. The remote end of `net.fetch` is scripted
// at the network edge.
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
const COMMAND = "go";

// The remote end that never answers: it gives up only when its request is aborted, as the host's deadline aborts it.
const heldFetch: typeof fetch = (_input, init) =>
  new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("the held request was aborted")), { once: true });
  });

// What the invoke rejects with: the host's error class, or the message the guest threw.
type Rejection = string | typeof PluginHostDeadlineError;

// One guest whose only command fails without catching: its slug, the capabilities it holds, its command's handler
// source, and what the invoke rejects with.
interface FailingGuest {
  readonly slug: string;
  readonly capabilities: readonly PluginCapability[];
  readonly onRun: string;
  readonly rejection: Rejection;
}

async function failingGuest(root: ServerTestHarness, { slug, capabilities, onRun, rejection }: FailingGuest): Promise<unknown[]> {
  const caller = await root.principalFor(root.ownerId);
  const manifest = pluginManifestSchema.parse({
    id: slug,
    name: slug,
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "Fails its one command without catching.",
    capabilities: ["ui.surface", ...capabilities],
    ...(capabilities.length === 0 ? {} : { netHosts: [NET_HOST] }),
  });
  const source = `const h = orb.host(1);\nh.ui.registerCommand({ name: "${COMMAND}", describe: "fails", onRun: ${onRun} });`;
  const installed = await root.services.plugin.install({ caller, bundle: makePluginBundle(manifest, source, root.clock.now()), grant: [] });
  await root.services.plugin.setGrant({
    caller,
    pluginId: installed.id,
    grant: manifest.capabilities,
    acknowledgedNetHosts: manifest.netHosts ?? [],
    enable: true,
  });
  await expect(
    root.services.plugin.invokeUiCommand({ signal: new AbortController().signal, caller, pluginId: installed.id, name: COMMAND, chatId: null, args: "{}" }),
  ).rejects.toThrow(rejection);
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

test("a guest that leaves a host call past its bound uncaught logs the host's deadline", { tags: ["slow"] }, async () => {
  await using root = await createServerHarness({
    pluginSpawn: spawn,
    logLevel: "warn",
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]), fetch: heldFetch },
  });

  // No door shortens `HOST_FN_DEADLINE_MS`: the call waits the production deadline in real time.
  expect(
    await failingGuest(root, {
      slug: "held-caller",
      capabilities: ["net.fetch"],
      onRun: `async () => { await h.net.fetch("${HELD_URL}"); }`,
      rejection: PluginHostDeadlineError,
    }),
  ).toEqual([HOST_DEADLINE]);
});

test("a guest error named after the host's deadline, or worded as the broker's loss, logs as the guest's", { tags: ["slow"] }, async () => {
  await using root = await createServerHarness({ pluginSpawn: spawn, logLevel: "warn" });
  const deadlineName = new PluginHostDeadlineError("getVariables", 1).name;

  const namedMessage = "getVariables exceeded its bound";
  const lossMessage = "plugin broker: worker exited (1)";

  expect(
    await failingGuest(root, {
      slug: "named-deadline",
      capabilities: [],
      onRun: `() => { const e = new Error("${namedMessage}"); e.name = "${deadlineName}"; throw e; }`,
      rejection: namedMessage,
    }),
  ).toEqual([GUEST_ERROR]);
  expect(
    await failingGuest(root, { slug: "worded-loss", capabilities: [], onRun: `() => { throw new Error("${lossMessage}"); }`, rejection: lossMessage }),
  ).toEqual([GUEST_ERROR]);
});
