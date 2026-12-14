// @subject packages/server/src/domain/chat/engine/pipeline.ts
// A chat turn whose plugin tools the route refuses as written: an installed guest registers two tools, and the row's one
// route compiles each tool strict and takes one strict tool per request. The door stands the tools down with its own
// notice, and the pipeline raises no `tools_unsupported` beside it, because the route does carry tools.
import { spawn } from "node:child_process";
import type { ChatWarningCode } from "@orb/contracts/chat";
import { SETTINGS_ADJUSTED_CODE } from "@orb/contracts/chat";
import { CUSTOM_OPENAI_PROVIDER_ID, WARNING_CODE, WIRE } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { expect, test } from "@orb/testkit/node";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL, makePluginBundle, seedInstalledPlugin, seedPluginGrant } from "@orb/testkit/node/composed";
import { coreHttpRoom, coreProse } from "../engine/core-physical.ts";
import { turnWireBody } from "./turn-rpg-physical.ts";

const TOOLS_UNSUPPORTED = "tools_unsupported" satisfies ChatWarningCode;
const REPLY = "The keeper answers without a tool.";

const manifest = pluginManifestSchema.parse({
  id: "withheld-pair",
  name: "Withheld tool pair",
  description: "Registers two tools for a route that takes one strict tool.",
  version: "1.0.0",
  hostVersion: PLUGIN_HOST_VERSIONS[0],
  entry: PLUGIN_MAIN_ENTRY,
  capabilities: ["tools.register"],
});
const tool = (name: string): string =>
  `host.tools.register({name:${JSON.stringify(name)},description:"Look one thing up",parameters:{type:"object",properties:{},additionalProperties:false},handler:async()=>"done"});`;
const GUEST = `const host=orb.host(1);${tool("first")}${tool("second")}`;

// Red on the tools notice forced to unsupported in the pipeline's attach gate: the room hears `tools_unsupported` beside
// the withheld notice.
test("a turn whose plugin tools the route withholds raises one withheld notice and no tools_unsupported", { tags: "slow" }, async () => {
  const wires: Awaited<ReturnType<typeof turnWireBody>>[] = [];
  await using h = await coreHttpRoom(
    [
      async (request): Promise<Response> => {
        wires.push(await turnWireBody(request));
        return coreProse(REPLY);
      },
    ],
    { server: { pluginSpawn: spawn } },
  );
  const installed = await seedInstalledPlugin(h.root, { caller: h.owner, bundle: makePluginBundle(manifest, GUEST, h.root.clock.now()), grant: [] });
  const enabled = await seedPluginGrant(h.root, {
    caller: h.owner,
    pluginId: installed.outcome.id,
    grant: manifest.capabilities,
    acknowledgedNetHosts: [],
    enable: true,
  });
  expect(enabled.outcome.status).toBe("enabled");
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: {
      kind: "generation",
      server: { detectServer: false },
      generation: {
        input: ["text"],
        context: { window: 32_000 },
        tools: { parallel: true, silencesProse: false },
        output: { structured: ["schema"], structuredLimits: { maxStrictTools: 1 } },
      },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { strictJson: "default-on", structuredCarrier: "compiled" } },
      ],
    },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });

  const sent = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Look it up." });
  expect(sent.messages.filter((message) => message.role === "assistant")).toMatchObject([{ content: REPLY }]);
  expect(wires).toHaveLength(1);
  expect(wires[0]?.["tools"]).toBeUndefined();
  const warnings = (await h.root.services.chat.replayChatEvents({ principal: h.owner, chatId: h.chatId })).flatMap(({ event }) =>
    event.type === "warning" ? [event.code === SETTINGS_ADJUSTED_CODE ? event.adjustment : event.code] : [],
  );
  expect(warnings.filter((code) => code === WARNING_CODE.toolsWithheldByRoute)).toHaveLength(1);
  expect(warnings).not.toContain(TOOLS_UNSUPPORTED);
});
