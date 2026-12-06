// @subject packages/server/src/domain/chat/engine/engine.ts
// @subject packages/inference/src/backends/openai-compat/server-refusals.ts
// LiteRouter answers a plain or `:metered` id at its default memory settings with a setup notice sent as a 200 reply.
// The room replays LiteRouter's recorded stream: the turn ends as a refusal that quotes the notice, and no reply is
// stored. A real reply that only mentions the notice's words mid-text, and one that opens with them but reports tokens,
// both commit as replies, so the match is the row's fixed prefix on a reply with no usage, not a word search.
import type { ErrorSpelling } from "@orb/contracts/inference";
import { builtinProvider, modelIdSchema } from "@orb/contracts/inference";
import { PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  createChatRoot,
  createCorpusProviderExecution,
  readRoomCanon,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";

const PROVIDER = "literouter";
const MODEL = modelIdSchema.parse("gpt-4o-mini:metered");
const CHAT_PATH = "/chat/completions";
// The row's spelling the refusal is named by.
const SPELLING: ErrorSpelling = "literouter-memory-notice";

// LiteRouter's notice as a live stream for `gpt-4o-mini:metered` sent it: one content chunk, a `stop` chunk and no usage
// frame (docs/law/literouter-api-surface.md, probe log).
const NOTICE =
  "**Chat memory setup required for this model**\n\n[LiteRouter] Please log in to your LiteRouter dashboard, open Model settings > Context trimming (General models tab), set System prompt and Chat history above 1, save, then try again.\nDirect link: https://literouter.com/api_dashboard_optimization.php#memory\n\nThis only applies to model names like `gpt-4o-mini` and `gpt-4o-mini:metered`. If you prefer the full context window without this setup, use `gpt-4o-mini:full-context` (charged a flat amount of credits), `gpt-4o-mini:metered:full-context` (charged per 5,000 input tokens), or `gpt-4o-mini:payg` (charged per token).";
const NOTICE_HEADING = "**Chat memory setup required for this model**";
// The setting the notice names; the refusal must carry it to the reader.
const NOTICE_SETTING = "Context trimming";

interface Recorded {
  readonly deltas: readonly string[];
  /** The usage frame a stream ends with, as LiteRouter's `:free` rows send one; absent on every other row. */
  readonly usage?: { readonly prompt: number; readonly completion: number };
}

// One SSE frame in the shape LiteRouter streamed it.
function frame(body: Record<string, unknown>): string {
  return `data: ${JSON.stringify({ id: "chatcmpl-wm67gecrpgj", object: "chat.completion.chunk", created: 1_796_583_840, model: MODEL, ...body })}\n\n`;
}

function stream(recorded: Recorded): string {
  const [first = "", ...rest] = recorded.deltas;
  const usage = recorded.usage;
  return [
    frame({ choices: [{ index: 0, delta: { role: "assistant", content: first }, ["finish_reason"]: null }] }),
    ...rest.map((content) => frame({ choices: [{ index: 0, delta: { content }, ["finish_reason"]: null }] })),
    frame({ choices: [{ index: 0, delta: {}, ["finish_reason"]: "stop" }] }),
    ...(usage === undefined
      ? []
      : [
          frame({
            choices: [],
            usage: { ["prompt_tokens"]: usage.prompt, ["completion_tokens"]: usage.completion, ["total_tokens"]: usage.prompt + usage.completion },
          }),
        ]),
    "data: [DONE]\n\n",
  ].join("");
}

async function literouterRoom(recorded: Recorded): Promise<ChatRoot> {
  const baseUrl = present(builtinProvider(PROVIDER)?.baseUrl);
  const physical = createCorpusProviderExecution({
    baseUrl,
    modelIds: [MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused: the recorded stream answers every chat request",
    images: [],
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
  });
  await using construction = new AsyncDisposableStack();
  const h = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      server: { secretBoxKey: SECRET_BOX_TEST_KEY, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
      providerFetch: (input, init) => {
        const request = new Request(input, init);
        if (request.method === "POST" && new URL(request.url).pathname.endsWith(CHAT_PATH)) {
          return Promise.resolve(new Response(stream(recorded), { headers: { "content-type": "text/event-stream" } }));
        }
        return physical.execute(request);
      },
    }),
  );
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: PROVIDER, key: "literouter-notice-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: PROVIDER,
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  construction.move();
  return h;
}

async function assistantReplies(h: ChatRoot): Promise<string[]> {
  return (await readRoomCanon(h.root, h.owner, h.chatId)).filter((message) => message.role === "assistant").map((message) => message.content);
}

test("LiteRouter's streamed chat-memory notice ends the turn as a refusal in its own words, and no reply is stored", async () => {
  await using h = await literouterRoom({ deltas: [NOTICE] });
  const before = await assistantReplies(h);
  const failure: unknown = await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId }).then(
    () => null,
    (error: unknown) => error,
  );
  expect(failure).toMatchObject({ kind: "invalid", retryable: false, detail: SPELLING });
  const message = failure instanceof Error ? failure.message : "";
  expect({ heading: message.includes(NOTICE_HEADING), setting: message.includes(NOTICE_SETTING) }).toEqual({ heading: true, setting: true });
  expect(await assistantReplies(h)).toEqual(before);
});

test.for([
  {
    name: "a reply that mentions the notice mid-text",
    recorded: { deltas: ["Hello", " there. Your ", `${NOTICE_HEADING} banner is gone.`] },
    reply: `Hello there. Your ${NOTICE_HEADING} banner is gone.`,
  },
  {
    name: "a reply that opens with the notice's words and reports tokens",
    recorded: { deltas: [NOTICE_HEADING, " is what the dashboard said."], usage: { prompt: 37, completion: 9 } },
    reply: `${NOTICE_HEADING} is what the dashboard said.`,
  },
])("$name commits as the character's reply", async ({ recorded, reply }) => {
  await using h = await literouterRoom(recorded);
  expect((await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId })).aborted).toBe(false);
  expect((await assistantReplies(h)).at(-1)).toBe(reply);
});
