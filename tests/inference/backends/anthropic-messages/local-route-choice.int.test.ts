// A Messages turn on a user's own server carries only the tool choice and the thinking fields that server reads. Each
// server converts the request to its own chat body, and each drops something the vendor's API reads (the sources cited
// on each row in `packages/contracts/src/inference/builtin-providers.ts`): a form it drops reaches the model as `auto`, so
// the turn sends `auto` and says so; a `none` it drops would leave every tool callable, so the tools stay home; an off it
// cannot carry clamps up, loudly; a budget it cannot carry is dropped, loudly; and a server that reads no thinking field
// is never asked to think.
// @subject packages/inference/src/capability/floor.ts

import type { Capability } from "@orb/contracts/inference";
import { providerIdSchema, VLLM_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatHistoryMessage, ChatRequest, ChatTool, Resolved } from "@orb/inference";
import { toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { anthropicSse, anthropicTextReply, recordRequest, transcriptConnection, warningCodes } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const LOCAL_ORIGIN = "http://127.0.0.1:8703";
const MODEL = "qwen3.8-27b";
const ASK: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "What is the weather in Paris?" }] };
const WEATHER: ChatTool = {
  type: "function",
  name: "get_weather",
  description: "Weather for a city.",
  inputSchema: present(toolInputOf({ type: "object", properties: { city: { type: "string" } } })),
};
const LLAMA_CPP = providerIdSchema.parse("llama-cpp");
const OLLAMA = providerIdSchema.parse("ollama");
const KOBOLDCPP = providerIdSchema.parse("koboldcpp");
const LM_STUDIO = providerIdSchema.parse("lm-studio");
/** A thinking model with a budget dial, so a route that drops the budget or the off has something to drop. */
const THINKER: Capability = generationCapability({
  reasoning: { mode: "budget", enabled: true, budgetRange: { min: 1024, max: 16_000 }, effortLevels: ["low", "medium", "high"] },
});

type ToolChoice = NonNullable<Extract<ChatRequest, { readonly history: unknown }>["toolChoice"]>;

interface Turn {
  readonly sent: RecordedRequest;
  readonly warnings: readonly string[];
  readonly connection: Resolved<"chat">;
}

/** One Messages turn on a local row pinned to the Messages api, and the one request it sent. */
async function turnOn(providerId: string, options: { readonly toolChoice?: ToolChoice; readonly params?: UserIntent }): Promise<Turn> {
  const recorded: RecordedRequest[] = [];
  const providerFetch: typeof fetch = async (input, init) => {
    recorded.push(await recordRequest(input, init));
    return anthropicSse(anthropicTextReply(MODEL));
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId,
    model: MODEL,
    api: "anthropic-messages",
    baseUrl: LOCAL_ORIGIN,
    capability: THINKER,
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: options.params ?? {},
    systemPrompt: { static: "You are terse.", dynamic: "" },
    history: [ASK],
    ...(options.toolChoice === undefined ? {} : { tools: [WEATHER], toolChoice: options.toolChoice }),
  });
  const [sent, ...more] = recorded;
  expect(more).toEqual([]);
  if (sent === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  return { sent, warnings: warningCodes(turn.events), connection };
}

const NAMED: ToolChoice = { type: "tool", toolName: WEATHER.name };

// The servers' own handling of a named choice: vLLM maps it to a named function, llama.cpp runs it as `required`,
// Ollama never reads `tool_choice`, KoboldCpp forces it only without `--jinja`, and LM Studio's page names only `any`.
test.for([
  { providerId: VLLM_PROVIDER_ID, carried: true },
  { providerId: LLAMA_CPP, carried: false },
  { providerId: OLLAMA, carried: false },
  { providerId: KOBOLDCPP, carried: false },
  { providerId: LM_STUDIO, carried: false },
])("a named tool choice on the $providerId Messages route is carried: $carried, and otherwise goes out as auto, said", async ({ providerId, carried }) => {
  const { sent, warnings } = await turnOn(providerId, { toolChoice: NAMED });
  expect(sent.body["tool_choice"]).toMatchObject({ type: carried ? "tool" : "auto" });
  expect(warnings.includes(WARNING_CODE.toolChoiceDowngraded)).toBe(!carried);
});

test("a none choice rides where the Messages route carries it, and where it drops none the tools stay home", async () => {
  // llama.cpp's converter maps no `none`, so a tool would stay callable: the tools are withheld.
  const dropped = await turnOn(LLAMA_CPP, { toolChoice: { type: "none" } });
  expect(dropped.sent.body["tools"]).toBeUndefined();
  // KoboldCpp's chat path empties the tool list for `none` on every launch, and vLLM maps it as itself.
  for (const providerId of [KOBOLDCPP, VLLM_PROVIDER_ID]) {
    const carried = await turnOn(providerId, { toolChoice: { type: "none" } });
    expect(carried.sent.body["tool_choice"], providerId).toMatchObject({ type: "none" });
    expect(carried.sent.body["tools"], providerId).toHaveLength(1);
  }
});

test("thinking off rides where the Messages route reads a disabled block, and clamps up, said, where it does not", async () => {
  const off: UserIntent = { effort: "none" };
  const vllm = await turnOn(VLLM_PROVIDER_ID, { params: off });
  expect(vllm.sent.body["thinking"]).toEqual({ type: "disabled" });
  expect(vllm.warnings).not.toContain(WARNING_CODE.reasoningMandatoryClamp);
  // llama.cpp's converter reads only an enabled block, so the off cannot reach the model.
  const llama = await turnOn(LLAMA_CPP, { params: off });
  expect(llama.warnings).toContain(WARNING_CODE.reasoningMandatoryClamp);
  expect(llama.sent.body["thinking"]).toMatchObject({ type: "enabled" });
});

test("a thinking budget rides where the Messages route reads one, and is dropped, said, where the server reads only on and off", async () => {
  const budget: UserIntent = { thinkingBudgetTokens: 2048 };
  const llama = await turnOn(LLAMA_CPP, { params: budget });
  expect(llama.sent.body["thinking"]).toEqual({ type: "enabled", ["budget_tokens"]: 2048 });
  // Ollama turns `think` on from an enabled block and never reads its budget; it reads the effort instead.
  const ollama = await turnOn(OLLAMA, { params: budget });
  expect(JSON.stringify(ollama.sent.body["thinking"] ?? null)).not.toContain("budget_tokens");
  expect(ollama.warnings).toContain(WARNING_CODE.samplingKnobDropped);
});

test("a Messages route that reads no thinking field states the model's thinking as not steerable, so no turn asks for it", async () => {
  for (const providerId of [KOBOLDCPP, LM_STUDIO]) {
    const { connection, sent } = await turnOn(providerId, { params: { effort: "high" } });
    const capability = connection.capability;
    expect(capability.kind === "generation" && capability.generation.reasoning.enabled, providerId).toBe(false);
    expect(sent.body["output_config"], providerId).toBeUndefined();
  }
  // The control: a route that reads the fields keeps the model's thinking steerable and sends the effort.
  const { connection, sent } = await turnOn(LLAMA_CPP, { params: { effort: "high" } });
  expect(connection.capability.kind === "generation" && connection.capability.generation.reasoning.enabled).toBe(true);
  expect(sent.body["thinking"]).toMatchObject({ type: "enabled" });
});
