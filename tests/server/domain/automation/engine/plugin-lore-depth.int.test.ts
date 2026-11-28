// A rule that runs a plugin tool which writes lore does not re-fire on that lore: the tool is invoked at the depth
// of the event the rule fired on, so the plugin's write stamps one deeper, as a rule's own lore write does.
// @subject packages/server/src/domain/plugin/substrate/bridge.ts
// @subject packages/server/src/domain/tool-use/verbs/register-plugin-tool.ts
// @subject packages/server/src/domain/automation/engine/arm-executors.ts

import { spawn } from "node:child_process";
import { AUTOMATION_DEPTH_HARD_CAP } from "@orb/contracts/chat";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema, pluginToolWireName } from "@orb/contracts/plugin";
import { createBookSchema, createEntrySchema } from "@orb/contracts/world-info";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, makePluginBundle } from "@orb/testkit/node/composed";
import { enabledRule } from "../runtime.fixtures.ts";

const MANIFEST = pluginManifestSchema.parse({
  id: "chronicler",
  name: "Chronicler",
  version: "1.0.0",
  hostVersion: PLUGIN_HOST_VERSIONS[0],
  entry: PLUGIN_MAIN_ENTRY,
  description: "Writes one lore entry when asked.",
  capabilities: ["tools.register", "chat.read", "worldinfo.write"],
});
const TOOL = "chronicle";
const NOTE = "The chronicler's note.";
const TOOL_SOURCE = `const h = orb.host(1);
h.tools.register({
  name: ${JSON.stringify(TOOL)},
  description: "Write one lore entry into the given book.",
  parameters: { type: "object", properties: { bookId: { type: "string" } }, required: ["bookId"], additionalProperties: false },
  handler: async (args) => {
    await h.worldInfo.upsertEntry(h.chat.current(), { bookId: args.bookId, entryKey: "echo", keys: ["echo"], contentTemplate: ${JSON.stringify(NOTE)} });
    return "written";
  },
});`;

interface Room {
  readonly root: ServerTestHarness;
  readonly chatId: Awaited<ReturnType<ServerTestHarness["services"]["chat"]["startChat"]>>["chat"]["id"];
  readonly bookId: Awaited<ReturnType<ServerTestHarness["services"]["worldInfo"]["createBook"]>>["id"];
}

async function roomWithChronicler(root: ServerTestHarness): Promise<Room> {
  const principal = await root.principalFor(root.ownerId);
  const installed = await root.services.plugin.install({ caller: principal, bundle: makePluginBundle(MANIFEST, TOOL_SOURCE, root.clock.now()), grant: [] });
  await root.services.plugin.setGrant({ caller: principal, pluginId: installed.id, grant: MANIFEST.capabilities, acknowledgedNetHosts: [], enable: true });
  const { chat } = await root.services.chat.startChat({ principal, characterIds: [], opening: "none" });
  const book = await root.services.worldInfo.createBook({ principal, input: createBookSchema.parse({ name: "Chronicle" }) });
  await root.services.worldInfo.attachToChat({ principal, chatId: chat.id, bookId: book.id });
  return { root, chatId: chat.id, bookId: book.id };
}

async function chroniclerRule(room: Room, matchAutomationEvents: boolean): Promise<Awaited<ReturnType<typeof enabledRule>>> {
  return await enabledRule(room.root, {
    chatId: room.chatId,
    name: "Chronicles lore when lore lands",
    trigger: { bus: "chat", type: "wiEntryAttached" },
    matchAutomationEvents,
    // A loop past the depth guard would stop here instead of running for the whole hour.
    maxFiresPerHour: 6,
    actions: [{ type: "run_tool", name: pluginToolWireName(MANIFEST.id, TOOL), argsTemplate: JSON.stringify({ bookId: room.bookId }) }],
  });
}

async function humanWritesLore(room: Room): Promise<void> {
  const principal = await room.root.principalFor(room.root.ownerId);
  await room.root.services.worldInfo.createEntry({
    principal,
    bookId: room.bookId,
    input: createEntrySchema.parse({ title: "Harbor", content: "It floods." }),
  });
  await room.root.settleBackground();
}

test("a rule whose plugin tool writes lore on wiEntryAttached does not re-fire on that lore", { tags: ["slow"] }, async () => {
  await using root = await createServerHarness({ pluginSpawn: spawn });
  const principal = await root.principalFor(root.ownerId);
  const room = await roomWithChronicler(root);
  const rule = await chroniclerRule(room, false);
  await humanWritesLore(room);
  // The positive control: the rule fired on the human entry and the plugin's write landed.
  expect((await root.services.worldInfo.listEntries({ principal, bookId: room.bookId })).map((entry) => entry.content).toSorted()).toEqual(
    [NOTE, "It floods."].toSorted(),
  );
  expect((await root.services.automation.listFires({ principal, ruleId: rule.id })).map((fire) => fire.outcome)).toEqual(["fired"]);
});

test("the same rule opted into automation events climbs to the hard depth cap and stops", { tags: ["slow"] }, async () => {
  await using root = await createServerHarness({ pluginSpawn: spawn });
  const principal = await root.principalFor(root.ownerId);
  const room = await roomWithChronicler(root);
  const rule = await chroniclerRule(room, true);
  await humanWritesLore(room);
  const outcomes = (await root.services.automation.listFires({ principal, ruleId: rule.id })).map((fire) => fire.outcome);
  expect(outcomes.toSorted()).toEqual([...Array.from({ length: AUTOMATION_DEPTH_HARD_CAP }, () => "fired"), "depth_refused"].toSorted());
});
