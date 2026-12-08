// A thinking model's tool loop on a router carries step one's thinking into step two only where the router forwards it
// to the model: OpenRouter and NanoGPT do for Kimi K3, LiteRouter drops it, so there the loop sends none back.
// @subject packages/inference/src/capability/sources/measured/openrouter.ts
// @subject packages/inference/src/capability/sources/measured/nanogpt.ts
// @subject packages/server/src/domain/chat/engine/pipeline.ts
import { spawn } from "node:child_process";
import type { ProviderId } from "@orb/contracts/inference";
import { LITEROUTER_PROVIDER_ID, NANOGPT_PROVIDER_ID, OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema, pluginToolWireName } from "@orb/contracts/plugin";
import { makePromptConfig, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createChatRoot, makePluginBundle, SECRET_BOX_TEST_KEY, seedInstalledPlugin, seedPluginGrant } from "@orb/testkit/node/composed";
import { z } from "zod";

const OPENROUTER: ProviderId = providerIdSchema.parse(OPENROUTER_PROVIDER_ID);
const PLUGIN = "router-lookup";
const TOOL = pluginToolWireName(PLUGIN, "lookup");
const THOUGHT = "The keeper asked for the ledger; the lookup tool holds it.";
const ANSWER = "The ledger is kept.";
const CALL_ID = "call-ledger-1";

/** The router's chat-completions stream: `delta` frames, then the terminal frame with its reason and usage. */
function sse(deltas: readonly Readonly<Record<string, unknown>>[], finish: string): Response {
  const frame = (choice: Readonly<Record<string, unknown>>, usage?: Readonly<Record<string, number>>): string =>
    `data: ${JSON.stringify({ id: "gen-router", object: "chat.completion.chunk", created: 1, model: "m", choices: [choice], ...(usage === undefined ? {} : { usage }) })}\n\n`;
  const body = [
    ...deltas.map((delta) => frame({ index: 0, delta, ["finish_reason"]: null })),
    frame({ index: 0, delta: {}, ["finish_reason"]: finish }, { ["prompt_tokens"]: 10, ["completion_tokens"]: 5, ["total_tokens"]: 15 }),
    "data: [DONE]\n\n",
  ].join("");
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

/** Step one thinks in the router's own reasoning field and calls the tool; step two answers. */
function stepOne(reasoningDelta: Readonly<Record<string, unknown>>): Response {
  return sse(
    [{ role: "assistant", ...reasoningDelta }, { ["tool_calls"]: [{ index: 0, id: CALL_ID, type: "function", function: { name: TOOL, arguments: "{}" } }] }],
    "tool_calls",
  );
}

// The live list rows for Kimi K3 on each router, trimmed to the fields their readers keep.
const KIMI_ON_OPENROUTER = {
  id: "moonshotai/kimi-k3",
  name: "Kimi K3",
  ["context_length"]: 1_048_576,
  architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] },
  ["supported_parameters"]: ["include_reasoning", "max_tokens", "reasoning", "reasoning_effort", "tool_choice", "tools"],
  ["top_provider"]: { ["context_length"]: 1_048_576, ["max_completion_tokens"]: 943_718, ["is_moderated"]: false },
  reasoning: { mandatory: false, ["default_enabled"]: true, ["supported_efforts"]: ["max", "high", "low", "none"], ["default_effort"]: "max" },
};
const KIMI_ON_NANOGPT = {
  id: "moonshotai/kimi-k3",
  object: "model",
  name: "Kimi K3",
  ["context_length"]: 1_048_576,
  ["max_output_tokens"]: null,
  capabilities: { vision: false, reasoning: true, ["tool_calling"]: true, ["parallel_tool_calls"]: false, ["structured_output"]: true },
  ["reasoning_efforts"]: ["low", "high", "max"],
};
const KIMI_ON_LITEROUTER = {
  id: "kimi-k3:full-context",
  object: "model",
  type: "chat",
  variant: "full-context",
  ["context_window"]: 1_048_576,
  ["max_output_tokens"]: 943_718,
  capabilities: { tools: true, reasoning: true, ["structured_output"]: false },
  ["capability_details"]: { reasoning: { status: "supported" } },
  ["supported_parameters"]: ["include_reasoning", "max_tokens", "reasoning", "reasoning_effort", "tool_choice", "tools"],
  endpoints: { ["chat_completions"]: { status: "supported", path: "/v1/chat/completions" } },
};

/** Each router, the list its reader asks for, the field its stream thinks in, and the field step two carries it back
 *  in, or none where the router drops it. */
const ROUTES = [
  {
    route: "OpenRouter",
    provider: OPENROUTER,
    model: "moonshotai/kimi-k3",
    list: (url: URL): unknown =>
      url.pathname.endsWith("/endpoints")
        ? { data: { id: KIMI_ON_OPENROUTER.id, endpoints: [] } }
        : { data: url.searchParams.has("output_modalities") ? [] : [KIMI_ON_OPENROUTER] },
    thinks: { reasoning: THOUGHT, ["reasoning_details"]: [{ type: "reasoning.text", text: THOUGHT, format: "unknown", index: 0 }] },
    carried: "reasoning",
  },
  {
    route: "NanoGPT",
    provider: providerIdSchema.parse(NANOGPT_PROVIDER_ID),
    model: "moonshotai/kimi-k3",
    list: (url: URL): unknown => ({ object: "list", data: url.pathname.endsWith("/models") ? [KIMI_ON_NANOGPT] : [] }),
    thinks: { ["reasoning_content"]: THOUGHT },
    carried: "reasoning_content",
  },
  {
    route: "LiteRouter",
    provider: providerIdSchema.parse(LITEROUTER_PROVIDER_ID),
    model: "kimi-k3:full-context",
    list: (url: URL): unknown => ({ object: "list", data: url.pathname.endsWith("/models") ? [KIMI_ON_LITEROUTER] : [] }),
    thinks: { ["reasoning_content"]: THOUGHT },
    carried: undefined,
  },
] as const satisfies readonly {
  route: string;
  provider: ProviderId;
  model: string;
  list: (url: URL) => unknown;
  thinks: object;
  carried: string | undefined;
}[];

const wireRow = z.looseObject({ role: z.string() });
const chatBody = z.looseObject({ messages: z.array(wireRow) });

test.for(ROUTES)(
  "Kimi K3 on $route carries step one's thinking into step two as $carried",
  { tags: ["slow"] },
  async ({ provider, model, list, thinks, carried }) => {
    const bodies: z.infer<typeof chatBody>[] = [];
    await using h = await createChatRoot({
      promptConfig: makePromptConfig({ params: { effort: "high", carryReasoning: "tool-chain" } }),
      memoryEnabled: false,
      server: { secretBoxKey: SECRET_BOX_TEST_KEY, pluginSpawn: spawn, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        if (request.method === "GET") {
          return Response.json(list(url));
        }
        if (!url.pathname.endsWith("/chat/completions")) {
          throw new Error(`unscripted router request: ${request.method} ${request.url}`);
        }
        bodies.push(chatBody.parse(await request.json()));
        return bodies.length === 1 ? stepOne(thinks) : sse([{ role: "assistant", content: ANSWER }], "stop");
      },
    });
    const credential = await h.root.services.credentials.add({ principal: h.owner, provider, key: "controlled-router-key" });
    const connection = await h.root.services.connection.create({ principal: h.owner, providerId: provider, credentialId: credential.id, baseUrl: null, model });
    await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
    const manifest = pluginManifestSchema.parse({
      id: PLUGIN,
      name: "Ledger lookup",
      description: "Look up the ledger.",
      version: "1.0.0",
      hostVersion: PLUGIN_HOST_VERSIONS[0],
      entry: PLUGIN_MAIN_ENTRY,
      capabilities: ["tools.register"],
    });
    const source =
      'orb.host(1).tools.register({name:"lookup",description:"Look up the ledger.",parameters:{type:"object",properties:{},additionalProperties:false},handler:()=>"kept"});';
    const installed = await seedInstalledPlugin(h.root, { caller: h.owner, bundle: makePluginBundle(manifest, source, h.root.clock.now()), grant: [] });
    const enabled = await seedPluginGrant(h.root, {
      caller: h.owner,
      pluginId: installed.outcome.id,
      grant: manifest.capabilities,
      acknowledgedNetHosts: [],
      enable: true,
    });
    expect(enabled.outcome.status).toBe("enabled");

    expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Is the ledger kept?" })).aborted).toBe(false);

    const [, second] = bodies;
    if (second === undefined || bodies.length !== 2) {
      throw new Error(`expected two chat requests, got ${String(bodies.length)}`);
    }
    const call = second.messages.find((row) => row.role === "assistant" && "tool_calls" in row);
    if (call === undefined) {
      throw new Error("step two sent no assistant tool-call row");
    }
    const carriedAs = Object.entries(call).flatMap(([key, value]) => (value === THOUGHT ? [key] : []));
    expect(carriedAs).toEqual(carried === undefined ? [] : [carried]);
  },
);
