// @subject packages/inference/src/backends/openai-compat/phrase-ban.ts
// @subject packages/inference/src/plan/words.ts
// The native phrase ban through the composed root: a preset's attached Word lists expand on the turn, and on an
// unmetered llama.cpp row that opts in, continues a reply and takes token bias, a listed phrase is cut before the reader sees it
// and asked again from the prefix with the phrase's first token biased for one step. The retries stop at their cap, a
// slop list pushes down softly, the room's names are left alone, and a metered row never retries. Only the server's
// `/chat/completions` and `/tokenize` are scripted; the lists are written through the product's own router.
import type { ResolvedWarning } from "@orb/contracts/inference";
import { OPENROUTER_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { NATIVE_BAN_LIMITS, WORD_EFFECT_BAN } from "@orb/contracts/word-lists";
import type { ChatEvent, ChatResult } from "@orb/inference";
import type { JsonValue } from "@orb/kit/json";
import { expect, test } from "@orb/testkit/node";
import type { OpenAiReply, RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer, recordRequest, toyIds, toyPieces, transcriptConnection } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const MODEL = "org/model";
const LLAMA_URL = "http://box.local:8080/v1";
const CHAT_PATH = "/chat/completions";
const TOKENIZE_PATH = "/tokenize";
const BANNED = "a testament to";
const SLOP = "barely above a whisper";
const SLOP_EFFECT = -30;
const NAME = "Mary Jane";

const contentSchema = z.object({ content: z.string() });

// llama.cpp's `/tokenize` answer with pieces, from the toy tokenizer a case can predict by hand.
function llamaTokenize(content: string): Response {
  const ids = toyIds(content);
  return Response.json({ tokens: toyPieces(content).map((piece, index) => ({ id: ids[index], piece })) });
}

/** The bias a step after a cut sends: the phrase's first token, bare and space-led, at `value`. */
function stepBias(phrase: string, value: number): Record<string, number> {
  const bare = phrase.trimStart();
  return { [String(toyIds(bare)[0])]: value, [String(toyIds(` ${bare}`)[0])]: value };
}

interface Turn {
  readonly result: ChatResult;
  readonly chats: readonly RecordedRequest["body"][];
  readonly streamed: string;
}

interface TurnSpec {
  readonly providerId: "llama-cpp" | typeof OPENROUTER_PROVIDER_ID;
  readonly lists: readonly { readonly name: string; readonly effect: number; readonly entries: readonly string[] }[];
  readonly params: UserIntent;
  readonly replies: readonly OpenAiReply[];
  readonly names?: readonly string[];
  readonly declaredFeatures?: Parameters<typeof wireConnection>[1]["declaredFeatures"];
}

async function runTurn(spec: TurnSpec): Promise<Turn> {
  const recorded: RecordedRequest[] = [];
  let next = 0;
  using chat = openAiServer(
    recorded,
    () => {
      const reply = spec.replies[next];
      next += 1;
      if (reply === undefined) {
        throw new Error("the case scripted fewer replies than the turn asked for");
      }
      return reply;
    },
    spec.replies.length,
  );
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      if (path === TOKENIZE_PATH) {
        return llamaTokenize(contentSchema.parse((await recordRequest(request)).body).content);
      }
      return path.endsWith(CHAT_PATH) ? await chat.execute(request) : new Response("not found", { status: 404 });
    },
  });
  const caller = await root.internalCallerFor(root.ownerId);
  for (const list of spec.lists) {
    await caller.wordLists.create({ name: list.name, effect: list.effect, entries: [...list.entries] });
  }
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: spec.providerId,
    model: MODEL,
    ...(spec.providerId === "llama-cpp" ? { baseUrl: LLAMA_URL } : {}),
    declaredFeatures: spec.declaredFeatures ?? { phraseBan: true },
    capability: generationCapability({
      reasoning: { mode: "none", enabled: false },
      sampling: { temperature: { min: 0, max: 2 }, logitBias: true, bannedStrings: true },
      turns: { assistantPrefill: true, midConversationSystem: false, historySystemRows: false, roleHandlingFloor: "strict", explicitPromptCache: false },
    }),
  });
  let streamed = "";
  const result = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: spec.params,
    systemPrompt: { static: "system", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "Tell me." }] }],
    ...(spec.names === undefined ? {} : { slopAllowNames: spec.names }),
    onDelta: (delta) => {
      if (delta.kind === "text") {
        streamed += delta.text;
      }
    },
  });
  return { result, chats: recorded.map(({ body }) => body), streamed };
}

// The trailing assistant row a continuation sent, or `undefined` when the request ends on the user.
function prefillOf(body: Record<string, JsonValue>): string | undefined {
  const messages = z.array(z.object({ role: z.string(), content: z.unknown() })).parse(body["messages"]);
  const last = messages.at(-1);
  if (last?.role !== "assistant") {
    return undefined;
  }
  return typeof last.content === "string" ? last.content : JSON.stringify(last.content);
}

function warningsOf(events: readonly ChatEvent[]): ResolvedWarning[] {
  return events.flatMap((event) => (event.kind === "warning" ? [event] : []));
}

test("a banned phrase is cut before the reader sees it and asked again from the prefix, its first token biased for one step", async () => {
  const { result, chats, streamed } = await runTurn({
    providerId: "llama-cpp",
    lists: [{ name: "Bans", effect: WORD_EFFECT_BAN, entries: [BANNED] }],
    params: { wordLists: ["Bans"] },
    replies: [{ content: "She smiled. A testament to love." }, { content: " The", finish: "length" }, { content: " end." }],
  });

  expect(chats).toHaveLength(3);
  const [first, step, rest] = chats;
  expect(prefillOf(first ?? {})).toBeUndefined();
  expect(prefillOf(step ?? {})).toContain("She smiled.");
  expect(prefillOf(step ?? {})).not.toContain("testament");
  expect(step?.["max_tokens"]).toBe(1);
  expect(step?.["logit_bias"]).toStrictEqual(stepBias("A testament to", WORD_EFFECT_BAN));
  // The continuation carries the step's token and no step bias.
  expect(prefillOf(rest ?? {})).toContain("She smiled. The");
  expect(rest?.["logit_bias"]).toBeUndefined();
  expect(result.reply).toBe("She smiled. The end.");
  expect(streamed).toBe(result.reply);
});

test("the retries stop at the per-position cap, and the kept phrase is named as a drop", async () => {
  const again: OpenAiReply[] = Array.from({ length: NATIVE_BAN_LIMITS.maxCutsPerPosition }, (): OpenAiReply[] => [
    { content: " A", finish: "length" },
    { content: " testament to love." },
  ]).flat();
  const { result, chats } = await runTurn({
    providerId: "llama-cpp",
    lists: [{ name: "Bans", effect: WORD_EFFECT_BAN, entries: [BANNED] }],
    params: { wordLists: ["Bans"] },
    replies: [{ content: "She smiled. A testament to love." }, ...again],
  });

  expect(chats).toHaveLength(1 + 2 * NATIVE_BAN_LIMITS.maxCutsPerPosition);
  expect(result.reply).toBe("She smiled. A testament to love.");
  expect(warningsOf(result.events)).toContainEqual(
    expect.objectContaining({ code: WARNING_CODE.samplingKnobDropped, knob: "bannedStrings", message: expect.stringContaining(BANNED) }),
  );
});

test("a slop list pushes its phrase down once at its own effect, and keeps it when the model writes it again there", async () => {
  const { result, chats } = await runTurn({
    providerId: "llama-cpp",
    lists: [{ name: "Slop", effect: SLOP_EFFECT, entries: [SLOP] }],
    params: { slopList: "Slop" },
    names: [NAME],
    replies: [{ content: "He spoke barely above a whisper." }, { content: " barely", finish: "length" }, { content: " above a whisper." }],
  });

  expect(chats).toHaveLength(3);
  expect(chats[1]?.["logit_bias"]).toStrictEqual(stepBias(SLOP, SLOP_EFFECT));
  // The slop list rides no proxy field on a server without one.
  expect(chats[0]?.["slop_list"]).toBeUndefined();
  expect(result.reply).toBe("He spoke barely above a whisper.");
  expect(warningsOf(result.events).filter((warning) => warning.knob === "logitBias")).toStrictEqual([]);
});

test("a phrase that holds a name the turn states is never cut, while the same list cuts without the names", async () => {
  const lists = [{ name: "Bans", effect: WORD_EFFECT_BAN, entries: ["mary jane smiled"] }];
  const named = await runTurn({
    providerId: "llama-cpp",
    lists,
    params: { wordLists: ["Bans"] },
    names: [NAME],
    replies: [{ content: "Mary Jane smiled." }],
  });
  expect(named.chats).toHaveLength(1);
  expect(named.result.reply).toBe("Mary Jane smiled.");

  const unnamed = await runTurn({
    providerId: "llama-cpp",
    lists,
    params: { wordLists: ["Bans"] },
    replies: [{ content: "Mary Jane smiled." }, { content: "She", finish: "length" }, { content: " smiled." }],
  });
  expect(unnamed.chats).toHaveLength(3);
  expect(unnamed.result.reply).toBe("She smiled.");
});

test("a metered row never retries: its lists are a named drop, and the preset's own ban goes to the service or is named", async () => {
  const { result, chats } = await runTurn({
    providerId: OPENROUTER_PROVIDER_ID,
    lists: [{ name: "Bans", effect: WORD_EFFECT_BAN, entries: [BANNED] }],
    params: { wordLists: ["Bans"], wordExtras: [{ phrase: "shivers", effect: WORD_EFFECT_BAN }] },
    // The row opts in and states a tokenizer and a continuing prefill, so being metered is the only thing that keeps it
    // from retrying.
    declaredFeatures: { phraseBan: true, tokenizeApi: "llama-cpp", prefill: "none" },
    replies: [{ content: "She smiled. A testament to love, and shivers." }],
  });

  expect(chats).toHaveLength(1);
  expect(result.reply).toBe("She smiled. A testament to love, and shivers.");
  const warnings = warningsOf(result.events);
  expect(warnings).toContainEqual(expect.objectContaining({ code: WARNING_CODE.samplingKnobDropped, knob: "wordLists" }));
  expect(warnings).toContainEqual(expect.objectContaining({ code: WARNING_CODE.ownServerFeaturesIgnored, features: ["phraseBan"] }));
  // The list's phrase never reaches the service; the extra rides as the service's own ban or drops by name.
  expect(JSON.stringify(chats[0])).not.toContain("testament");
  // The service's own ban takes the extra whole, so it rides and no drop names it.
  expect(JSON.stringify(chats[0])).toContain("shivers");
  expect(warnings.filter((warning) => warning.knob === "bannedStrings")).toStrictEqual([]);
});

test("a row that does not opt in sends its phrases to the server's own ban and never retries", async () => {
  const { result, chats } = await runTurn({
    providerId: "llama-cpp",
    lists: [{ name: "Bans", effect: WORD_EFFECT_BAN, entries: ["gaze"] }],
    params: { wordLists: ["Bans"] },
    declaredFeatures: {},
    replies: [{ content: "Her gaze held." }],
  });

  expect(chats).toHaveLength(1);
  expect(result.reply).toBe("Her gaze held.");
  // llama.cpp's own ban: a one-token phrase rides its logit bias as `false`.
  expect(chats[0]?.["logit_bias"]).toStrictEqual({ gaze: false });
});
