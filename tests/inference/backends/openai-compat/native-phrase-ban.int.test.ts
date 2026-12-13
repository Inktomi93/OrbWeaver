// @subject packages/inference/src/backends/openai-compat/phrase-ban.ts
// @subject packages/inference/src/plan/words.ts
// The native phrase ban through the composed root: a preset's attached Word lists expand on the turn, and on an
// unmetered llama.cpp row that opts in, continues a reply and takes token bias, a listed phrase is cut before the reader sees it
// and asked again from the prefix with the phrase's first token biased for one step. The retries stop at their cap, a
// slop list pushes down softly, an entry that is one of the room's names is left alone, and a metered row never retries. Only the server's
// `/chat/completions` and `/tokenize` are scripted; the lists are written through the product's own router.
import type { ResolvedWarning } from "@orb/contracts/inference";
import { OPENROUTER_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { NATIVE_BAN_LIMITS, WORD_EFFECT_BAN } from "@orb/contracts/word-lists";
import type { ChatEvent, ChatResult, ChatToolDefinition } from "@orb/inference";
import { toChatRequest } from "@orb/inference";
import type { JsonValue } from "@orb/kit/json";
import { projectToolInput } from "@orb/kit/json-schema";
import { createFrozenClock, nonEmpty } from "@orb/testkit/iso";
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

const DRAW: ChatToolDefinition = {
  type: "function",
  name: "deck_draw",
  description: "Draw cards from the oracle deck.",
  inputSchema: projectToolInput(z.object({ count: z.int() })),
  inputShape: { count: z.int() },
};
const DRAW_CALL = { id: "call-1", name: DRAW.name, arguments: '{"count":1}' };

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
  readonly streamedReasoning: string;
}

interface TurnSpec {
  readonly providerId: "llama-cpp" | typeof OPENROUTER_PROVIDER_ID;
  readonly lists: readonly { readonly name: string; readonly effect: number; readonly entries: readonly string[] }[];
  readonly params: UserIntent;
  readonly replies: readonly OpenAiReply[];
  readonly names?: readonly string[];
  readonly declaredFeatures?: Parameters<typeof wireConnection>[1]["declaredFeatures"];
  /** The model reasons before it replies. */
  readonly reasons?: boolean;
  readonly clock?: ReturnType<typeof createFrozenClock>;
  /** Runs as the server takes chat request `index`, before it answers. */
  readonly atRequest?: (index: number) => void;
  /** The turn offers {@link DRAW}. */
  readonly offersTools?: boolean;
}

/** A reply as a server streams it: one piece per word, each with the whitespace that follows it. */
function words(text: string): readonly string[] {
  return text.split(/(?<= )/u);
}

async function runTurn(spec: TurnSpec): Promise<Turn> {
  const recorded: RecordedRequest[] = [];
  let next = 0;
  using chat = openAiServer(
    recorded,
    () => {
      const reply = spec.replies[next];
      spec.atRequest?.(next);
      next += 1;
      if (reply === undefined) {
        throw new Error("the case scripted fewer replies than the turn asked for");
      }
      return reply;
    },
    spec.replies.length,
  );
  await using root = await createRuntimeRoot({
    ...(spec.clock === undefined ? {} : { clock: spec.clock }),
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
      reasoning: spec.reasons === true ? { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] } : { mode: "none", enabled: false },
      sampling: { temperature: { min: 0, max: 2 }, logitBias: true, bannedStrings: true, stop: true },
      turns: { assistantPrefill: true, midConversationSystem: false, historySystemRows: false, roleHandlingFloor: "strict", explicitPromptCache: false },
    }),
  });
  let streamed = "";
  let streamedReasoning = "";
  const offer = {
    definitions: [DRAW],
    turnLimit: 1,
    execute: (): Promise<{ readonly text: string; readonly isError: boolean }> => Promise.resolve({ text: "The Star.", isError: false }),
  };
  const result = await root.app.runtime.executor.runChatTurn(
    toChatRequest({
      signal: new AbortController().signal,
      connection: transcriptConnection(connection),
      // The turn's lists expand once, through the runtime's own mint, as a chat turn expands them.
      params: await root.app.runtime.wordedIntent(connection, spec.params, spec.names ?? null),
      systemPrompt: { static: "system", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Tell me." }] }],
      ...(spec.names === undefined ? {} : { slopAllowNames: spec.names }),
      ...(spec.offersTools === true ? { tools: { offer } } : {}),
      onDelta: (delta) => {
        if (delta.kind === "text") {
          streamed += delta.text;
        } else {
          streamedReasoning += delta.text;
        }
      },
    }),
  );
  return { result, chats: recorded.map(({ body }) => body), streamed, streamedReasoning };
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
    expect.objectContaining({
      code: WARNING_CODE.samplingKnobDropped,
      knob: "bannedStrings",
      cause: "kept-after-retries",
      message: expect.stringContaining(BANNED),
    }),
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
  expect(warningsOf(result.events)).not.toContainEqual(expect.objectContaining({ knob: "logitBias" }));
});

test("a turn that states no names sends no slop list, and names that drop with the readout's no-names cause", async () => {
  const { result, chats } = await runTurn({
    providerId: "llama-cpp",
    lists: [{ name: "Slop", effect: SLOP_EFFECT, entries: [SLOP] }],
    params: { slopList: "Slop" },
    replies: [{ content: "He spoke barely above a whisper." }],
  });

  // D359: with no names to leave alone, the slop list's phrases ride nowhere and nothing is cut.
  expect(chats).toHaveLength(1);
  expect(chats[0]?.["logit_bias"]).toBeUndefined();
  expect(warningsOf(result.events)).toContainEqual(expect.objectContaining({ code: WARNING_CODE.samplingKnobDropped, knob: "slopList", cause: "no-names" }));
});

test("a turn with no names whose slop list the library lacks names it missing, as the readout and the Words section do", async () => {
  const { result, chats } = await runTurn({
    providerId: "llama-cpp",
    lists: [],
    params: { slopList: "Slop" },
    replies: [{ content: "He spoke barely above a whisper." }],
  });

  expect(chats).toHaveLength(1);
  const slopDrops = warningsOf(result.events).filter((warning) => warning.knob === "slopList");
  expect(slopDrops).toStrictEqual([expect.objectContaining({ code: WARNING_CODE.samplingKnobDropped, cause: "missing-list" })]);
});

test("the turn's names are an allow list of whole entries: a listed name rides free, and a phrase that only holds one is cut", async () => {
  // "always" holds the name "Al"; "Mary Jane" is one of the names the turn states.
  const lists = [{ name: "Bans", effect: WORD_EFFECT_BAN, entries: [NAME, "always"] }];
  const named = await runTurn({
    providerId: "llama-cpp",
    lists,
    params: { wordLists: ["Bans"] },
    names: ["Al", NAME],
    replies: [{ content: "Mary Jane always smiled." }, { content: " often", finish: "length" }, { content: " smiled." }],
  });
  expect(named.chats).toHaveLength(3);
  expect(named.result.reply).toBe("Mary Jane often smiled.");
  expect(prefillOf(named.chats[1] ?? {})).toContain("Mary Jane");
  // The skipped ban is a named drop that names its list (D358): the user asked for that ban by hand.
  expect(warningsOf(named.result.events)).toContainEqual(
    expect.objectContaining({ code: WARNING_CODE.samplingKnobDropped, knob: "wordLists", cause: "name-in-room", message: expect.stringContaining('"Bans"') }),
  );

  const unnamed = await runTurn({
    providerId: "llama-cpp",
    lists,
    params: { wordLists: ["Bans"] },
    replies: [{ content: "Mary Jane smiled." }, { content: "She", finish: "length" }, { content: " smiled." }],
  });
  expect(unnamed.chats).toHaveLength(3);
  expect(unnamed.result.reply).toBe("She smiled.");
});

test("a slop list that holds a name in the room leaves it alone and says nothing: the allow list is its design", async () => {
  const { result, chats } = await runTurn({
    providerId: "llama-cpp",
    lists: [{ name: "Slop", effect: SLOP_EFFECT, entries: [NAME, SLOP] }],
    params: { slopList: "Slop" },
    names: [NAME],
    replies: [{ content: "Mary Jane spoke barely above a whisper." }, { content: " softly", finish: "length" }, { content: "." }],
  });
  // The positive control for the silence: the slop list ran and cut its other phrase, and the name rode free.
  expect(chats).toHaveLength(3);
  expect(result.reply).toBe("Mary Jane spoke softly.");
  expect(warningsOf(result.events)).not.toContainEqual(expect.objectContaining({ cause: "name-in-room" }));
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
  expect(nonEmpty(warnings).filter((warning) => warning.knob === "bannedStrings")).toStrictEqual([]);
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

test("a ban that holds a pushed-down word is cut once it is whole, after the word was pushed down once and kept", async () => {
  const banned = "a smirk played on her lips";
  const { result, chats, streamed } = await runTurn({
    providerId: "llama-cpp",
    lists: [
      { name: "Bans", effect: WORD_EFFECT_BAN, entries: [banned] },
      { name: "Slop", effect: SLOP_EFFECT, entries: ["smirk"] },
    ],
    params: { wordLists: ["Bans", "Slop"] },
    replies: [
      // The pushed-down word settles first and is cut; the step writes it again, where it is kept.
      { pieces: words("He looked up. A smirk played on her lips.") },
      { pieces: [" smirk"], finish: "length" },
      // The ban is whole now: cut back to its start, and the reply goes on another way.
      { pieces: words(" played on her lips.") },
      { pieces: [" Her"], finish: "length" },
      { pieces: words(" eyes narrowed.") },
    ],
  });

  expect(chats).toHaveLength(5);
  expect(result.reply).toBe("He looked up. Her eyes narrowed.");
  expect(streamed).toBe(result.reply);
  expect(prefillOf(chats[4] ?? {})).toContain("He looked up. Her");
});

test("the cap counts the reply the reader gets, never a cut attempt's text, and the reported output counts every attempt", async () => {
  const lead = "word ".repeat(80);
  const cutText = `${lead}A testament to `;
  const { chats, result } = await runTurn({
    providerId: "llama-cpp",
    lists: [{ name: "Bans", effect: WORD_EFFECT_BAN, entries: [BANNED] }],
    params: { wordLists: ["Bans"], maxOutputTokens: 100 },
    replies: [
      { pieces: words(`${lead}A testament to love.`), usage: { prompt: 10, completion: 90 } },
      { pieces: [" The"], finish: "length", usage: { prompt: 10, completion: 1 } },
      { pieces: [" end."], usage: { prompt: 10, completion: 2 } },
    ],
  });

  const accepted = `${lead.trimEnd()} The`;
  expect(chats.map((body) => body["max_tokens"])).toEqual([100, 1, 100 - toyIds(accepted).length]);
  expect(result.reply).toBe(`${accepted} end.`);
  // The cut attempt answered no usage: its streamed text counts on the tokenizer, beside the two answered attempts.
  expect(result.usage.tokensOut).toBe(toyIds(cutText).length + 1 + 2);
});

test("after a cut first attempt the turn keeps its reasoning and time to first token, and a later attempt's reasoning never streams", async () => {
  const clock = createFrozenClock();
  const firstWait = 700;
  const { result, streamedReasoning } = await runTurn({
    providerId: "llama-cpp",
    lists: [{ name: "Bans", effect: WORD_EFFECT_BAN, entries: [BANNED] }],
    params: { wordLists: ["Bans"] },
    reasons: true,
    clock,
    // Only the first attempt is slow to answer, so only its time to first token is long.
    atRequest: (index) => {
      if (index === 0) {
        clock.advance(firstWait);
      }
    },
    replies: [
      { reasoning: ["Plan", " the scene."], pieces: words("She smiled. A testament to love.") },
      { reasoning: ["Again"], pieces: [" Her"], finish: "length" },
      { reasoning: ["More"], pieces: words(" eyes shone.") },
    ],
  });

  expect(result.reply).toBe("She smiled. Her eyes shone.");
  expect(streamedReasoning).toBe("Plan the scene.");
  expect(result.reasoning).toBe("Plan the scene.");
  expect(result.ttftMs).toBe(firstWait);
});

// The reasoning a cut first attempt streamed was generated as surely as its text, so the turn's output counts both.
test("a cut first attempt's reasoning counts in the reported output beside its text and the answered attempts", async () => {
  const reasoning = "Plan the scene.";
  const { result } = await runTurn({
    providerId: "llama-cpp",
    lists: [{ name: "Bans", effect: WORD_EFFECT_BAN, entries: [BANNED] }],
    params: { wordLists: ["Bans"] },
    reasons: true,
    replies: [
      { reasoning: ["Plan", " the scene."], pieces: words("She smiled. A testament to love.") },
      { pieces: [" Her"], finish: "length", usage: { prompt: 10, completion: 1 } },
      { pieces: words(" eyes shone."), usage: { prompt: 10, completion: 2 } },
    ],
  });

  expect(result.reply).toBe("She smiled. Her eyes shone.");
  expect(result.usage.tokensOut).toBe(toyIds(`${reasoning}She smiled. A testament to `).length + 1 + 2);
});

test("a reply that opens on a banned phrase is asked again with thinking off, so the step's one token is the reply's", async () => {
  // A cut at the reply's start leaves no prefix to continue, so no content prefill turns thinking off for the step.
  const { result, chats } = await runTurn({
    providerId: "llama-cpp",
    lists: [{ name: "Bans", effect: WORD_EFFECT_BAN, entries: [BANNED] }],
    params: { wordLists: ["Bans"] },
    reasons: true,
    replies: [{ reasoning: ["Plan."], pieces: words("A testament to love.") }, { pieces: ["Love"], finish: "length" }, { pieces: words(" won.") }],
  });

  expect(chats.map((body) => body["chat_template_kwargs"])).toStrictEqual([
    undefined,
    expect.objectContaining({ ["enable_thinking"]: false }),
    expect.objectContaining({ ["enable_thinking"]: false }),
  ]);
  expect(prefillOf(chats[1] ?? {})).toBeUndefined();
  expect(result.reply).toBe("Love won.");
  expect(result.reasoning).toBe("Plan.");
});

// A SillyTavern stop string. vLLM holds streamed text back by its length less one while it watches for it, so the
// text arrives in pieces that split words and phrases wherever the hold-back left them.
const STOP = "\nNate:";

test("under a stop string the content arrives cut anywhere, and the ban still finds the phrase and caps the reply on the tokenizer", async () => {
  const cap = 40;
  const { result, chats, streamed } = await runTurn({
    providerId: "llama-cpp",
    lists: [{ name: "Bans", effect: WORD_EFFECT_BAN, entries: [BANNED] }],
    params: { wordLists: ["Bans"], stop: [STOP], maxOutputTokens: cap },
    replies: [{ pieces: ["Sh", "e smiled. A tes", "tament t", "o love."] }, { pieces: [" The"], finish: "length" }, { pieces: [" e", "nd."] }],
  });

  const accepted = "She smiled. The";
  expect(result.reply).toBe(`${accepted} end.`);
  expect(streamed).toBe(result.reply);
  expect(chats.map((body) => body["stop"])).toStrictEqual([[STOP], [STOP], [STOP]]);
  // The cap is spent by the accepted reply's tokens, never by how many pieces carried it.
  expect(chats.map((body) => body["max_tokens"])).toStrictEqual([cap, 1, cap - toyIds(accepted).length]);
});

test("a stop string that starts in one attempt and ends in the next ends the reply there, and none of it reaches the reader", async () => {
  // The server checks a stop string against its own output only, so one the step's newline begins slips past it.
  const { result, chats, streamed } = await runTurn({
    providerId: "llama-cpp",
    lists: [{ name: "Bans", effect: WORD_EFFECT_BAN, entries: [BANNED] }],
    params: { wordLists: ["Bans"], stop: [STOP] },
    replies: [{ pieces: words("She smiled. A testament to love.") }, { pieces: ["\n"], finish: "length" }, { pieces: words("Nate: I wave back.") }],
  });

  expect(chats).toHaveLength(3);
  expect(result.reply).toBe("She smiled.");
  expect(result.finishReason).toBe("stop");
  expect(streamed).toBe(result.reply);
});

test("a long stop string that begins before a cut and ends after it ends the reply where it begins, and the reader never saw its start", async () => {
  const stop = "\nNate, who had been waiting by the door, says:";
  const { result, streamed } = await runTurn({
    providerId: "llama-cpp",
    lists: [{ name: "Bans", effect: WORD_EFFECT_BAN, entries: [BANNED] }],
    params: { wordLists: ["Bans"], stop: [stop] },
    replies: [
      // The attempt leaves the stop string for a banned phrase, so the server never sees it whole.
      { pieces: words("She smiled.\nNate, who had been waiting by the door, a testament to patience.") },
      { pieces: [" says"], finish: "length" },
      { pieces: words(": Hello there.") },
    ],
  });

  expect(result.reply).toBe("She smiled.");
  expect(result.finishReason).toBe("stop");
  expect(streamed).toBe(result.reply);
});

test("a second phrase cut where the first was steers the next step off both, so the reply cannot trade one for the other", async () => {
  const other = "the very picture of";
  const { result, chats } = await runTurn({
    providerId: "llama-cpp",
    lists: [{ name: "Bans", effect: WORD_EFFECT_BAN, entries: [BANNED, other] }],
    params: { wordLists: ["Bans"] },
    replies: [
      { pieces: words("She was a testament to love.") },
      { pieces: [" the"], finish: "length" },
      { pieces: words(" very picture of love.") },
      { pieces: [" truly"], finish: "length" },
      { pieces: words(" kind.") },
    ],
  });

  expect(result.reply).toBe("She was truly kind.");
  expect(chats[1]?.["logit_bias"]).toStrictEqual(stepBias(BANNED, WORD_EFFECT_BAN));
  expect(chats[3]?.["logit_bias"]).toStrictEqual({ ...stepBias(BANNED, WORD_EFFECT_BAN), ...stepBias(other, WORD_EFFECT_BAN) });
});

// The tool names a request offered, or `undefined` when it offered none.
function offeredTools(body: Record<string, JsonValue>): readonly string[] | undefined {
  const tools = z
    .array(z.object({ function: z.object({ name: z.string() }) }))
    .optional()
    .parse(body["tools"]);
  return tools?.map((tool) => tool.function.name);
}

test("a turn that offers tools still runs the ban, and a reply it cuts continues as text without them", async () => {
  // A stated limit: this route continues the assistant message, so no call can open in a continuation, and the planner
  // would unstamp one that rode beside tools. The retry from the reply's start keeps them offered.
  const { result, chats } = await runTurn({
    providerId: "llama-cpp",
    lists: [{ name: "Bans", effect: WORD_EFFECT_BAN, entries: [BANNED] }],
    params: { wordLists: ["Bans"] },
    offersTools: true,
    replies: [{ pieces: words("A testament to love. She smiled.") }, { pieces: ["Love"], finish: "length" }, { pieces: words(" won.") }],
  });

  expect(chats.map(offeredTools)).toStrictEqual([[DRAW.name], [DRAW.name], undefined]);
  expect(prefillOf(chats[2] ?? {})).toBe("Love");
  expect(result.reply).toBe("Love won.");
  // The last attempt went without the tools, but they rode the turn: its channel says the model called none.
  expect(result.toolCalls).toStrictEqual([]);
});

test("a cut reply on a turn that offers no tools states no tool channel", async () => {
  const { result, chats } = await runTurn({
    providerId: "llama-cpp",
    lists: [{ name: "Bans", effect: WORD_EFFECT_BAN, entries: [BANNED] }],
    params: { wordLists: ["Bans"] },
    replies: [{ pieces: words("A testament to love. She smiled.") }, { pieces: ["Love"], finish: "length" }, { pieces: words(" won.") }],
  });

  expect(chats.map(offeredTools)).toStrictEqual([undefined, undefined, undefined]);
  expect(result.reply).toBe("Love won.");
  expect(result.toolCalls).toBeNull();
});

test("a route that keeps a prefill beside tools keeps them offered on the continuation of a cut reply", async () => {
  const { chats } = await runTurn({
    providerId: "llama-cpp",
    lists: [{ name: "Bans", effect: WORD_EFFECT_BAN, entries: [BANNED] }],
    params: { wordLists: ["Bans"] },
    offersTools: true,
    declaredFeatures: { phraseBan: true, prefillWithTools: "honored" },
    replies: [{ pieces: words("She smiled. A testament to love.") }, { pieces: [" The"], finish: "length" }, { pieces: words(" end.") }],
  });

  expect(chats.map(offeredTools)).toStrictEqual([[DRAW.name], [DRAW.name], [DRAW.name]]);
});

test("an attempt that ends in a tool call passes through as it stands, its call handed back whole", async () => {
  // The listed phrase ends the attempt's text, unsettled until the reply is done: the call settles nothing, so it rides.
  const { result, chats } = await runTurn({
    providerId: "llama-cpp",
    lists: [{ name: "Bans", effect: WORD_EFFECT_BAN, entries: [BANNED] }],
    params: { wordLists: ["Bans"] },
    offersTools: true,
    replies: [{ pieces: words("I draw, a testament to"), toolCalls: [DRAW_CALL], finish: "tool_calls" }],
  });

  expect(chats).toHaveLength(1);
  expect(result.reply).toBe("I draw, a testament to");
  expect(result.toolCalls?.map(({ name, arguments: input }) => ({ name, input }))).toStrictEqual([{ name: DRAW.name, input: DRAW_CALL.arguments }]);
});
