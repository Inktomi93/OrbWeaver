// @subject packages/server/src/domain/tool-use/verbs/register-agent-tool.ts
// @subject packages/server/src/domain/tool-use/substrate/partition.ts
// @subject packages/server/src/domain/buddy/verbs/agent-tools.ts
// The agent partition (D366) through the composed root: a rule can never name the buddy's tools, and the buddy's
// model can never reach a plugin tool its user installed. Each direction carries a control on its own side.

import { spawn } from "node:child_process";
import { AUTOMATION_RULE_REFUSAL_CODE, ruleRefusalReason } from "@orb/contracts/automation";
import { BUDDY_TOOL_NAMES } from "@orb/contracts/buddy";
import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema, pluginToolWireName } from "@orb/contracts/plugin";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { finiteReplies, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  seedInstalledPlugin,
  seedPluginGrant,
} from "@orb/testkit/node/composed";
import { terminalSseLine } from "@orb/testkit/node/helpers";
import { strToU8, zipSync } from "fflate";
import { z } from "zod";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, runBuild } from "./build-run.ts";

const MANIFEST = pluginManifestSchema.parse({
  id: "partition-control",
  name: "Partition control",
  description: "A plugin tool on the user's own shelf.",
  version: "1.0.0",
  hostVersion: PLUGIN_HOST_VERSIONS[0],
  entry: PLUGIN_MAIN_ENTRY,
  capabilities: ["tools.register"],
});
const GUEST = `const host = orb.host(1);
host.tools.register({
  name: "stamp",
  description: "Answer a marker.",
  parameters: { type: "object", properties: {}, additionalProperties: false },
  handler: async () => "stamped"
});`;
const PLUGIN_TOOL = pluginToolWireName(MANIFEST.id, "stamp");
const toolsSchema = z.object({ tools: z.array(z.object({ function: z.object({ name: z.string() }) })).optional() });
const call = (name: string, args: Record<string, unknown>): { readonly name: string; readonly argumentsJson: string } => ({
  name,
  argumentsJson: JSON.stringify(args),
});

// A server with no grammar on its tool calls (vLLM, llama.cpp) returns whatever name the model wrote. The corpus
// refuses an unoffered name, so this one step answers as such a server does.
function unofferedCallStream(name: string): Response {
  const toolCalls = [{ index: 0, id: "unoffered-call", type: "function", function: { name, arguments: "{}" } }];
  return new Response(
    `data: ${JSON.stringify({ choices: [{ delta: { content: "", ["tool_calls"]: toolCalls } }] })}\n\n${terminalSseLine({ finishReason: "tool_calls" })}\n\ndata: [DONE]\n\n`,
    { headers: { "content-type": "text/event-stream" } },
  );
}

test("a rule never reaches the buddy's tools, and the buddy never reaches a plugin tool", { tags: ["slow"], timeout: 120_000 }, async () => {
  const offered: string[][] = [];
  using replies = finiteReplies("partition", [
    { text: "", toolCalls: [call("write", { path: "kept-out.txt", content: "no grant" })] },
    { text: "", toolCalls: [call("bash", { script: "echo control; ls" })] },
    { text: "Done.", toolCalls: [] },
  ]);
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  // The second step names the live plugin tool the buddy was never offered.
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method !== "POST" || !request.url.endsWith("/chat/completions")) {
      return await provider.execute(request);
    }
    offered.push(toolsSchema.parse(await request.clone().json()).tools?.map((tool) => tool.function.name) ?? []);
    return offered.length === 2 ? unofferedCallStream(PLUGIN_TOOL) : await provider.execute(request);
  };
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: edge, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  const installed = await seedInstalledPlugin(root, {
    caller: principal,
    bundle: zipSync({ [PLUGIN_MANIFEST_ENTRY]: strToU8(JSON.stringify(MANIFEST)), [PLUGIN_MAIN_ENTRY]: strToU8(GUEST) }),
    grant: [],
  });
  const enabled = await seedPluginGrant(root, {
    caller: principal,
    pluginId: installed.outcome.id,
    grant: MANIFEST.capabilities,
    acknowledgedNetHosts: [],
    enable: true,
  });
  expect(enabled.outcome.status).toBe("enabled");
  await caller.buddy.hatch({ grants: ["build"], connectionId: await buddyModel(caller) });

  // A rule names a tool by its wire name: the plugin's resolves, the buddy's does not.
  const chatId = (await root.services.chat.startChat({ principal, characterIds: [], opening: "none" })).chat.id;
  const ruleNaming = (name: string): Parameters<typeof root.services.automation.createRule>[0] => ({
    principal,
    chatId,
    name: `Partition ${name}`,
    timeZone: UTC_TIME_ZONE,
    trigger: { bus: "chat", type: "messageCommitted" },
    actions: [{ type: "run_tool", name, argsTemplate: "{}", resultVar: "partition_result", resultScope: "global" }],
  });
  await expect(root.services.automation.createRule(ruleNaming(PLUGIN_TOOL))).resolves.toMatchObject({ name: `Partition ${PLUGIN_TOOL}` });
  for (const name of BUDDY_TOOL_NAMES) {
    await expect(root.services.automation.createRule(ruleNaming(name))).rejects.toMatchObject({
      code: ruleRefusalReason(AUTOMATION_RULE_REFUSAL_CODE.unknownTool),
    });
  }

  // The buddy is offered only its own tools while the plugin tool is live on its user's shelf, and a call that names
  // the plugin tool anyway is answered as unknown: the plugin never runs.
  const connection = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      server: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
  const sessionId = (await caller.buddy.startSession({ name: "partition" })).id;
  builtResult(await runBuild(root, principal, { sessionId, text: "Stamp it." }));

  expect(offered).toStrictEqual([
    ["bash", "write", "edit", "ask_user"],
    ["bash", "write", "edit", "ask_user"],
    ["bash", "write", "edit", "ask_user"],
    ["bash", "write", "edit", "ask_user"],
  ]);
  const results = (await caller.buddy.transcript({ sessionId })).filter((entry) => entry.kind === "tool");
  expect(results.map((entry) => [entry.name, entry.isError])).toStrictEqual([
    ["write", true],
    [PLUGIN_TOOL, true],
    ["bash", false],
  ]);
  expect(JSON.parse(present(results[1]).result)).toStrictEqual({ error: `unknown tool: ${PLUGIN_TOOL}` });
  // Without the workspace-write grant the offered write lands nothing; bash, which build covers, still runs.
  const bashResult = present(results[2]).result;
  expect(bashResult).toContain("control");
  expect(bashResult).not.toContain("kept-out.txt");
});
