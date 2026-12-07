// @subject packages/server/src/domain/chat/engine/pipeline.ts
// @subject packages/inference/src/plan/role-floor.ts
// SHAPE arranges a chat room's history for the model's role floor, and inference's role-floor step guarantees the floor
// for every caller. On a history SHAPE built the step must change nothing: a system row SHAPE keeps in its legal slot,
// the turn-scoped cue with `clear_at` included, rides as SHAPE sent it. Each case sends a real chat turn on a curated
// model's row, with a system note inside the history and one that ends it, and reads the room's own warning log for the
// step's reshape warning; the provider's replies are the only scripted edge.
import { createCharacterSchema } from "@orb/contracts/character";
import { SETTINGS_ADJUSTED_CODE } from "@orb/contracts/chat";
import type { DeclaredCapability } from "@orb/contracts/inference";
import { builtinProvider, inlineSpeaker, modelIdSchema, WARNING_CODE } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import type { ModelId } from "@orb/kit/ids";
import { finiteReplies, nonEmpty, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { anthropicSse, messageEnd, messageStart, textBlock } from "@orb/testkit/node/helpers";
import { invitePerson, personaRoom, seatPersona } from "../persona-cache-physical.ts";
import { coreProse } from "./core-physical.ts";
import { room as signedGroupRoom } from "./round-cue-replay.fixtures.ts";

const INSIDE_NOTE = "Narrator note: the bell has not rung yet.";
const TAIL_NOTE = "Narrator note: answer in one line.";
const REPLY = "The keeper answers.";
const TRANSCRIPT = [
  { role: "user" as const, content: "We reach the gate at dusk." },
  { role: "assistant" as const, content: "The keeper lifts a lantern." },
  { role: "user" as const, content: "We ask to come in." },
  { role: "assistant" as const, content: "The keeper studies your faces." },
];
/** The depth that puts a note inside the history, before an assistant row. */
const INSIDE_HISTORY = 2;
const CHAT_PATHS = ["/chat/completions", "/messages"] as const;

/** A curated row: a built-in provider and a model its shipped rows state, or a Custom server the row only suggests for. */
interface Row {
  readonly provider: "anthropic" | "deepseek" | "custom-openai";
  readonly model: ModelId;
}

/** The built-in rows whose curated cells decide where SHAPE delivers the note that ends the history. */
const STATED_ROWS: readonly { readonly name: string; readonly row: Row; readonly tail: "system" | "user" }[] = [
  // Slotted, a trailing system row obeyed (TAIL_SYSTEM_MODELS in the curated Anthropic rows).
  { name: "Claude Opus 5.5 on its own API", row: { provider: "anthropic", model: modelIdSchema.parse("claude-opus-5-5") }, tail: "system" },
  // Slotted, but off TAIL_SYSTEM_MODELS: it ignores a trailing system row more often than not, so the row folds.
  { name: "Claude Haiku 5.5 on its own API", row: { provider: "anthropic", model: modelIdSchema.parse("claude-haiku-5-5") }, tail: "user" },
  { name: "Claude Sonnet 5 on its own API", row: { provider: "anthropic", model: modelIdSchema.parse("claude-sonnet-5") }, tail: "user" },
  // The family floor: strict, and no system row anywhere (haiku-4-5 refuses any).
  { name: "Claude Haiku 4.5 on its own API", row: { provider: "anthropic", model: modelIdSchema.parse("claude-haiku-4-5") }, tail: "user" },
  // Merge, system rows anywhere.
  { name: "DeepSeek Flash on its own API", row: { provider: "deepseek", model: modelIdSchema.parse("deepseek-flash") }, tail: "system" },
];

const ROWS: readonly { readonly name: string; readonly row: Row }[] = [
  ...STATED_ROWS,
  // The Gemini compat row takes every row as sent.
  { name: "Gemini through an own OpenAI-compatible server", row: { provider: "custom-openai", model: modelIdSchema.parse("models/gemini-3.1-flash-lite") } },
  // The OpenAI rows take system rows anywhere at the none floor.
  { name: "GPT-5.5 through an own OpenAI-compatible server", row: { provider: "custom-openai", model: modelIdSchema.parse("gpt-5.5") } },
  // An unmeasured own server: every cell is the floor's guess.
  { name: "Claude through an own OpenAI-compatible server", row: { provider: "custom-openai", model: modelIdSchema.parse("claude-sonnet-5-5") } },
];

function hostOf(provider: Exclude<Row["provider"], "custom-openai">): string {
  return new URL(present(builtinProvider(provider)?.baseUrl)).hostname;
}

async function roomOn(row: Row): Promise<ChatRoot> {
  await using construction = new AsyncDisposableStack();
  const nextReply = construction.use(finiteReplies("role floor parity", [REPLY])).take;
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL, row.model],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "No unplanned foreground reply.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const hosts = new Set([hostOf("anthropic"), hostOf("deepseek")]);
  const h = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      transcript: TRANSCRIPT,
      server: {
        secretBoxKey: SECRET_BOX_TEST_KEY,
        networkExecution: {
          resolver: (host): Promise<readonly string[]> =>
            hosts.has(host) ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`unscripted provider address: ${host}`)),
        },
      },
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        const path = new URL(request.url).pathname;
        if (request.method !== "POST" || !CHAT_PATHS.some((chat) => path.endsWith(chat))) {
          return await corpus.execute(request);
        }
        const text = nextReply();
        return path.endsWith("/messages")
          ? anthropicSse([messageStart(row.model, { input: 10 }), ...textBlock(0, text), ...messageEnd({ stopReason: "end_turn" })])
          : coreProse(text);
      },
    }),
  );
  const declared: DeclaredCapability = { kind: "generation", generation: { context: { window: 32_000 } }, server: { detectServer: false } };
  const connection =
    row.provider === "custom-openai"
      ? await h.root.services.connection.create({
          principal: h.owner,
          providerId: row.provider,
          credentialId: null,
          baseUrl: CORPUS_PROVIDER_ENDPOINT,
          model: row.model,
          declared,
        })
      : await h.root.services.connection.create({
          principal: h.owner,
          providerId: row.provider,
          credentialId: (await h.root.services.credentials.add({ principal: h.owner, provider: row.provider, key: "controlled-parity-key" })).id,
          baseUrl: null,
          model: row.model,
          declared,
        });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  construction.move();
  return h;
}

/** The reshape warnings the room logged for its turns. */
async function reshapes(h: ChatRoot): Promise<number> {
  const events = await h.root.services.chat.replayChatEvents({ principal: h.owner, chatId: h.chatId });
  return events.filter(
    ({ event }) => event.type === "warning" && event.code === SETTINGS_ADJUSTED_CODE && event.adjustment === WARNING_CODE.historyReshapedForRoleFloor,
  ).length;
}

/** The bodies of the chat requests the provider received. */
async function chatBodies(h: ChatRoot): Promise<readonly string[]> {
  const requests = h.requests.filter((request) => request.method === "POST" && CHAT_PATHS.some((chat) => new URL(request.url).pathname.endsWith(chat)));
  return await Promise.all(requests.map(async (request) => await request.clone().text()));
}

/** The role of the provider row that carries `text`. */
function roleCarrying(body: string, text: string): unknown {
  const parsed: unknown = JSON.parse(body);
  const rows = isPlainObject(parsed) ? parsed["messages"] : undefined;
  const carrying: unknown = Array.isArray(rows) ? rows.find((entry: unknown) => JSON.stringify(entry).includes(text)) : undefined;
  return isPlainObject(carrying) ? carrying["role"] : undefined;
}

/** One chat turn with a note inside the history and one that ends it: the body the provider received. */
async function noteTurn(h: ChatRoot): Promise<string> {
  for (const [depth, content] of [
    [INSIDE_HISTORY, INSIDE_NOTE],
    [0, TAIL_NOTE],
  ] as const) {
    await h.root.services.chat.setChatInjection({ principal: h.owner, chatId: h.chatId, position: "in_chat", depth, role: "system", content });
  }
  const outcome = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "We wait." });
  expect(outcome.aborted).toBe(false);
  const [body] = nonEmpty(await chatBodies(h));
  return body;
}

test.for(ROWS)("$name: a history SHAPE built meets the floor, so the step changes nothing", async ({ row }) => {
  await using h = await roomOn(row);
  const body = await noteTurn(h);
  // The control: the turn reached the provider with both notes, so the log was read after a turn that sent them.
  expect(body).toContain(INSIDE_NOTE);
  expect(body).toContain(TAIL_NOTE);
  expect(await reshapes(h)).toBe(0);
});

test.for(STATED_ROWS)("$name: the note that ends the history rides as the curated row says", async ({ row, tail }) => {
  await using h = await roomOn(row);
  expect(roleCarrying(await noteTurn(h), TAIL_NOTE)).toBe(tail);
  expect(await reshapes(h)).toBe(0);
});

test("the turn-scoped cue SHAPE delivers in its slot with clear_at rides unchanged through the step", async () => {
  await using fixture = await signedGroupRoom();
  const { h } = fixture;

  expect((await fixture.round("conversation")).aborted).toBe(false);

  const [first] = nonEmpty(await fixture.inputs());
  expect(first.at(-1)).toMatchObject({ role: "system", ["clear_at"]: "next_user_message" });
  expect(await reshapes(h)).toBe(0);
});

test("two players posting back to back reach a strict model as one attributed user row, and the step adds nothing", async () => {
  // A manual room schedules no reply to a send, so the two posts sit adjacent until the host asks the character.
  await using h = await personaRoom([REPLY], {
    characters: [createCharacterSchema.parse({ handle: "keeper", name: "Keeper", description: "Keeps the gate." })],
    group: { policy: "manual", output: "per-speaker" },
    multiHuman: true,
  });
  const bob = await invitePerson(h);
  await seatPersona(h, h.owner, "Alice", "ALICE-DESC");
  await seatPersona(h, bob, "Bob", "BOB-DESC");
  for (const [principal, content] of [
    [h.owner, "We knock twice."],
    [bob, "I wave the lantern."],
  ] as const) {
    expect((await h.root.services.chat.send({ principal, chatId: h.chatId, content })).aborted).toBe(false);
  }
  const keeper = present(h.characters[0]);
  expect((await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId, speakerCharacterId: keeper.id })).aborted).toBe(false);

  const [body] = nonEmpty(await chatBodies(h));
  const parsed: unknown = JSON.parse(body);
  const rows: unknown = isPlainObject(parsed) ? parsed["messages"] : undefined;
  const messages = Array.isArray(rows) ? rows.filter(isPlainObject) : [];
  const roles = messages.map((message) => message["role"]);
  expect(nonEmpty(roles).every((role, index) => index === 0 || role !== roles[index - 1])).toBe(true);
  const players = messages.find((message) => JSON.stringify(message).includes("I wave the lantern."));
  expect(JSON.stringify(players)).toContain(JSON.stringify(inlineSpeaker("Alice", "We knock twice.")).slice(1, -1));
  expect(JSON.stringify(players)).toContain(JSON.stringify(inlineSpeaker("Bob", "I wave the lantern.")).slice(1, -1));
  expect(await reshapes(h)).toBe(0);
});
