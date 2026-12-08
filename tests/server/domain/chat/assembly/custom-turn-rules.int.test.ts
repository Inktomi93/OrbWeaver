// @subject packages/inference/src/capability/floor.ts
// @subject packages/contracts/src/inference/capability/reads.ts
// A Custom connection states its own turn rules. A shipped row for the model (a Claude family row, a Gemini compat row)
// describes the vendor's own API, and a proxy may handle that model's turns differently, so on an own server the row
// only suggests: what the user declares wins, and a cell nobody declared holds the floor's guess. Each case runs the
// real chat send on a `custom-openai` connection, so the turn runs the chat engine and SHAPE (`turnsLevelFor` reads the
// cells there) before `runChatTurn`, and reads the roles the provider received.
import type { DeclaredCapability, UserRoleHandling } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, modelIdSchema } from "@orb/contracts/inference";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { isPlainObject } from "@orb/kit/guards";
import type { ModelId } from "@orb/kit/ids";
import type { JsonValue } from "@orb/kit/json";
import { finiteReplies, makePromptConfig } from "@orb/testkit/iso";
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
} from "@orb/testkit/node/composed";
import { wireOf } from "../scenario-physical.ts";

const NOTE = "Narrator note: the bell has not rung yet.";
const TRANSCRIPT = [
  { role: "user" as const, content: "We reach the gate at dusk." },
  { role: "assistant" as const, content: "The keeper lifts a lantern." },
  { role: "user" as const, content: "We ask to come in." },
  { role: "assistant" as const, content: "The keeper studies your faces." },
];
/** The depth that puts an injected row inside the history, before an assistant row. */
const INSIDE_HISTORY = 2;

/** A Claude id: a shipped family row states the strict floor and no system row mid-conversation for it, whichever
 *  provider serves it. */
const CLAUDE_MODEL = modelIdSchema.parse("claude-sonnet-5-5");
/** A Gemini id the compat layer takes every row for, through a user's own server pointed at it. */
const GEMINI_MODEL = modelIdSchema.parse("models/gemini-3.1-flash-lite");

async function room(
  model: ModelId,
  turns: NonNullable<NonNullable<DeclaredCapability["generation"]>["turns"]> | null,
  knob?: UserRoleHandling,
): Promise<ChatRoot> {
  await using construction = new AsyncDisposableStack();
  // The corpus provider answers only the ids it lists, so the room lists the model under test beside its own.
  const nextReply = construction.use(finiteReplies("custom turn rules", ["The keeper answers."])).take;
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL, model],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused finite reply fallback",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => ({ text: nextReply(), toolCalls: [], usage: { promptTokens: 4, completionTokens: 2 } }),
  });
  const h = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      providerFetch: provider.execute,
      promptConfig: makePromptConfig({ params: { ...DEFAULT_PROMPT_CONFIG.params, advanced: knob === undefined ? {} : { roleHandling: knob } } }),
      transcript: TRANSCRIPT,
    }),
  );
  const declared: DeclaredCapability = {
    kind: "generation",
    generation: { context: { window: 32_000 }, ...(turns === null ? {} : { turns }) },
    server: { detectServer: false },
  };
  const row = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model,
    declared,
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: row.id });
  construction.move();
  return h;
}

function rowsOf(body: JsonValue): readonly { readonly role: unknown; readonly text: string }[] {
  const messages = isPlainObject(body) ? body["messages"] : undefined;
  if (!Array.isArray(messages)) {
    throw new Error("the provider received no chat request");
  }
  return messages.map((row: JsonValue) => {
    if (!isPlainObject(row)) {
      throw new Error("a wire row is not an object");
    }
    return { role: row["role"], text: JSON.stringify(row["content"]) };
  });
}

/** The roles of the rows that carry the note after one send with the note injected inside the history. */
async function noteRoles(h: ChatRoot): Promise<readonly unknown[]> {
  await h.root.services.chat.setChatInjection({
    principal: h.owner,
    chatId: h.chatId,
    position: "in_chat",
    depth: INSIDE_HISTORY,
    role: "system",
    content: NOTE,
  });
  const { newest } = await wireOf(h, () => h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "We wait." }));
  return rowsOf(newest)
    .filter((row) => row.text.includes(NOTE))
    .map((row) => row.role);
}

test("a Claude id on a Custom connection holds the floor's guess until its turn rules are declared", async () => {
  // The family row says strict and no system row inside the history. It describes Anthropic's API, not this server.
  await using unstated = await room(CLAUDE_MODEL, null, "none");
  expect(await noteRoles(unstated)).toEqual(["system"]);
});

test("a Custom connection that states none and system rows inside the history delivers one unfolded, over the family row", async () => {
  // With no message handling chosen and nothing declared, the row runs the floor's strict guess and folds the note.
  await using unstated = await room(CLAUDE_MODEL, null);
  expect(await noteRoles(unstated)).toEqual(["user"]);
  await using stated = await room(CLAUDE_MODEL, { roleHandlingFloor: "none", midConversationSystem: true, historySystemRows: true });
  expect(await noteRoles(stated)).toEqual(["system"]);
});

test("a stated no beats a shipped row that says yes", async () => {
  // The Gemini compat row takes every row as sent; the connection states its own server does not.
  await using shipped = await room(GEMINI_MODEL, null, "none");
  expect(await noteRoles(shipped)).toEqual(["system"]);
  await using stated = await room(GEMINI_MODEL, { historySystemRows: false }, "none");
  expect(await noteRoles(stated)).toEqual(["user"]);
});

test("the preset's message handling stays a choice at or above the stated floor", async () => {
  await using held = await room(CLAUDE_MODEL, { roleHandlingFloor: "semi-strict" }, "none");
  expect(await noteRoles(held)).toEqual(["user"]);
});
