// @subject packages/contracts/src/inference/capability/reads.ts
// @subject packages/server/src/domain/chat/assembly/shape.ts
// A turn cell no tier measured is the floor's guess, and a guess never blocks what the user asked for: the server is the
// judge. An own server nobody measured still continues a trailing assistant row, keeps a system row that ends the
// history, and keeps a system row inside it. Each case runs the same room on a row that states the cell false as its
// control, so the delivery is the guess's doing and not the level's.
import type { DeclaredCapability, EstimableTurn } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { isPlainObject } from "@orb/kit/guards";
import type { JsonValue } from "@orb/kit/json";
import type { MessageRole } from "@orb/kit/message-role";
import { makePromptConfig, nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL } from "@orb/testkit/node/composed";
import { textRoom, wireOf } from "../scenario-physical.ts";

const NOTE = "Narrator note: the bell has not rung yet.";
const TAIL_OPEN = "The keeper's hand stops halfway to the bell.";
const TRANSCRIPT = [
  { role: "user" as const, content: "We reach the gate at dusk." },
  { role: "assistant" as const, content: "The keeper lifts a lantern." },
  { role: "user" as const, content: "We ask to come in." },
  { role: "assistant" as const, content: "The keeper studies your faces." },
];

type Cell = Exclude<EstimableTurn, "roleHandlingFloor">;

interface WireRow {
  readonly role: unknown;
  readonly text: string;
  readonly prefix: unknown;
}

/** A room under a preset that keeps system rows where they are authored, bound to an own server; `stated` names the
 *  one turn cell the row states (false unless `value` says otherwise), or none for the floor's guesses. */
async function room(stated: Cell | null, value = false): Promise<ChatRoot> {
  await using construction = new AsyncDisposableStack();
  const h = construction.use(
    await textRoom(["The keeper answers."], {
      promptConfig: makePromptConfig({ params: { ...DEFAULT_PROMPT_CONFIG.params, advanced: { roleHandling: "none" } } }),
      transcript: TRANSCRIPT,
    }),
  );
  const declared: DeclaredCapability = {
    kind: "generation",
    generation: { context: { window: 32_000 }, ...(stated === null ? {} : { turns: { [stated]: value } }) },
    server: { detectServer: false },
    routes: [
      { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { prefill: "prefix-flag" } },
      { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { prefill: "prefix-flag" } },
    ],
  };
  const row = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared,
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: row.id });
  construction.move();
  return h;
}

async function inject(h: ChatRoot, depth: number, role: MessageRole, content: string): Promise<void> {
  await h.root.services.chat.setChatInjection({ principal: h.owner, chatId: h.chatId, position: "in_chat", depth, role, content });
}

function rowsOf(body: JsonValue): readonly WireRow[] {
  const messages = isPlainObject(body) ? body["messages"] : undefined;
  if (!Array.isArray(messages)) {
    throw new Error("the provider received no chat request");
  }
  return messages.map((row: JsonValue): WireRow => {
    if (!isPlainObject(row)) {
      throw new Error("a wire row is not an object");
    }
    return { role: row["role"], text: JSON.stringify(row["content"]), prefix: row["prefix"] };
  });
}

async function sentRows(h: ChatRoot): Promise<readonly WireRow[]> {
  const { newest } = await wireOf(h, () => h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "We wait." }));
  return rowsOf(newest);
}

/** The roles of the rows that carry `NOTE`. */
function noteRoles(rows: readonly WireRow[]): readonly unknown[] {
  return rows.filter((row) => row.text.includes(NOTE)).map((row) => row.role);
}

test("a guessed prefill cell still continues a trailing assistant row, and a stated no does not", async () => {
  await using guessed = await room(null);
  await inject(guessed, 0, "assistant", TAIL_OPEN);
  const last = (await sentRows(guessed)).at(-1);
  expect(last).toMatchObject({ role: "assistant", prefix: true });
  expect(last?.text).toContain(TAIL_OPEN);

  await using refused = await room("assistantPrefill");
  await inject(refused, 0, "assistant", TAIL_OPEN);
  const rows = await sentRows(refused);
  expect(nonEmpty(rows).some((row) => row.prefix === true)).toBe(false);
  // The control's row still rides; only the continue stamp is withheld.
  expect(rows.some((row) => row.text.includes(TAIL_OPEN))).toBe(true);

  // A stated yes continues the same row, so the stamp is the cell's answer and not the guess alone.
  await using accepted = await room("assistantPrefill", true);
  await inject(accepted, 0, "assistant", TAIL_OPEN);
  expect((await sentRows(accepted)).at(-1)).toMatchObject({ role: "assistant", prefix: true });
});

test("a guessed mid-conversation cell keeps a system row that ends the history, and a stated no folds it", async () => {
  await using guessed = await room(null);
  await inject(guessed, 0, "system", NOTE);
  expect(noteRoles(await sentRows(guessed))).toEqual(["system"]);

  await using refused = await room("midConversationSystem");
  await inject(refused, 0, "system", NOTE);
  expect(noteRoles(await sentRows(refused))).toEqual(["user"]);
});

test("a guessed history-system cell keeps a system row inside the history, and a stated no folds it", async () => {
  await using guessed = await room(null);
  await inject(guessed, 2, "system", NOTE);
  expect(noteRoles(await sentRows(guessed))).toEqual(["system"]);

  await using refused = await room("historySystemRows");
  await inject(refused, 2, "system", NOTE);
  expect(noteRoles(await sentRows(refused))).toEqual(["user"]);
});
