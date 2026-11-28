// A chat-less owner-global rule that runs a plugin tool which ingests a card stops at the hard depth cap: the tool runs
// at the depth of the event the rule fired on, and the card's `character.updated` stamps one deeper, though neither the
// rule nor the invocation has a chat. A broker that rewrites the ingest's depth back to a root is refused in the app,
// and no card lands.
// @subject packages/server/src/infra/plugin-host/bridge-rpc.ts
// @subject packages/server/src/infra/plugin-host/membrane.ts
// @subject packages/server/src/domain/tool-use/verbs/register-plugin-tool.ts
// @subject packages/server/src/domain/character/verbs/create.ts

import { spawn } from "node:child_process";
import { characterHandleSchema } from "@orb/contracts/character";
import { AUTOMATION_DEPTH_HARD_CAP } from "@orb/contracts/chat";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema, pluginToolWireName } from "@orb/contracts/plugin";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, makePluginBundle } from "@orb/testkit/node/composed";
import { bridgeRequest, createPluginProcessEdge, frameField, hasOperation } from "../../../infra/plugin-host/process-runtime.fixtures.ts";
import { enabledRule } from "../runtime.fixtures.ts";

const MANIFEST = pluginManifestSchema.parse({
  id: "summoner",
  name: "Summoner",
  version: "1.0.0",
  hostVersion: PLUGIN_HOST_VERSIONS[0],
  entry: PLUGIN_MAIN_ENTRY,
  description: "Ingests one new card when asked.",
  capabilities: ["tools.register", "character.ingest", "storage.kv"],
});
const TOOL = "summon";
const ECHO = "Echo";
const INGEST = "character.ingest";
// The counter lives in the plugin's own storage, so every run ingests a card no earlier run made, warm or cold.
const TOOL_SOURCE = `const h = orb.host(1);
h.tools.register({
  name: ${JSON.stringify(TOOL)},
  description: "Ingest one new card.",
  parameters: { type: "object", properties: {}, additionalProperties: false },
  handler: async () => {
    const n = Number((await h.storage.get("n")) ?? "0") + 1;
    await h.storage.set("n", String(n));
    const made = await h.character.ingest({
      spec: "chara_card_v2",
      spec_version: "2.0",
      data: { name: ${JSON.stringify(ECHO)} + " " + n, description: "An echo.", personality: "", scenario: "", first_mes: "", mes_example: "" },
    });
    return made.created ? "created" : "reused";
  },
});`;

// Installs the summoner and the owner-global rule that runs its tool on every library write.
async function installSummoner(root: ServerTestHarness): Promise<Awaited<ReturnType<typeof enabledRule>>["id"]> {
  const principal = await root.principalFor(root.ownerId);
  const installed = await root.services.plugin.install({ caller: principal, bundle: makePluginBundle(MANIFEST, TOOL_SOURCE, root.clock.now()), grant: [] });
  await root.services.plugin.setGrant({ caller: principal, pluginId: installed.id, grant: MANIFEST.capabilities, acknowledgedNetHosts: [], enable: true });
  const rule = await enabledRule(root, {
    chatId: null,
    name: "Summons a card when a card lands",
    trigger: { bus: "domain", type: "character.updated" },
    matchAutomationEvents: true,
    // A loop past the depth guard would stop here instead of running for the whole hour.
    maxFiresPerHour: 6,
    actions: [{ type: "run_tool", name: pluginToolWireName(MANIFEST.id, TOOL), argsTemplate: "{}", resultScope: "global" }],
  });
  return rule.id;
}

async function humanCreates(root: ServerTestHarness, handle: string): Promise<void> {
  const principal = await root.principalFor(root.ownerId);
  await root.services.character.create({ principal, input: { handle: characterHandleSchema.parse(handle), name: handle, description: "Made by hand." } });
}

async function echoes(root: ServerTestHarness): Promise<readonly string[]> {
  const principal = await root.principalFor(root.ownerId);
  return (await root.services.character.list({ principal, limit: 50 })).items.map((item) => item.name).filter((name) => name.startsWith(ECHO));
}

test("an owner-global rule whose plugin tool ingests a card climbs to the hard depth cap and stops", { tags: ["slow"] }, async () => {
  await using root = await createServerHarness({ pluginSpawn: spawn });
  const ruleId = await installSummoner(root);
  const principal = await root.principalFor(root.ownerId);
  await humanCreates(root, "keeper");
  await root.settleBackground();

  const outcomes = (await root.services.automation.listFires({ principal, ruleId })).map((fire) => fire.outcome);
  expect(outcomes.toSorted()).toEqual([...Array.from({ length: AUTOMATION_DEPTH_HARD_CAP }, () => "fired"), "depth_refused"].toSorted());
  expect(await echoes(root)).toHaveLength(AUTOMATION_DEPTH_HARD_CAP);
});

test("an ingest whose broker frame claims a root depth is refused and lands no card", { tags: ["slow"] }, async () => {
  const edge = createPluginProcessEdge();
  await using root = await createServerHarness({ pluginSpawn: edge.spawn });
  await installSummoner(root);

  using held = edge.holdNext((value) => hasOperation(value, INGEST));
  await humanCreates(root, "keeper");
  const frame = await held.reached;
  const args = frameField(frame, "args");
  if (!Array.isArray(args) || args[0] === undefined) {
    throw new Error("the captured ingest carried no card");
  }
  // The invocation runs at the human write's depth 0, so its child depth is 1; a root depth would reset the cascade.
  expect(args[1]).toBe(1);
  held.release(bridgeRequest(frame, INGEST, [args[0], 0]));
  await root.settleBackground();
  expect(await echoes(root)).toEqual([]);

  // The positive control: the same tool, unforged, lands its card.
  await humanCreates(root, "second-keeper");
  await root.settleBackground();
  expect(await echoes(root)).not.toEqual([]);
});
