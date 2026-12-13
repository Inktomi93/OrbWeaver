// @subject packages/server/src/domain/chat/engine/pipeline.ts
// A tool-recursion request is built legal for the route: the note that ends the history stays at the end of it, so the
// role-floor step folds nothing and the second request keeps the first one's prefix. The model is Claude Opus 5 on
// OpenRouter, which takes a system note that ends the history and refuses one inside it. Each case runs a real chat turn
// whose first reply calls a tool; the provider's replies are the only scripted edge.
import { createCharacterSchema } from "@orb/contracts/character";
import { CHAT_REACT_TOOL_NAME, reactToolArgsSchema, SETTINGS_ADJUSTED_CODE } from "@orb/contracts/chat";
import { builtinProvider, modelIdSchema, OPENROUTER_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import { finiteReplies, nonEmpty, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { anthropicSse, messageEnd, messageStart, textBlock, toolUseBlock } from "@orb/testkit/node/helpers";

const MODEL = modelIdSchema.parse("anthropic/claude-opus-5");
const TAIL_NOTE = "Narrator note: answer in one line.";
const INSIDE_NOTE = "Narrator note: the bell has not rung yet.";
const REACT_ARGUMENTS = JSON.stringify(reactToolArgsSchema.parse({ character: "Keeper", emoji: "👍" }));
const CHAT_PATH = "/messages";

function reactCall(): Response {
  return anthropicSse([
    messageStart(MODEL, { input: 10 }),
    ...toolUseBlock(0, { id: "toolu_react", name: CHAT_REACT_TOOL_NAME, inputJson: REACT_ARGUMENTS }),
    ...messageEnd({ stopReason: "tool_use" }),
  ]);
}

function finalReply(): Response {
  return anthropicSse([messageStart(MODEL, { input: 10 }), ...textBlock(0, "The keeper nods."), ...messageEnd({ stopReason: "end_turn" })]);
}

async function opusRoom(): Promise<ChatRoot> {
  await using construction = new AsyncDisposableStack();
  const nextReply = construction.use(finiteReplies<() => Response>("tool recursion floor", [reactCall, finalReply])).take;
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL, MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "No unplanned foreground reply.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const host = new URL(present(builtinProvider(OPENROUTER_PROVIDER_ID)?.baseUrl)).hostname;
  const h = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      characters: [createCharacterSchema.parse({ handle: "keeper", name: "Keeper", description: "Keeps the gate." })],
      server: {
        secretBoxKey: SECRET_BOX_TEST_KEY,
        networkExecution: {
          resolver: (name): Promise<readonly string[]> =>
            name === host ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`unscripted provider address: ${name}`)),
        },
      },
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        if (request.method !== "POST" || !new URL(request.url).pathname.endsWith(CHAT_PATH)) {
          return await corpus.execute(request);
        }
        return nextReply()();
      },
    }),
  );
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: OPENROUTER_PROVIDER_ID, key: "controlled-router-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: OPENROUTER_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
    declared: { kind: "generation", generation: { context: { window: 32_000 } }, server: { detectServer: false } },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  construction.move();
  return h;
}

interface WireRow {
  readonly role: unknown;
  readonly text: string;
}

function wireRows(body: string): readonly WireRow[] {
  const parsed: unknown = JSON.parse(body);
  const rows: unknown = isPlainObject(parsed) ? parsed["messages"] : undefined;
  return (Array.isArray(rows) ? rows.filter(isPlainObject) : []).map((row) => ({ role: row["role"], text: JSON.stringify(row["content"] ?? row) }));
}

test("a tool-recursion request on a route that refuses a mid-history system row keeps the tail note at the end and folds nothing", async () => {
  await using h = await opusRoom();
  const { chatId, owner } = h;
  await h.root.services.chat.setReactionsEnabled({ principal: owner, chatId, enabled: true });
  await h.root.services.chat.setCharactersCanReact({ principal: owner, chatId, enabled: true });
  await h.root.services.chat.setChatInjection({ principal: owner, chatId, position: "in_chat", depth: 0, role: "system", content: TAIL_NOTE });
  await h.root.services.chat.commitMessage({ principal: owner, chatId, content: "We ask the keeper to open the gate." });

  expect((await h.root.services.chat.generate({ principal: owner, chatId })).aborted).toBe(false);

  const requests = h.requests.filter((request) => request.method === "POST" && new URL(request.url).pathname.endsWith(CHAT_PATH));
  const [first = [], second = []] = await Promise.all(requests.map(async (request) => wireRows(await request.clone().text())));
  expect(requests).toHaveLength(2);
  // The control: the first request sent the note as a system row that ends the history, where the route takes it.
  expect(nonEmpty(first).at(-1)).toMatchObject({ role: "system" });
  expect(nonEmpty(first).at(-1)?.text).toContain(TAIL_NOTE);
  // The recursion request ends on the same note, after the tool exchange, still a system row.
  expect(nonEmpty(second).at(-1)).toMatchObject({ role: "system" });
  expect(nonEmpty(second).at(-1)?.text).toContain(TAIL_NOTE);
  expect(
    nonEmpty(second)
      .map(({ role }) => role)
      .slice(-3),
  ).toEqual(["assistant", "user", "system"]);
  // Every row ahead of the note on the first request is a row of the second, in place: the prefix is unchanged.
  expect(nonEmpty(second).slice(0, nonEmpty(first).length - 1)).toEqual(nonEmpty(first).slice(0, -1));
  const events = await h.root.services.chat.replayChatEvents({ principal: owner, chatId });
  expect(
    nonEmpty(events).filter(
      ({ event }) => event.type === "warning" && event.code === SETTINGS_ADJUSTED_CODE && event.adjustment === WARNING_CODE.historyReshapedForRoleFloor,
    ),
  ).toHaveLength(0);
});

test("a note inside the history folds on that route from the first request, and a recursion request keeps it as sent", async () => {
  await using h = await opusRoom();
  const { chatId, owner } = h;
  await h.root.services.chat.setReactionsEnabled({ principal: owner, chatId, enabled: true });
  await h.root.services.chat.setCharactersCanReact({ principal: owner, chatId, enabled: true });
  await h.root.services.chat.setChatInjection({ principal: owner, chatId, position: "in_chat", depth: 2, role: "system", content: INSIDE_NOTE });
  await h.root.services.chat.commitMessage({ principal: owner, chatId, content: "We reach the gate at dusk." });
  await h.root.services.chat.commitMessage({ principal: owner, chatId, content: "We ask to come in." });

  expect((await h.root.services.chat.generate({ principal: owner, chatId })).aborted).toBe(false);

  const requests = h.requests.filter((request) => request.method === "POST" && new URL(request.url).pathname.endsWith(CHAT_PATH));
  const [first = [], second = []] = await Promise.all(requests.map(async (request) => wireRows(await request.clone().text())));
  expect(nonEmpty(first).find(({ text }) => text.includes(INSIDE_NOTE))).toMatchObject({ role: "user" });
  expect(nonEmpty(second).slice(0, nonEmpty(first).length)).toEqual(nonEmpty(first));
});
