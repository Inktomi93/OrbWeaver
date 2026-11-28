// @subject packages/server/src/domain/chat/assembly/context.ts
// @subject packages/server/src/domain/chat/assembly/macros.ts
// A card's `{{expr::…}}` runs during prompt assembly, so a downloaded card can carry a runaway expression into every
// turn. The turn's assembly spends one CEL meter: a runaway expression reaches the model as a refused macro (empty),
// a backtracking-shaped match as its answer, and an embedded book's entries, each its own render, share that one
// meter instead of each bringing a fresh budget.

import { createCharacterSchema } from "@orb/contracts/character";
import { createBookSchema, createEntrySchema } from "@orb/contracts/world-info";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";

const CARD_LIST = `"${"a".repeat(200)}".split("")`;
const TRIPLE = `{{expr::cel.bind(l, ${CARD_LIST}, l.map(a, l.map(b, l.map(c, a+b+c))).size())}}`;
// Two deep over 350 elements: about two thirds of one meter, so a second one on the same assembly is past the limit.
const DOUBLE = `{{expr::cel.bind(l, "${"a".repeat(350)}".split(""), l.map(a, l.map(b, a+b)).size())}}`;
const BACKTRACKING = '{{expr::"aaaaaaaaaaaaaaaaaaaaaaaaaaaaa!".matches("^(a+)+$")}}';
const BOOK_ENTRIES = 4;

async function room(description: string): ReturnType<typeof createChatRoot> {
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "A reply.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  return await createChatRoot({
    memoryEnabled: false,
    characters: [createCharacterSchema.parse({ handle: "aria", name: "Aria", description })],
    providerFetch: (input, init) => physical.execute(new Request(input, init)),
  });
}

/** The body of the turn's one generation request: what the model receives. */
async function sentPrompt(h: Awaited<ReturnType<typeof room>>): Promise<string> {
  const outcome = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "hello" });
  expect(outcome.aborted).toBe(false);
  const generation = h.requests.filter((request) => request.method === "POST" && new URL(request.url).pathname.endsWith("/chat/completions"));
  expect(generation).toHaveLength(1);
  return (await generation[0]?.text()) ?? "";
}

test("a card description's runaway expression reaches the model as a refused macro, and its backtracking match as its answer", async () => {
  await using h = await room(`REGEX=<${BACKTRACKING}> NEST=<${TRIPLE}>`);
  const prompt = await sentPrompt(h);
  expect(prompt).toContain("REGEX=<false>");
  expect(prompt).toContain("NEST=<>");
  expect(prompt).not.toContain("NEST=<200>");
});

test("an attached book's entries share the assembly's one meter", async () => {
  await using h = await room("A plain card.");
  const book = await h.root.services.worldInfo.createBook({ principal: h.owner, input: createBookSchema.parse({ name: "Costly lore" }) });
  for (let entry = 0; entry < BOOK_ENTRIES; entry += 1) {
    await h.root.services.worldInfo.createEntry({
      principal: h.owner,
      bookId: book.id,
      input: createEntrySchema.parse({ title: `Entry ${String(entry)}`, content: `LORE${String(entry)}=<${DOUBLE}>` }),
    });
  }
  await h.root.services.worldInfo.attachToChat({ principal: h.owner, chatId: h.chatId, bookId: book.id });
  const prompt = await sentPrompt(h);
  const rendered = prompt.match(/LORE\d=<350>/g) ?? [];
  const refused = prompt.match(/LORE\d=<>/g) ?? [];
  expect(rendered).toHaveLength(1);
  expect(refused).toHaveLength(BOOK_ENTRIES - 1);
});
