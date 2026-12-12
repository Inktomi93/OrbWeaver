// A router's model list that carries a model but leaves tools out states that the model takes none on that route, so a
// curated family row cannot put tools on a request the router will not route (OpenRouter answers it 404). A list
// that carries no capabilities block, or a malformed flag, states nothing, and the family row stands. A per-model rule
// that a forced tool choice needs reasoning off holds the forced choice on a turn that does not think.
// @subject packages/inference/src/capability/sources/advertised/openrouter.ts
// @subject packages/inference/src/catalog/endpoint.ts
// @subject packages/inference/src/plan/compose.ts
// Model ids: the Llama 3.1 and Kimi K2 ids are the rows whose tool behaviour the router's list states per model, so they stay beside Llama 3.3 and Kimi K3.

import type { GenerationCapability, ProviderId } from "@orb/contracts/inference";
import { LITEROUTER_PROVIDER_ID, NANOGPT_PROVIDER_ID, OPENROUTER_PROVIDER_ID, providerIdSchema, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatHistoryMessage, ChatRequest, ChatResult, ChatTool } from "@orb/inference";
import { toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { capabilityReadOf, openAiServer, resolvedFor, transcriptConnection } from "@orb/testkit/node/helpers";
import type { RecordedModel } from "../catalog/openrouter-upstreams.fixtures.ts";
import { routerHost } from "../catalog/openrouter-upstreams.fixtures.ts";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

type ToolChoice = NonNullable<Extract<ChatRequest, { readonly history: unknown }>["toolChoice"]>;

const NANOGPT: ProviderId = providerIdSchema.parse(NANOGPT_PROVIDER_ID);
const LITEROUTER: ProviderId = providerIdSchema.parse(LITEROUTER_PROVIDER_ID);

const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Look it up." }] };
const LOOKUP: ChatTool = {
  type: "function",
  name: "lookup",
  description: "Look up a fact",
  inputSchema: present(toolInputOf({ type: "object", properties: {}, additionalProperties: false })),
};
const MODEL_DECIDES: ToolChoice = { type: "auto" };
const NAMED: ToolChoice = { type: "tool", toolName: LOOKUP.name };
const THINKING_OFF = { effort: "none" } satisfies UserIntent;
const THINKING_ON = { effort: "high" } satisfies UserIntent;

/** An OpenRouter catalog row in the live shape, trimmed, with one upstream that takes the same parameters. */
function routerModel(id: string, parameters: readonly string[], reasoning?: Readonly<Record<string, unknown>>): RecordedModel {
  return {
    row: {
      id,
      name: id,
      ["context_length"]: 131_072,
      architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] },
      ["supported_parameters"]: parameters,
      ["top_provider"]: { ["context_length"]: 131_072, ["max_completion_tokens"]: 16_384, ["is_moderated"]: false },
      ...(reasoning === undefined ? {} : { reasoning }),
    },
    endpoints: [
      {
        ["provider_name"]: "Upstream",
        tag: "upstream",
        status: 0,
        ["context_length"]: 131_072,
        ["supported_parameters"]: parameters,
        ...(parameters.includes("tool_choice") ? { ["supports_tool_choice"]: { none: true, auto: true, required: true, function: true } } : {}),
      },
    ],
  };
}

const SAMPLERS = ["max_tokens", "temperature", "top_p", "stop"];
const TOOL_PARAMETERS = [...SAMPLERS, "tools", "tool_choice"];
/** A Llama 3.1 id the curated Meta row gives tools, served where the router lists no tools for it. */
const LLAMA_WITHOUT_TOOLS = routerModel("meta-llama/llama-3.1-70b-instruct", SAMPLERS);
/** A cold row: the list carries the model but no parameters at all, which says nothing about tools. */
const LLAMA_COLD = routerModel("meta-llama/llama-3.1-8b-instruct", []);
const LLAMA_WITH_TOOLS = routerModel("meta-llama/llama-3.3-70b-instruct", TOOL_PARAMETERS);
/** Kimi K2.6 as the router lists it: tools and choice forms, and thinking that a turn can switch off. */
const KIMI_K2_6 = routerModel("moonshotai/kimi-k2.6", [...TOOL_PARAMETERS, "reasoning", "include_reasoning"], {
  mandatory: false,
  ["supported_efforts"]: ["high"],
  ["default_effort"]: "high",
});

interface Turn {
  readonly body: RecordedRequest["body"];
  readonly turn: ChatResult;
  readonly tools: GenerationCapability["tools"];
}

/** One tool turn on an OpenRouter connection to `model`, through the real resolver and executor. */
async function routerTurn(model: RecordedModel, toolChoice: ToolChoice = MODEL_DECIDES, params: UserIntent = {}): Promise<Turn> {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({ content: "Found it." }));
  const lists = routerHost([LLAMA_WITHOUT_TOOLS, LLAMA_COLD, LLAMA_WITH_TOOLS, KIMI_K2_6]);
  await using root = await createRuntimeRoot({
    providerFetch: (input, init) => {
      const request = new Request(input, init);
      return new URL(request.url).pathname.endsWith("/chat/completions") ? server.execute(request) : lists.fetch(request);
    },
  });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: RUNTIME_KEY });
  const row = await root.services.connection.create({
    principal,
    providerId: OPENROUTER_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: model.row.id,
  });
  const { resolved } = await root.services.connection.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: row.id,
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(resolvedFor(resolved, "chat")),
    signal: new AbortController().signal,
    params,
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
    tools: [LOOKUP],
    toolChoice,
  });
  const [sent] = recorded;
  if (sent === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  const capability = resolved.capability;
  return { body: sent.body, turn, tools: capability.kind === "generation" ? capability.generation.tools : undefined };
}

function warningCount(turn: ChatResult, code: string): number {
  return turn.events.filter((event) => event.kind === "warning" && event.code === code).length;
}

test("an OpenRouter row that lists no tools drops a family's tools with the warning, and one that lists them sends them", async () => {
  const unlisted = await routerTurn(LLAMA_WITHOUT_TOOLS);
  expect(unlisted.tools).toBeUndefined();
  expect(unlisted.body["tools"]).toBeUndefined();
  expect(warningCount(unlisted.turn, WARNING_CODE.sdkUnsupportedTool)).toBe(1);

  const listed = await routerTurn(LLAMA_WITH_TOOLS);
  expect(listed.body["tools"]).toEqual([expect.objectContaining({ type: "function" })]);
  expect(warningCount(listed.turn, WARNING_CODE.sdkUnsupportedTool)).toBe(0);
});

test("a cold OpenRouter row that lists no parameters states nothing, so the family's tools still ride", async () => {
  const cold = await routerTurn(LLAMA_COLD);
  expect(cold.tools).toMatchObject({ parallel: false });
  expect(cold.body["tools"]).toEqual([expect.objectContaining({ type: "function" })]);
  expect(warningCount(cold.turn, WARNING_CODE.sdkUnsupportedTool)).toBe(0);
});

test("Kimi K2.6 sends a named choice on a turn with thinking off, and gives it up as auto with the warning while it thinks", async () => {
  const off = await routerTurn(KIMI_K2_6, NAMED, THINKING_OFF);
  expect(off.body["tool_choice"]).toEqual({ type: "function", function: { name: LOOKUP.name } });
  // The off the named choice relies on is on the wire.
  expect(off.body["reasoning"]).toEqual({ effort: "none" });
  expect(warningCount(off.turn, WARNING_CODE.toolChoiceDowngraded)).toBe(0);

  const on = await routerTurn(KIMI_K2_6, NAMED, THINKING_ON);
  expect(on.body["tool_choice"]).toBe("auto");
  expect(on.body["tools"]).toEqual([expect.objectContaining({ type: "function" })]);
  expect(warningCount(on.turn, WARNING_CODE.toolChoiceDowngraded)).toBe(1);
});

/** A hosted list's rows for one curated Llama 3.1 id each: a block that leaves the tool flag out, a block whose flag is
 *  malformed, and no block at all. Only the first states that the model takes no tools. */
const LISTED_IDS = {
  omitted: "meta-llama/llama-3.1-8b-instruct",
  malformed: "meta-llama/llama-3.1-70b-instruct",
  noBlock: "meta-llama/llama-3.1-405b-instruct",
} as const;

const HOSTED = [
  {
    provider: NANOGPT,
    list: {
      object: "list",
      data: [
        { id: LISTED_IDS.omitted, object: "model", ["context_length"]: 131_072, capabilities: { vision: false } },
        { id: LISTED_IDS.malformed, object: "model", ["context_length"]: 131_072, capabilities: { vision: false, ["tool_calling"]: "yes" } },
        { id: LISTED_IDS.noBlock, object: "model", ["context_length"]: 131_072 },
      ],
    },
  },
  {
    provider: LITEROUTER,
    list: {
      object: "list",
      data: [
        { id: LISTED_IDS.omitted, object: "model", type: "chat", variant: "base", capabilities: { vision: false } },
        { id: LISTED_IDS.malformed, object: "model", type: "chat", variant: "base", capabilities: { vision: false, tools: "yes" } },
        { id: LISTED_IDS.noBlock, object: "model", type: "chat", variant: "base" },
      ],
    },
  },
] as const;

test.for(HOSTED)("$provider states no tools only for a row whose capabilities block leaves the flag out", async ({ provider, list }) => {
  await using root = await createRuntimeRoot({
    providerFetch: (input, init) => {
      const { pathname } = new URL(new Request(input, init).url);
      return Promise.resolve(Response.json(pathname.endsWith("/models") ? list : { object: "list", data: [] }));
    },
  });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider, key: RUNTIME_KEY });
  const toolsOf = async (model: string): Promise<GenerationCapability["tools"]> => {
    const row = await root.services.connection.create({ principal, providerId: provider, credentialId: credential.id, baseUrl: null, model });
    const { capability } = capabilityReadOf(
      await root.services.connection.capabilities({
        reach: "full",
        principal,
        connectionId: row.id,
        signal: new AbortController().signal,
      }),
    );
    return capability.kind === "generation" ? capability.generation.tools : undefined;
  };
  expect(await toolsOf(LISTED_IDS.omitted)).toBeUndefined();
  // The curated Meta row stands where the list states nothing.
  expect(await toolsOf(LISTED_IDS.malformed)).toMatchObject({ parallel: false });
  expect(await toolsOf(LISTED_IDS.noBlock)).toMatchObject({ parallel: false });
});
