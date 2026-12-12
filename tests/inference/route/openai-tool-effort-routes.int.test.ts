// @subject packages/inference/src/capability/sources/curated/openai.ts
// @subject packages/contracts/src/inference/builtin-providers.ts
// The OpenAI row's route facts from the model matrix (`docs/law/model-matrix-openai.md`), each driven through the real
// resolver and executor on an `auto` connection: which endpoint a turn reaches and what its body carries. The other
// endpoint is unscripted, so a turn sent there fails the case.
// Model ids: the GPT-5 roster is the set the matrix lists as taking tools only at effort none on Chat; GPT-6.2 astra is the current id that takes none on Chat.

import type { ChatApi, ProviderId } from "@orb/contracts/inference";
import { OPENAI_PROVIDER_ID, providerIdSchema, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatHistoryMessage, ChatResult, ChatTool } from "@orb/inference";
import { toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiResponsesServer, openAiServer, transcriptConnection } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";

const OPENAI: ProviderId = providerIdSchema.parse(OPENAI_PROVIDER_ID);
type OfferedApi = Extract<ChatApi, "chat-completions" | "responses">;
const ENDPOINT_PATH: { readonly [A in OfferedApi]: string } = { "chat-completions": "/chat/completions", responses: "/responses" };

const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Look it up." }] };
const LOOKUP: ChatTool = {
  type: "function",
  name: "lookup",
  description: "Look up a fact",
  inputSchema: present(toolInputOf({ type: "object", properties: {}, additionalProperties: false })),
};

interface Turn {
  readonly model: string;
  readonly params?: UserIntent;
  readonly tools?: boolean;
  readonly api?: OfferedApi | "auto";
}

/** The body of the one request a turn sent, which must reach `expected`, and what the turn streamed back. */
async function sentWith(expected: OfferedApi, turn: Turn): Promise<{ readonly body: RecordedRequest["body"]; readonly result: ChatResult }> {
  const recorded: RecordedRequest[] = [];
  let result: ChatResult;
  if (expected === "responses") {
    using server = openAiResponsesServer(recorded, (body) => ({
      kind: "text",
      text: "Found it.",
      // The vendor returns a reasoning summary only to a request that asked for one.
      ...(summaryAsked(body) ? { reasoning: SUMMARY } : {}),
    }));
    result = await run(server.execute, expected, turn);
  } else {
    using server = openAiServer(recorded, () => ({ content: "Found it." }));
    result = await run(server.execute, expected, turn);
  }
  const [first] = recorded;
  if (first === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  return { body: first.body, result };
}

async function sentTo(expected: OfferedApi, turn: Turn): Promise<RecordedRequest["body"]> {
  return (await sentWith(expected, turn)).body;
}

const SUMMARY = "Weighing the lookup.";

function summaryAsked(body: RecordedRequest["body"]): boolean {
  const reasoning = z.object({ summary: z.string() }).safeParse(body["reasoning"]);
  return reasoning.success;
}

async function run(execute: typeof fetch, expected: OfferedApi, turn: Turn): Promise<ChatResult> {
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (!new URL(request.url).pathname.endsWith(ENDPOINT_PATH[expected])) {
      throw new Error(`the turn reached ${request.url}, where the case expected ${ENDPOINT_PATH[expected]}`);
    }
    return await execute(request);
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, { task: "chat", providerId: OPENAI, model: turn.model, api: turn.api ?? "auto" });
  // The api the chat engine passes: the one the connection resolved to, never a coercion of it.
  const { api } = connection;
  if (api !== "responses" && api !== "chat-completions") {
    throw new Error(`the OpenAI row resolved to ${api}, which is no endpoint this suite scripts`);
  }
  return await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(connection),
    signal: new AbortController().signal,
    params: turn.params ?? {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
    ...(turn.tools === true ? { tools: [LOOKUP], toolChoice: { type: "auto" as const } } : {}),
  });
}

const toolsSchema = z.array(z.union([z.object({ name: z.string() }), z.object({ function: z.object({ name: z.string() }) })])).optional();

/** The tool names a body carries: Responses spells `{ name }`, Chat `{ function: { name } }`. */
function toolNames(body: RecordedRequest["body"]): readonly string[] {
  return (toolsSchema.parse(body["tools"]) ?? []).map((tool) => ("name" in tool ? tool.name : tool.function.name));
}

const reasoningSchema = z.object({ effort: z.string() }).optional();

/** The effort a Responses body carries in its `reasoning` block. */
function responsesEffort(body: RecordedRequest["body"]): string | undefined {
  return reasoningSchema.parse(body["reasoning"])?.effort;
}

const REASONING_OFF_ON_CHAT = ["gpt-5.5", "gpt-5.4", "gpt-5.4-mini", "gpt-5.4-nano", "gpt-5.6-luna"] as const;

test.for(REASONING_OFF_ON_CHAT)("a tool turn at effort medium on %s goes to Responses with the effort kept", async (model) => {
  const body = await sentTo("responses", { model, params: { effort: "medium" }, tools: true });
  expect({ effort: responsesEffort(body), tools: toolNames(body) }).toEqual({ effort: "medium", tools: [LOOKUP.name] });
});

test("the control: the same tool turn at effort none, pinned to Chat, carries its tools there", async () => {
  const body = await sentTo("chat-completions", { model: "gpt-5.5", params: { effort: "none" }, tools: true, api: "chat-completions" });
  expect({ effort: body["reasoning_effort"], tools: toolNames(body) }).toEqual({ effort: "none", tools: [LOOKUP.name] });
});

test("gpt-6.2-astra carries a tool turn on Responses, because its Chat route offers no tools", async () => {
  const body = await sentTo("responses", { model: "gpt-6.2-astra", tools: true });
  expect(toolNames(body)).toEqual([LOOKUP.name]);
});

test("gpt-6.2-astra pinned to Chat sends the turn without its tools", async () => {
  const body = await sentTo("chat-completions", { model: "gpt-6.2-astra", tools: true, api: "chat-completions" });
  expect(toolNames(body)).toEqual([]);
});

test("chat-latest sends its tools on Chat", async () => {
  const body = await sentTo("chat-completions", { model: "chat-latest", tools: true });
  expect(toolNames(body)).toEqual([LOOKUP.name]);
});

test("effort max reaches Responses as max, and Chat as its top level xhigh", async () => {
  const responses = await sentTo("responses", { model: "gpt-6-luna", params: { effort: "max" }, api: "responses" });
  const chat = await sentTo("chat-completions", { model: "gpt-6-luna", params: { effort: "max" }, api: "chat-completions" });
  expect({ responses: responsesEffort(responses), chat: chat["reasoning_effort"] }).toEqual({ responses: "max", chat: "xhigh" });
});

test.for(["gpt-5.3-codex", "gpt-6.2-sol-healthcare", "gpt-5.4-pro"])("%s, which Chat answers 404, goes to Responses", async (model) => {
  const body = await sentTo("responses", { model });
  expect(body["model"]).toBe(model);
});

const summarySchema = z.object({ effort: z.string(), summary: z.string() }).optional();

test.for(["gpt-5.5", "gpt-6-luna", "gpt-5"] as const)(
  "a turn with no preset effort on %s asks Responses for the vendor's medium and a reasoning summary",
  async (model) => {
    const body = await sentTo("responses", { model, api: "responses" });
    expect(summarySchema.parse(body["reasoning"])).toMatchObject({ effort: "medium", summary: expect.any(String) });
  },
);

test("the control: gpt-5.4, whose vendor default is none, sends no reasoning on a turn with no preset effort", async () => {
  const body = await sentTo("responses", { model: "gpt-5.4", api: "responses" });
  expect(body).not.toHaveProperty("reasoning");
});

test.for(["gpt-5.5", "gpt-6-luna"] as const)("a turn with no preset effort on %s streams the reasoning summary the request asked for", async (model) => {
  const { result } = await sentWith("responses", { model, api: "responses" });
  expect(result.reasoning).toBe(SUMMARY);
});

test("the control: gpt-5.4 asks for no summary on a turn with no preset effort, so its stream shows none", async () => {
  const { result } = await sentWith("responses", { model: "gpt-5.4", api: "responses" });
  expect(result.reasoning).toBe("");
});

// The pro and codex ids state the levels their upstream accepts (OpenAI's model pages), so a stated level inside the set
// is sent as asked and one outside it moves to the nearest edge and says so, never a 400.
const CODEX_LEVELS = [
  { model: "gpt-5.1-codex", accepted: ["low", "medium", "high"], clampedFrom: "xhigh", clampedTo: "high" },
  { model: "gpt-5.1-codex-mini", accepted: ["low", "medium", "high"], clampedFrom: "xhigh", clampedTo: "high" },
  { model: "gpt-5.1-codex-max", accepted: ["low", "medium", "high", "xhigh"], clampedFrom: "max", clampedTo: "xhigh" },
  { model: "gpt-5.2-codex", accepted: ["low", "medium", "high", "xhigh"], clampedFrom: "max", clampedTo: "xhigh" },
] as const;

test.for(CODEX_LEVELS)("$model on OpenAI sends each accepted level as asked and clamps $clampedFrom to $clampedTo with a warning", async (row) => {
  for (const effort of row.accepted) {
    const { body, result } = await sentWith("responses", { model: row.model, params: { effort } });
    expect({ sent: responsesEffort(body), warned: effortWarnings(result) }, effort).toEqual({ sent: effort, warned: [] });
  }
  const { body, result } = await sentWith("responses", { model: row.model, params: { effort: row.clampedFrom } });
  expect({ sent: responsesEffort(body), warned: effortWarnings(result) }).toEqual({ sent: row.clampedTo, warned: [row.clampedTo] });
});

function effortWarnings(result: ChatResult): readonly (string | undefined)[] {
  return result.events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.effortClamped ? [event.appliedEffort] : []));
}
