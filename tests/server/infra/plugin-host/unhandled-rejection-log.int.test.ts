// A real guest's promise rejection that nothing handles reaches that plugin's log once, as an error line with its
// message. A rejection handled at once, or later inside the same job drain, logs nothing; one handled only after the
// drain that reported it is not reported again.
// @subject packages/server/src/infra/plugin-host/rejection-tracker.ts
// @subject packages/server/src/infra/plugin-host/cpu-guard.ts
import { spawn } from "node:child_process";
import type { PluginLogLevel } from "@orb/contracts/plugin";
import { HOST_FUNCTION_CAPABILITY, PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness, makePluginBundle } from "@orb/testkit/node/composed";

const UNHANDLED = "plain-reject-marker";
const HANDLED_AT_ONCE = "handled-at-once-marker";
const HANDLED_IN_DRAIN = "handled-in-drain-marker";
const HANDLED_AFTER_DRAIN = "handled-after-drain-marker";
const ASYNC_UNHANDLED = "async-throw-marker";
// The guest logs this from the late handler, so the case knows the post-drain handler ran before it reads the log.
const LATE_HANDLER_RAN = "late-handler-ran";
const ERROR: PluginLogLevel = "error";
const STORAGE = HOST_FUNCTION_CAPABILITY["storage.get"];

const SOURCE = `const h = orb.host(1);
Promise.reject(new TypeError(${JSON.stringify(UNHANDLED)}));
Promise.reject(new Error(${JSON.stringify(HANDLED_AT_ONCE)})).catch(() => {});
const inDrain = Promise.reject(new Error(${JSON.stringify(HANDLED_IN_DRAIN)}));
Promise.resolve().then(() => inDrain.catch(() => {}));
(async () => { throw new RangeError(${JSON.stringify(ASYNC_UNHANDLED)}); })();
const afterDrain = Promise.reject(new Error(${JSON.stringify(HANDLED_AFTER_DRAIN)}));
h.storage.get("k").then(() => afterDrain.catch(() => { h.log.info(${JSON.stringify(LATE_HANDLER_RAN)}); }));`;

test("an unhandled guest rejection logs once with its message, and a handled one logs nothing", { tags: ["slow"] }, async () => {
  await using root = await createServerHarness({ pluginSpawn: spawn });
  const caller = await root.principalFor(root.ownerId);
  const manifest = pluginManifestSchema.parse({
    id: "rejections",
    name: "Rejections",
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "Rejects promises",
    capabilities: [STORAGE],
  });
  const installed = await root.services.plugin.install({ caller, bundle: makePluginBundle(manifest, SOURCE, root.clock.now()), grant: [] });
  const enabled = await root.services.plugin.setGrant({ caller, pluginId: installed.id, grant: [STORAGE], acknowledgedNetHosts: [], enable: true });
  expect(enabled.status).toBe("enabled");

  const readLog = (): ReturnType<typeof root.services.plugin.getLog> => root.services.plugin.getLog({ caller, pluginId: installed.id });
  // The positive control: the handler attached after the reporting drain ran.
  await expect.poll(async () => (await readLog()).map(({ message }) => message)).toContain(LATE_HANDLER_RAN);
  const lines = await readLog();
  const linesNaming = (marker: string): readonly { readonly level: PluginLogLevel; readonly message: string }[] =>
    lines.filter(({ message }) => message.includes(marker));

  expect(linesNaming(UNHANDLED)).toEqual([{ level: ERROR, message: expect.stringContaining(`TypeError: ${UNHANDLED}`), at: expect.any(Number) }]);
  expect(linesNaming(ASYNC_UNHANDLED)).toEqual([{ level: ERROR, message: expect.stringContaining(`RangeError: ${ASYNC_UNHANDLED}`), at: expect.any(Number) }]);
  // Unhandled when its drain ended, so reported there, and not again when the late handler attached.
  expect(linesNaming(HANDLED_AFTER_DRAIN)).toHaveLength(1);
  expect(linesNaming(HANDLED_AT_ONCE)).toEqual([]);
  expect(linesNaming(HANDLED_IN_DRAIN)).toEqual([]);
});
