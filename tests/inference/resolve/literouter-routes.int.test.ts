// LiteRouter answers every model on every route, but serves a model natively only where its list marks the route
// `supported`; elsewhere it translates. Messages, Responses and Gemini are list-gated: a model the list does not mark
// never takes one, and with the list unread none is offered. Auto sends a turn every offered route carries on the
// model's native api, so a Claude id the list serves on Messages goes out there, a GPT id it serves on Responses goes
// out there, and an id served natively on no other route stays on chat completions.
// @subject packages/contracts/src/inference/builtin-providers.ts
// @subject packages/inference/src/resolve/resolve-task.ts
// @subject packages/inference/src/catalog/endpoint.ts
// Model ids: the ids and route statuses are LiteRouter's recorded list (docs/law/literouter-api-surface.md, Probe log), so the earlier Haiku, GPT-4o mini and Gemini 3.1 ids stay as the list names them.
import type { ChatApi, ProviderId, RequirementClause } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, catalogWire, LITEROUTER_PROVIDER_ID, providerIdSchema, providerWire } from "@orb/contracts/inference";
import { makePromptConfig, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createChatRoot, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";
import { anthropicSse, anthropicTextReply, openAiResponsesServer } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const LITEROUTER: ProviderId = providerIdSchema.parse(LITEROUTER_PROVIDER_ID);

const CLAUDE = "claude-haiku-4.5:payg";
const CLAUDE_CONVERTED = "claude-haiku-5.5:payg";
const GPT = "gpt-4o-mini:payg";
const GEMINI = "gemini-3.1-flash-lite:payg";

// The route statuses the live list states: the vendor's spelling, so a scripted answer never reads it from the reader under test.
const STATUSES = ["supported", "converted", "unknown"] as const;
type Status = (typeof STATUSES)[number];

/** A LiteRouter list row in the live shape, trimmed: its `endpoints` block states each route's status. */
function liteRow(id: string, endpoints: Readonly<Record<string, Status>>): Readonly<Record<string, unknown>> {
  return {
    id,
    object: "model",
    type: "chat",
    variant: "payg",
    ["context_window"]: 200_000,
    ["max_output_tokens"]: 64_000,
    capabilities: { tools: true, reasoning: false, ["structured_output"]: true },
    endpoints: Object.fromEntries(Object.entries(endpoints).map(([key, status]) => [key, { status }])),
  };
}

// The statuses the live list gave these ids (`docs/law/literouter-api-surface.md`, Probe log).
const LIST = {
  object: "list",
  data: [
    liteRow(CLAUDE, { ["chat_completions"]: "supported", messages: "supported", responses: "converted" }),
    liteRow(CLAUDE_CONVERTED, { ["chat_completions"]: "supported", messages: "converted" }),
    liteRow(GPT, { ["chat_completions"]: "supported", responses: "supported" }),
    liteRow(GEMINI, { ["chat_completions"]: "supported", ["generate_content"]: "supported" }),
  ],
};

/** The list read: the live list, or a server that does not answer it. */
type ListRead = "listed" | "unread";

function listFetch(read: ListRead): typeof fetch {
  return (input, init) => {
    const { pathname } = new URL(new Request(input, init).url);
    if (read === "unread" || !pathname.endsWith("/models")) {
      return Promise.resolve(Response.json({ error: "unavailable" }, { status: 503 }));
    }
    return Promise.resolve(Response.json(LIST));
  };
}

interface Routing {
  readonly api: ChatApi | null;
  readonly offered: readonly (ChatApi | null)[];
  readonly unmet: readonly RequirementClause[];
}

/** A LiteRouter connection to `model` resolved for chat through the production resolver: the api it is addressed by,
 *  every api it offers, and the clauses a refused route names. */
async function routingOf(model: string, read: ListRead, api: ChatApi | "auto" = "auto"): Promise<Routing> {
  await using root = await createRuntimeRoot({ providerFetch: listFetch(read) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: LITEROUTER, key: RUNTIME_KEY });
  const row = await root.services.connection.create({ principal, providerId: LITEROUTER, credentialId: credential.id, baseUrl: null, model, api });
  const { resolved } = await root.services.connection.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: row.id,
  });
  return {
    api: resolved.api,
    offered: (resolved.routes ?? [resolved]).map((route) => route.api),
    unmet: resolved.requirement.ok ? [] : resolved.requirement.missing,
  };
}

const AUTO = [
  { model: CLAUDE, read: "listed", api: "anthropic-messages", offered: ["anthropic-messages", "chat-completions"] },
  { model: CLAUDE_CONVERTED, read: "listed", api: "chat-completions", offered: ["chat-completions"] },
  { model: GPT, read: "listed", api: "chat-completions", offered: ["chat-completions", "responses"] },
  { model: GEMINI, read: "listed", api: "chat-completions", offered: ["chat-completions", "google-generative-ai"] },
  { model: CLAUDE, read: "unread", api: "chat-completions", offered: ["chat-completions"] },
  { model: GPT, read: "unread", api: "chat-completions", offered: ["chat-completions"] },
] as const;

test.for(AUTO)("$model with the list $read resolves to $api, offering $offered", async ({ model, read, api, offered }) => {
  const routing = await routingOf(model, read);
  expect(routing.api).toBe(api);
  expect(routing.offered).toEqual(offered);
});

/** A pin on a route the list does not serve the model on is refused by name, never sent; the served pin is the control. */
const PINNED = [
  { model: GPT, pin: "anthropic-messages", unmet: ["features.listGated"] },
  { model: CLAUDE_CONVERTED, pin: "anthropic-messages", unmet: ["features.listGated"] },
  { model: GEMINI, pin: "google-generative-ai", unmet: [] },
  { model: GPT, pin: "responses", unmet: [] },
] as const;

test.for(PINNED)("$model pinned to $pin names $unmet", async ({ model, pin, unmet }) => {
  const routing = await routingOf(model, "listed", pin);
  expect(routing.api).toBe(pin);
  expect(routing.unmet).toEqual(unmet);
});

/** The tasks a connection lists match what a resolve would send: auto looks past the Messages route it leads with, and
 *  a pin never does, so a pin on a route the list does not serve the model on lists no chat task at all. */
const TASKS = [
  { model: GPT, api: "auto", lists: true },
  { model: GPT, api: "anthropic-messages", lists: false },
  { model: CLAUDE, api: "anthropic-messages", lists: true },
  { model: GPT, api: "responses", lists: true },
] as const satisfies readonly { model: string; api: ChatApi | "auto"; lists: boolean }[];

test.for(TASKS)("a LiteRouter connection on $model pinned to $api lists its chat tasks: $lists", async ({ model, api, lists }) => {
  await using root = await createRuntimeRoot({ providerFetch: listFetch("listed") });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: LITEROUTER, key: RUNTIME_KEY });
  const row = await root.services.connection.create({ principal, providerId: LITEROUTER, credentialId: credential.id, baseUrl: null, model, api });
  const chatTasks = ["chat", "summarize", "structured"] as const;
  expect(chatTasks.filter((task) => row.tasks.includes(task))).toEqual(lists ? chatTasks : []);
});

test("every shipped row but LiteRouter reads its list over its leading wire, so the list reader is unchanged for them", () => {
  const moved = BUILTIN_PROVIDERS.filter((row) => catalogWire(row) !== providerWire(row)).map((row) => row.id);
  expect(moved).toEqual([LITEROUTER]);
  const literouter = BUILTIN_PROVIDERS.find((row) => row.id === LITEROUTER);
  expect(literouter === undefined ? undefined : [providerWire(literouter), catalogWire(literouter)]).toEqual(["anthropic-messages", "openai-compat"]);
});

/** A chat turn sent through the real chat engine: the path it went out on. */
async function sentPath(model: string): Promise<string> {
  const posted: string[] = [];
  using responses = openAiResponsesServer([], () => ({ kind: "text", text: "Kept." }));
  await using h = await createChatRoot({
    promptConfig: makePromptConfig(),
    memoryEnabled: false,
    server: { secretBoxKey: SECRET_BOX_TEST_KEY, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
    providerFetch: (input, init) => {
      const request = new Request(input, init);
      const { pathname } = new URL(request.url);
      if (request.method === "GET") {
        return listFetch("listed")(request);
      }
      posted.push(pathname);
      if (pathname.endsWith("/messages")) {
        return Promise.resolve(anthropicSse(anthropicTextReply(model, "Kept.")));
      }
      if (pathname.endsWith("/responses")) {
        return responses.execute(request);
      }
      const frame = `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model, choices: [{ index: 0, delta: { role: "assistant", content: "Kept." }, ["finish_reason"]: "stop" }] })}\n\n`;
      return Promise.resolve(new Response(`${frame}data: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } }));
    },
  });
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: LITEROUTER, key: "controlled-router-key" });
  const connection = await h.root.services.connection.create({ principal: h.owner, providerId: LITEROUTER, credentialId: credential.id, baseUrl: null, model });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Is the ledger kept?" })).aborted).toBe(false);
  return posted.join(" ");
}

const SENT = [
  { model: CLAUDE, path: "/v1/messages" },
  { model: GPT, path: "/v1/responses" },
  { model: CLAUDE_CONVERTED, path: "/v1/chat/completions" },
] as const;

test.for(SENT)("a chat turn on $model goes out on $path", { tags: ["slow"] }, async ({ model, path }) => {
  expect(await sentPath(model)).toBe(path);
});
