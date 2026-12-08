// @subject packages/server/src/domain/chat/engine/engine.ts
// @subject packages/inference/src/backends/openai-compat/server-refusals.ts
// LiteRouter answers a plain or `:metered` id at its default memory settings with a setup notice sent as a 200 reply.
// The room replays LiteRouter's recorded stream: the turn ends as a refusal that quotes the notice, and no reply is
// stored. The quote is sanitized and bounded like any upstream message. A real reply that mentions the notice mid-text,
// one that opens with its heading only, and one that opens with the whole notice but reports tokens all commit as
// replies, so the match is the row's fixed two-line prefix on a reply with no usage, not a word search.
import type { ErrorSpelling } from "@orb/contracts/inference";
import { builtinProvider, LITEROUTER_PROVIDER_ID, modelIdSchema } from "@orb/contracts/inference";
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

const PROVIDER = LITEROUTER_PROVIDER_ID;
// gpt-4o-mini:metered stays: the case is the notice LiteRouter streamed for that exact id, quoted below.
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

/** The refusal a turn on `recorded` ends in, after checking it stored no reply. */
async function refusalOf(recorded: Recorded): Promise<string> {
  await using h = await literouterRoom(recorded);
  const before = await assistantReplies(h);
  const failure: unknown = await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId }).then(
    () => null,
    (error: unknown) => error,
  );
  expect(failure).toMatchObject({ kind: "invalid", retryable: false, detail: SPELLING });
  expect(await assistantReplies(h)).toEqual(before);
  return failure instanceof Error ? failure.message : "";
}

test("LiteRouter's streamed chat-memory notice ends the turn as a refusal in its own words, and no reply is stored", async () => {
  const message = await refusalOf({ deltas: [NOTICE] });
  expect({ heading: message.includes(NOTICE_HEADING), setting: message.includes(NOTICE_SETTING) }).toEqual({ heading: true, setting: true });
});

// The refusal reaches the user's toast, so the quoted reply loses its controls and markup like any upstream message.
test("the quoted notice carries no bidi control or markup the reply held after the notice's opening", async () => {
  const bidi = String.fromCodePoint(0x20_2e);
  const message = await refusalOf({ deltas: [NOTICE, `${bidi}<b>hidden</b> tail`] });
  expect({ bidi: message.includes(bidi), markup: message.includes("<b>"), text: message.includes("hidden tail") }).toEqual({
    bidi: false,
    markup: false,
    text: true,
  });
});

test("the quoted notice stops at its bound, so a runaway reply after the opening is not shown whole", async () => {
  const tailMark = "RUNAWAY-END";
  const message = await refusalOf({ deltas: [NOTICE, ` ${"more ".repeat(400)}${tailMark}`] });
  expect({ setting: message.includes(NOTICE_SETTING), tail: message.includes(tailMark) }).toEqual({ setting: true, tail: false });
});

test.for([
  {
    name: "a reply that mentions the notice mid-text",
    recorded: { deltas: ["Hello", " there. Your ", `${NOTICE_HEADING} banner is gone.`] },
    reply: `Hello there. Your ${NOTICE_HEADING} banner is gone.`,
  },
  {
    name: "a reply that opens with the notice's heading only",
    recorded: { deltas: [NOTICE_HEADING, "\n\nThe lamp is lit."] },
    reply: `${NOTICE_HEADING}\n\nThe lamp is lit.`,
  },
  {
    name: "a reply that opens with the whole notice and reports tokens",
    recorded: { deltas: [NOTICE], usage: { prompt: 37, completion: 9 } },
    reply: NOTICE,
  },
])("$name commits as the character's reply", async ({ recorded, reply }) => {
  await using h = await literouterRoom(recorded);
  expect((await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId })).aborted).toBe(false);
  expect((await assistantReplies(h)).at(-1)).toBe(reply);
});
