// @subject packages/inference/src/roles/turn-route.ts
// @subject packages/inference/src/route/select.ts
// A turn whose pinned route refuses its tools rides without them, and the withheld notice names the route `auto` would
// carry them on, so the client can offer Auto; the pin still sends. Where no other route carries them either, the notice
// names none. The cases run the mounted `chat.generate` over the composed root, with the provider scripted at its
// transport edge only: the planner, the route selector and the turn door are production.
import { SETTINGS_ADJUSTED_CODE } from "@orb/contracts/chat";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY, CSRF_HEADER } from "@orb/contracts/identity";
import { builtinProvider, CUSTOM_OPENAI_PROVIDER_ID, DIALECT, modelIdSchema, OPENAI_PROVIDER_ID, WARNING_CODE, WIRE } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { coreFrame, coreSse } from "../../domain/chat/engine/core-physical.ts";
import { turnWireBody } from "../../domain/chat/verbs/turn-rpg-physical.ts";

const GENERATE_ROUTE = "/api/trpc/chat.generate";
// OpenAI's `gpt-6-sol` states that tool calls need reasoning off on Chat Completions only; its Responses route carries them
// beside thinking. The react tool is the one tool a plain chat turn offers once the host opts in.
const MODEL = modelIdSchema.parse("gpt-6-sol");
const CARRIED = "Carried on the pinned route.";
const CHAT_COMPLETIONS_PATH = "/chat/completions";

/** One finished reply in OpenAI's own stream shape, whose choices carry their index. */
function openAiProse(text: string): Response {
  return coreSse([
    coreFrame({ choices: [{ index: 0, delta: { content: text } }] }),
    coreFrame({
      choices: [{ index: 0, delta: {}, ["finish_reason"]: "stop" }],
      usage: { ["prompt_tokens"]: 4, ["completion_tokens"]: 2, ["total_tokens"]: 6 },
    }),
  ]);
}

type ChatRoot = Awaited<ReturnType<typeof createChatRoot>>;
type ConnectionInput = Omit<Parameters<ChatRoot["root"]["services"]["connection"]["create"]>[0], "principal">;

// A chat room whose provider serves `model` at `baseUrl`, each chat-completions body it is sent pushed to `sent`.
function chatRootOn(baseUrl: string, model: string, sent: Record<string, unknown>[]): Promise<ChatRoot> {
  const provider = createCorpusProviderExecution({
    baseUrl,
    modelIds: [modelIdSchema.parse(model)],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: CARRIED,
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  return createChatRoot({
    memoryEnabled: false,
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST" && new URL(request.url).pathname.endsWith(CHAT_COMPLETIONS_PATH)) {
        sent.push(await turnWireBody(request));
        return openAiProse(CARRIED);
      }
      return await provider.execute(request);
    },
    server: {
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
      physicalPeer: () => "127.0.0.1",
      env: { [AUTH_MODE_KEY]: "single-user", [AUTH_FALLBACK_KEY]: "owner" },
    },
  });
}

async function bindChat(h: ChatRoot, input: ConnectionInput): Promise<void> {
  const created = await h.root.services.connection.create({ principal: h.owner, ...input });
  await h.caller.connection.setBinding({ task: "chat", connectionId: created.id });
}

async function generate(h: ChatRoot): Promise<Response> {
  return await h.root.http.request(GENERATE_ROUTE, {
    method: "POST",
    headers: { "content-type": "application/json", [CSRF_HEADER]: "1" },
    body: JSON.stringify({ chatId: h.chatId, timeZone: UTC_TIME_ZONE }),
  });
}

// The withheld notices the room heard, each with the route it names.
async function withheld(h: ChatRoot): Promise<readonly { readonly autoApi: string | undefined }[]> {
  const events = await h.root.services.chat.replayChatEvents({ principal: h.owner, chatId: h.chatId });
  return events.flatMap(({ event }) =>
    event.type === "warning" && event.code === SETTINGS_ADJUSTED_CODE && event.adjustment === WARNING_CODE.toolsWithheldByRoute
      ? [{ autoApi: event.autoApi }]
      : [],
  );
}

// A turn with no tool, then a turn that offers the react tool: both ride the pinned route, the second without its tool.
async function reactTurn(h: ChatRoot, sent: readonly Record<string, unknown>[]): Promise<void> {
  // Positive control: with no tool offered, the pinned route carries the turn and nothing is withheld.
  expect((await generate(h)).status).toBe(HTTP_STATUS.ok);
  expect(await withheld(h)).toEqual([]);
  await h.caller.settings.updateUserSettingsSection({ section: "chat", patch: { charactersCanReact: true } });
  expect((await generate(h)).status).toBe(HTTP_STATUS.ok);
  expect(sent.map((body) => body["tools"])).toEqual([undefined, undefined]);
}

test("a pinned route that refuses the turn's tools sends it without them and names the route auto would carry them on", async () => {
  const endpoint = builtinProvider(OPENAI_PROVIDER_ID)?.baseUrl;
  if (endpoint === undefined) {
    throw new Error("OpenAI provider has no endpoint");
  }
  const sent: Record<string, unknown>[] = [];
  await using h = await chatRootOn(endpoint, MODEL, sent);
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: OPENAI_PROVIDER_ID, key: "controlled-corpus-key" });
  await bindChat(h, { providerId: OPENAI_PROVIDER_ID, credentialId: credential.id, baseUrl: null, model: MODEL, api: "chat-completions" });
  await reactTurn(h, sent);
  expect(await withheld(h)).toEqual([{ autoApi: "responses" }]);
});

type Declared = NonNullable<ConnectionInput["declared"]>;

// A declared server pinned to Chat Completions, whose tool calls there need reasoning off, with a Responses route beside it.
function declaredServer(routes: Pick<Declared, "routes">): ConnectionInput {
  return {
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    api: "chat-completions",
    declared: {
      kind: "generation",
      server: { detectServer: false },
      generation: {
        input: ["text"],
        context: { window: 32_000 },
        reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"], defaultEffort: "medium" },
        tools: { parallel: true, requiresReasoningOff: true },
      },
      ownRoutes: [
        { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"] },
        { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["responses"] },
      ],
      ...routes,
    },
  };
}

test("where no other route carries the tools either, the withheld notice names no route", async () => {
  // Both routes refuse tools beside reasoning.
  const sent: Record<string, unknown>[] = [];
  await using h = await chatRootOn(CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL, sent);
  await bindChat(h, declaredServer({}));
  await reactTurn(h, sent);
  expect(await withheld(h)).toEqual([{ autoApi: undefined }]);
});

// The Responses route takes tools beside reasoning; `carriesTools` says whether it carries a tool list at all.
function responsesRoute(carriesTools: boolean): Pick<Declared, "routes"> {
  return {
    routes: [
      {
        route: { wire: WIRE.openaiCompat, api: "responses", path: null },
        ...(carriesTools ? {} : { features: { toolCarriage: "none" } }),
        capability: { generation: { tools: { parallel: true, requiresReasoningOff: false } } },
      },
    ],
  };
}

test("a route that composes the turn only by withdrawing its tools is not named as the route auto would carry them on", async () => {
  const sent: Record<string, unknown>[] = [];
  await using h = await chatRootOn(CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL, sent);
  await bindChat(h, declaredServer(responsesRoute(false)));
  await reactTurn(h, sent);
  expect(await withheld(h)).toEqual([{ autoApi: undefined }]);
});

test("control: the same Responses route carrying a tool list is named as the route auto would carry them on", async () => {
  const sent: Record<string, unknown>[] = [];
  await using h = await chatRootOn(CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL, sent);
  await bindChat(h, declaredServer(responsesRoute(true)));
  await reactTurn(h, sent);
  expect(await withheld(h)).toEqual([{ autoApi: "responses" }]);
});
