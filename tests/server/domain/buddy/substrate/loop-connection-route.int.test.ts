// The buddy's model calls are its tool loop, so the role's connection must carry the loop's tools on the route the
// selector sends a tool turn on, not on the connection's first offered route. A server that answers chat completions
// without tools and Responses with them serves the role.
// @subject packages/server/src/domain/buddy/substrate/connection.ts
import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
} from "@orb/testkit/node/composed";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

const CORPUS_CHAT_TEXT = "Hello from the den.";

/** The first route's window, smaller than the row's own. */
const FIRST_ROUTE_WINDOW = 4000;
const ROW_WINDOW = 32_000;

// A generation row whose own server answers chat completions first, carrying no tools there and with a smaller window,
// and Responses second.
async function splitRow(caller: Caller): Promise<UserConnectionId> {
  const row = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: ROW_WINDOW }, tools: { parallel: false } },
      server: { detectServer: false },
      ownRoutes: [
        { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] },
        { wire: "openai-compat", dialect: "openai-compatible", apis: ["responses"] },
      ],
      routes: [
        {
          route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null },
          features: { toolCarriage: "none" },
          capability: { generation: { context: { window: FIRST_ROUTE_WINDOW } } },
        },
      ],
    },
  });
  return row.id;
}

// Red on a first-route read: the hatch and the chat refuse the row by name as a model that makes no tool calls.
test("a familiar on a row whose first route carries no tools hatches and answers, its tool turns going to the route that does", async () => {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: CORPUS_CHAT_TEXT,
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using root = await createServerHarness({ providerFetch: (input, init) => corpus.execute(new Request(input, init)) });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  const split = await splitRow(caller);
  await caller.buddy.hatch({ grants: [], connectionId: split });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: split });

  // The chat offers the familiar no tools outside a workspace, so its plain turn rides the first route; what matters is
  // that the role is judged on the route its tool turns take, and is not refused.
  expect(await caller.buddy.chat({ text: "Hello." })).toEqual({ reply: CORPUS_CHAT_TEXT });
  // The session's context is sized against the window of the route its tool steps are sent on (the `context` verb, which
  // every step's copy is cut by). Red on a first-route read: the familiar works in the first route's smaller window.
  expect(await caller.buddy.context({})).toMatchObject({ window: ROW_WINDOW, size: ROW_WINDOW });
});
