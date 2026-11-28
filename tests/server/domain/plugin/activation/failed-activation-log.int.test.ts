// A plugin whose activation fails keeps what it logged before it stopped: the owner's activity read for an errored plugin, which has no
// running instance, returns those lines instead of nothing, and a later healthy activation leaves only its own. Production entry: the plugin
// service over a real sandbox runtime, the guest installed and enabled through the production verbs and read through `getLog`. Layer: Node
// integration. Red: an errored plugin whose activity read is empty, so the owner is told it failed and never what it said.
// @subject packages/server/src/domain/plugin/activation/activate.ts
// @subject packages/server/src/domain/plugin/verbs/get-plugin-log.ts

import { spawn } from "node:child_process";
import type { PluginCapability, PluginStatus } from "@orb/contracts/plugin";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { PluginCrashedError } from "@orb/server/domain/plugin";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  freshHeldDb,
  makePluginBundle,
} from "@orb/testkit/node/composed";

const CAPABILITIES = ["chat.read", "tools.register"] as const satisfies readonly PluginCapability[];
const SAID_BEFORE = "the lamp is lit";
const FAILURE = "the lamp broke on its first breath";
const FAILING_SOURCE = `const h = orb.host(1);
h.log.info(${JSON.stringify(SAID_BEFORE)});
throw new Error(${JSON.stringify(FAILURE)});`;
const HEALTHY_SOURCE = `const h = orb.host(1);
h.log.info("the lamp holds");`;
const SAID_BY_SECOND = "the lamp was lit again";
const TOOL_TWICE = `const h = orb.host(1);
h.log.info(${JSON.stringify(SAID_BY_SECOND)});
const def = { name: "glow", description: "Glow.", parameters: { type: "object", properties: {}, additionalProperties: false }, handler: async () => "glowing" };
h.tools.register(def);
h.tools.register(def);`;
const ERRORED = "errored" satisfies PluginStatus;

const MANIFEST = pluginManifestSchema.parse({
  id: "lamp-lighter",
  name: "Lamp lighter",
  version: "1.0.0",
  hostVersion: PLUGIN_HOST_VERSIONS[0],
  entry: PLUGIN_MAIN_ENTRY,
  description: "Lights the lamp when it starts.",
  capabilities: CAPABILITIES,
});

test("an errored plugin's activity read returns what it logged before its activation failed, until a healthy activation replaces it", {
  tags: ["slow"],
}, async () => {
  using held = await freshHeldDb();
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "Noted.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using h = await createChatRoot({ providerFetch: provider.execute, memoryEnabled: false, server: { pluginSpawn: spawn, db: held.db } });
  const { root, owner } = h;
  const installed = await root.services.plugin.install({ caller: owner, bundle: makePluginBundle(MANIFEST, FAILING_SOURCE, root.clock.now()), grant: [] });
  await root.services.plugin.setGrant({ caller: owner, pluginId: installed.id, grant: [...CAPABILITIES], acknowledgedNetHosts: [], enable: true });
  const listed = (await root.services.plugin.list({ caller: owner })).find(({ id }) => id === installed.id);
  expect(listed?.status).toBe(ERRORED);
  expect(listed?.lastError).toContain(FAILURE);

  const heard = async (): Promise<string[]> => (await root.services.plugin.getLog({ caller: owner, pluginId: installed.id })).map((line) => line.message);
  expect(await heard()).toContain(SAID_BEFORE);

  // The control: the same plugin upgraded to a source that activates cleanly leaves the failed attempt's lines behind.
  const healthy = makePluginBundle({ ...MANIFEST, version: "1.0.1" }, HEALTHY_SOURCE, root.clock.now());
  await root.services.plugin.upgrade({ caller: owner, pluginId: installed.id, bundle: healthy });
  await root.services.plugin.setEnabled({ caller: owner, pluginId: installed.id, enabled: true });
  const afterwards = await heard();
  expect(afterwards).toContain("the lamp holds");
  expect(afterwards).not.toContain(SAID_BEFORE);
});

test("an errored plugin's activity read shows only its latest failed attempt, even when that attempt failed at registration instead of at main.js", {
  tags: ["slow"],
}, async () => {
  using held = await freshHeldDb();
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "Noted.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using h = await createChatRoot({ providerFetch: provider.execute, memoryEnabled: false, server: { pluginSpawn: spawn, db: held.db } });
  const { root, owner } = h;
  const installed = await root.services.plugin.install({ caller: owner, bundle: makePluginBundle(MANIFEST, FAILING_SOURCE, root.clock.now()), grant: [] });
  await root.services.plugin.setGrant({ caller: owner, pluginId: installed.id, grant: [...CAPABILITIES], acknowledgedNetHosts: [], enable: true });
  const heard = async (): Promise<string[]> => (await root.services.plugin.getLog({ caller: owner, pluginId: installed.id })).map((line) => line.message);
  expect(await heard()).toContain(SAID_BEFORE);

  // The second attempt gets past main.js and dies registering the same tool twice: a different failure arm than the first.
  const second = makePluginBundle({ ...MANIFEST, version: "1.0.1" }, TOOL_TWICE, root.clock.now());
  await root.services.plugin.upgrade({ caller: owner, pluginId: installed.id, bundle: second });
  await expect(root.services.plugin.setEnabled({ caller: owner, pluginId: installed.id, enabled: true })).rejects.toBeInstanceOf(PluginCrashedError);
  const listed = (await root.services.plugin.list({ caller: owner })).find(({ id }) => id === installed.id);
  expect(listed?.status).toBe(ERRORED);
  expect(listed?.lastError).toContain("registration failed");
  const afterwards = await heard();
  expect(afterwards).toContain(SAID_BY_SECOND);
  expect(afterwards).not.toContain(SAID_BEFORE);
});
