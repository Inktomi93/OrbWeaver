// @subject packages/server/src/domain/chat/verbs/turn.ts
// @subject packages/server/src/domain/chat/verbs/read.ts
// @subject packages/server/src/domain/chat/verbs/read-inherited-chat-books.ts
// A held pin's book feeds the room's lore pool: read from the provider request, the assembly trace, the host
// preview and the inherited rack, each through the production door.
import { createCharacterSchema } from "@orb/contracts/character";
import { createPersonaSchema } from "@orb/contracts/persona";
import type { CreateEntryInput, UpdateEntryInput } from "@orb/contracts/world-info";
import { createBookSchema, createEntrySchema, updateEntrySchema } from "@orb/contracts/world-info";
import type { PersonaId, WorldBookId, WorldEntryId } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import { connectDevice } from "@orb/testkit/node/composed";
import { CHAT_OP_CODES } from "#server/domain/chat/contract/errors.ts";
import {
  attachPersonaLore,
  inputSystemBlocks,
  invitePerson,
  personaAutoTurn,
  personaRoom,
  seatPersona,
  withoutCacheDirective,
} from "../persona-cache-physical.ts";
import { MESSAGES_PATH, quietOf, textRoom, wireOf, wireText } from "../scenario-physical.ts";

const PINNED_LORE = "{{user}} keeps the ledger";
const PINNED_RENDERED = "Ledgerkeeper keeps the ledger";
const SEAT_LORE = "SEAT-PERSONA-LORE";
const PIN_TITLE = "Pin probe";
const REPLIES = Array.from({ length: 4 }, (_, i) => `reply ${i + 1}`);

type Principal = ChatRoot["owner"];

async function pinLore(
  h: ChatRoot,
  principal: Principal,
  personaId: PersonaId,
  entryFields: Pick<CreateEntryInput, "content"> & Pick<UpdateEntryInput, "keys" | "priority">,
): Promise<{ readonly bookId: WorldBookId; readonly entryId: WorldEntryId }> {
  const book = await h.root.services.worldInfo.createBook({ principal, input: createBookSchema.parse({ name: "Pin book" }) });
  const { keys, priority, ...created } = entryFields;
  const entry = await h.root.services.worldInfo.createEntry({
    principal,
    bookId: book.id,
    input: createEntrySchema.parse({ title: PIN_TITLE, ...created }),
  });
  if (keys !== undefined || priority !== undefined) {
    await h.root.services.worldInfo.updateEntry({ principal, entryId: entry.id, input: updateEntrySchema.parse({ keys, priority }) });
  }
  await h.root.services.worldInfo.attachToPersona({ principal, personaId, bookId: book.id });
  return { bookId: book.id, entryId: entry.id };
}

async function pin(h: ChatRoot, personaId: PersonaId | null): Promise<void> {
  await h.root.services.chat.setChatAnchorPersona({ principal: h.owner, chatId: h.chatId, personaId });
}

/** Bob's persona is pinned and carries a book; Bob then walks out and the pin holds. */
async function heldPinRoom(h: ChatRoot): Promise<{ readonly bob: Principal; readonly pinned: PersonaId }> {
  const bob = await invitePerson(h);
  const persona = await seatPersona(h, bob, "Ledgerkeeper", "The persona the room is pinned to.");
  await pinLore(h, bob, persona.id, { content: PINNED_LORE });
  await pin(h, persona.id);
  await h.root.services.chat.selfLeave({ principal: bob, chatId: h.chatId });
  return { bob, pinned: persona.id };
}

async function send(h: ChatRoot, principal: Principal = h.owner, content = "Go on.", chatId = h.chatId): Promise<void> {
  expect((await h.root.services.chat.send({ principal, chatId, content })).aborted).toBe(false);
}

/** A member's send generates only while the host is online; otherwise the turn defers. */
async function hostOnline(h: ChatRoot): Promise<Disposable> {
  const online = new AbortController();
  await connectDevice(h.root, h.owner.userId, online.signal);
  return { [Symbol.dispose]: (): void => online.abort() };
}

/** Every string of the newest request the act itself sent. */
async function newestWire(h: ChatRoot, act: () => Promise<unknown>): Promise<string> {
  const { newest } = await wireOf(h, act);
  return wireText(newest);
}

async function previewOf(h: ChatRoot, chatId = h.chatId): Promise<{ readonly text: string; readonly activated: readonly string[] }> {
  const { prompt, trace } = await h.root.services.chat.previewAssembly({ signal: new AbortController().signal, principal: h.owner, chatId });
  return { text: `${prompt.static}\n${prompt.dynamic}`, activated: trace.worldInfoActivated.map(({ title }) => title) };
}

async function inheritedPersonaBooks(h: ChatRoot, principal: Principal = h.owner): Promise<readonly (string | null | undefined)[]> {
  const books = await h.root.services.worldInfo.listForChat({ principal, chatId: h.chatId, includeInherited: true });
  return books.filter((book) => book.inherited?.source === "persona").map((book) => book.inherited?.name);
}

test("the pin's book feeds a turn whose speaker is another persona, in the wire, the trace, the preview and the rack", async () => {
  await using h = await textRoom(REPLIES.slice(0, 1));
  const pinned = await seatPersona(h, h.owner, "Ledgerkeeper", "The pinned persona.");
  await pinLore(h, h.owner, pinned.id, { content: PINNED_LORE });
  await pin(h, pinned.id);
  const speaking = await seatPersona(h, h.owner, "Wanderer", "The persona speaking now.");
  await attachPersonaLore(h, h.owner, speaking.id, SEAT_LORE);

  const preview = await previewOf(h);
  expect(preview.text).toContain(PINNED_RENDERED);
  expect(preview.activated).toContain(PIN_TITLE);
  expect(await inheritedPersonaBooks(h)).toEqual(expect.arrayContaining(["Ledgerkeeper", "Wanderer"]));

  const wire = await newestWire(h, () => send(h));
  expect(wire).toContain(PINNED_RENDERED);
  expect(wire).toContain(SEAT_LORE);
});

test("a pin whose owner left keeps its book for the host and a member, and a member's rack and preview stay closed", async () => {
  await using h = await textRoom(REPLIES.slice(0, 2));
  const carol = await invitePerson(h);
  await heldPinRoom(h);
  using _online = await hostOnline(h);

  expect(await newestWire(h, () => send(h))).toContain(PINNED_RENDERED);
  const { bodies: memberTurn } = await wireOf(h, () => send(h, carol));
  expect(memberTurn).toHaveLength(1);
  expect(wireText(memberTurn[0])).toContain(PINNED_RENDERED);
  expect((await previewOf(h)).text).toContain(PINNED_RENDERED);
  expect(await inheritedPersonaBooks(h)).toEqual(["Ledgerkeeper"]);

  expect(await inheritedPersonaBooks(h, carol)).toEqual([]);
  await expect(h.root.services.chat.previewAssembly({ signal: new AbortController().signal, principal: carol, chatId: h.chatId })).rejects.toMatchObject({
    code: CHAT_OP_CODES.notHost,
  });
});

test("a pin whose owner is disabled keeps its book, while a disabled seat's unpinned book drops", async () => {
  await using h = await textRoom([]);
  const bob = await invitePerson(h);
  const dave = await invitePerson(h);
  const pinned = await seatPersona(h, bob, "Ledgerkeeper", "The persona the room is pinned to.");
  await pinLore(h, bob, pinned.id, { content: PINNED_LORE });
  await pin(h, pinned.id);
  const seated = await seatPersona(h, dave, "Bystander", "An unpinned seat.");
  await attachPersonaLore(h, dave, seated.id, SEAT_LORE);

  await h.root.services.admin.setEnabled({ principal: h.owner, userId: bob.userId, enabled: false });
  await h.root.services.admin.setEnabled({ principal: h.owner, userId: dave.userId, enabled: false });
  const { text } = await previewOf(h);
  expect(text).toContain(PINNED_RENDERED);
  expect(text).not.toContain(SEAT_LORE);
});

test("a pin seated as the speaker contributes each entry once", async () => {
  await using h = await textRoom(REPLIES.slice(0, 1));
  const persona = await seatPersona(h, h.owner, "Ledgerkeeper", "Pinned and seated.");
  await pinLore(h, h.owner, persona.id, { content: PINNED_LORE });
  await pin(h, persona.id);

  expect((await previewOf(h)).activated.filter((title) => title === PIN_TITLE)).toHaveLength(1);
  expect((await newestWire(h, () => send(h))).split(PINNED_RENDERED)).toHaveLength(2);
});

test("no pin adds nothing: an unseated persona's book stays out, and a re-pin moves the book in and out", async () => {
  await using h = await textRoom(REPLIES.slice(0, 1));
  const shelved = await seatPersona(h, h.owner, "Ledgerkeeper", "Not played, not pinned.");
  await pinLore(h, h.owner, shelved.id, { content: PINNED_LORE });
  await seatPersona(h, h.owner, "Wanderer", "The persona speaking now.");
  await pin(h, null);
  expect((await previewOf(h)).activated).toEqual([]);

  await pin(h, shelved.id);
  expect((await previewOf(h)).activated).toEqual([PIN_TITLE]);
  await pin(h, null);
  expect((await previewOf(h)).activated).toEqual([]);
  expect(await newestWire(h, () => send(h))).not.toContain(PINNED_RENDERED);
});

test("a pin with no book adds nothing to the pool", async () => {
  await using h = await textRoom([]);
  const bookless = await seatPersona(h, h.owner, "Ledgerkeeper", "A pin with no book.");
  await pin(h, bookless.id);
  const speaking = await seatPersona(h, h.owner, "Wanderer", "The persona speaking now.");
  await attachPersonaLore(h, h.owner, speaking.id, SEAT_LORE);
  const { activated } = await previewOf(h);
  await pin(h, null);
  expect((await previewOf(h)).activated).toEqual(activated);
  expect(await inheritedPersonaBooks(h)).toEqual(["Wanderer"]);
});

test("a disabled entry, a detached book and a deleted book each leave the held pin's pool", async () => {
  await using h = await textRoom([]);
  const { bob, pinned } = await heldPinRoom(h);
  const kept = await pinLore(h, bob, pinned, { content: "SECOND-PIN-ENTRY" });
  const third = await pinLore(h, bob, pinned, { content: "THIRD-PIN-ENTRY" });
  expect((await previewOf(h)).text).toContain("SECOND-PIN-ENTRY");

  await h.root.services.worldInfo.updateEntry({ principal: bob, entryId: kept.entryId, input: updateEntrySchema.parse({ enabled: false }) });
  expect((await previewOf(h)).text).not.toContain("SECOND-PIN-ENTRY");

  await h.root.services.worldInfo.detachFromPersona({ principal: bob, personaId: pinned, bookId: third.bookId });
  expect((await previewOf(h)).text).not.toContain("THIRD-PIN-ENTRY");

  await h.root.services.worldInfo.attachToPersona({ principal: bob, personaId: pinned, bookId: third.bookId });
  expect((await previewOf(h)).text).toContain("THIRD-PIN-ENTRY");
  await h.root.services.worldInfo.removeBook({ principal: bob, bookId: third.bookId });
  const { text } = await previewOf(h);
  expect(text).not.toContain("THIRD-PIN-ENTRY");
  expect(text).toContain(PINNED_RENDERED);
});

test("deleting the pinned persona clears the pin and its book together", async () => {
  await using h = await textRoom([]);
  const { bob, pinned } = await heldPinRoom(h);
  await h.root.services.persona.create({ principal: bob, input: createPersonaSchema.parse({ name: "Spare", description: "Keeps the delete legal." }) });
  expect((await previewOf(h)).text).toContain(PINNED_RENDERED);
  await h.root.services.persona.remove({ principal: bob, personaId: pinned });
  expect((await previewOf(h)).text).not.toContain(PINNED_RENDERED);
});

test("the host's member-lore switch governs a member's pin as it governs a member's seat, and never the host's own pin", async () => {
  await using h = await textRoom(REPLIES.slice(0, 1));
  await heldPinRoom(h);
  await h.root.services.chat.setMemberPersonaLore({ principal: h.owner, chatId: h.chatId, enabled: false });
  expect((await previewOf(h)).activated).toEqual([]);
  expect(await inheritedPersonaBooks(h)).toEqual([]);
  expect(await newestWire(h, () => send(h))).not.toContain(PINNED_RENDERED);

  await h.root.services.chat.setMemberPersonaLore({ principal: h.owner, chatId: h.chatId, enabled: true });
  expect((await previewOf(h)).activated).toEqual([PIN_TITLE]);

  await pin(h, null);
  const own = await seatPersona(h, h.owner, "Own Pin", "The host's pin.");
  await pinLore(h, h.owner, own.id, { content: "HOST-PIN-LORE" });
  await pin(h, own.id);
  await seatPersona(h, h.owner, "Wanderer", "The persona speaking now.");
  await h.root.services.chat.setMemberPersonaLore({ principal: h.owner, chatId: h.chatId, enabled: false });
  expect((await previewOf(h)).text).toContain("HOST-PIN-LORE");
});

test("a held pin keeps the card identity while the voice and people rows leave with its owner", async () => {
  const characters = [createCharacterSchema.parse({ handle: "aria", name: "Aria", description: "{{user}} is my brother" })];
  await using h = await personaRoom([], { characters, group: { output: "per-speaker", policy: "list" } });
  await seatPersona(h, h.owner, "Host voice", "The host's own voice.");
  const { pinned } = await heldPinRoom(h);

  const chat = await h.root.services.chat.getChat({ principal: h.owner, chatId: h.chatId });
  expect(chat.anchorState).toBe("held");
  expect(chat.anchorPersonaId).toBe(pinned);
  const [characterId] = chat.participants.flatMap((seat) => (seat.characterId === null ? [] : [seat.characterId]));
  if (characterId === undefined) {
    throw new Error("the room seated no character");
  }
  const card = await h.root.services.chat.getMemberCard({ principal: h.owner, chatId: h.chatId, characterId, timeZone: UTC_TIME_ZONE });
  expect(card.description).toBe("Ledgerkeeper is my brother");

  const { budget } = await h.root.services.chat.previewAssembly({ signal: new AbortController().signal, principal: h.owner, chatId: h.chatId });
  const rows = budget.sections.find((section) => section.sectionId === "persona")?.rows.map((row) => row.label) ?? [];
  expect(rows[0]).toContain("Host voice");
  expect(nonEmpty(rows).filter((label) => label.includes("Ledgerkeeper"))).toEqual([]);
});

test("group rounds, a forced turn and an automation turn carry the held pin's book", async () => {
  const characters = [
    createCharacterSchema.parse({ handle: "aria", name: "Aria", description: "Aria is a warden of the ford." }),
    createCharacterSchema.parse({ handle: "kai", name: "Kai", description: "Kai is a wandering bard." }),
  ];
  await using h = await textRoom(REPLIES.slice(0, 4), { characters, group: { output: "per-speaker", policy: "list" } });
  await heldPinRoom(h);

  const { bodies: groupRounds } = await wireOf(h, () => send(h));
  expect(groupRounds.length).toBeGreaterThan(1);
  expect(nonEmpty(groupRounds).filter((body) => !wireText(body).includes(PINNED_RENDERED))).toEqual([]);

  const [aria] = await h.root.services.chat
    .getChat({ principal: h.owner, chatId: h.chatId })
    .then((chat) => chat.participants.flatMap((seat) => (seat.characterId === null ? [] : [seat.characterId])));
  if (aria === undefined) {
    throw new Error("the room seated no character");
  }
  expect(await newestWire(h, () => h.root.services.chat.forceCharacterTurn({ principal: h.owner, chatId: h.chatId, characterId: aria }))).toContain(
    PINNED_RENDERED,
  );
  expect(await newestWire(h, () => personaAutoTurn(h))).toContain(PINNED_RENDERED);
});

test("a fork carries the pin and so its book", async () => {
  await using h = await textRoom(REPLIES.slice(0, 2));
  await heldPinRoom(h);
  await send(h);
  const fork = await h.root.services.chat.forkChat({ principal: h.owner, chatId: h.chatId });
  expect((await previewOf(h, fork.chat.id)).text).toContain(PINNED_RENDERED);
  expect(await newestWire(h, () => send(h, h.owner, "Go on in the fork.", fork.chat.id))).toContain(PINNED_RENDERED);
});

test("a keyword entry in the pin's book fires only on a scan hit", async () => {
  await using h = await textRoom(REPLIES.slice(0, 2));
  const pinned = await seatPersona(h, h.owner, "Ledgerkeeper", "The pinned persona.");
  await pinLore(h, h.owner, pinned.id, { content: "KEYED-PIN-ENTRY", keys: ["lantern"] });
  await pin(h, pinned.id);
  await seatPersona(h, h.owner, "Wanderer", "The persona speaking now.");

  expect(await newestWire(h, () => send(h, h.owner, "Nothing to see."))).not.toContain("KEYED-PIN-ENTRY");
  expect(await newestWire(h, () => send(h, h.owner, "Light the lantern."))).toContain("KEYED-PIN-ENTRY");
});

test("a held pin keeps the system blocks identical across senders; a re-pin is one change, then stable", async () => {
  await using h = await personaRoom(REPLIES.slice(0, 4), { group: { output: "per-speaker", policy: "list" } });
  const carol = await invitePerson(h);
  await heldPinRoom(h);
  const hostPersona = await seatPersona(h, h.owner, "Wanderer", "The host's seat.");
  using _online = await hostOnline(h);

  const { bodies } = await wireOf(
    h,
    async () => {
      await send(h);
      await send(h, carol, "Carol speaks.");
      await pin(h, hostPersona.id);
      await send(h);
      await send(h, carol, "Carol speaks again.");
    },
    MESSAGES_PATH,
  );
  expect(bodies).toHaveLength(4);
  const [first, second, third, fourth] = bodies.map((body) => JSON.stringify(inputSystemBlocks(body).map(withoutCacheDirective)));
  expect(first).toContain(PINNED_RENDERED);
  expect(second).toBe(first);
  expect(third).not.toContain(PINNED_RENDERED);
  expect(fourth).toBe(third);
});

async function memberSendDrained(h: ChatRoot, between: () => Promise<void>): Promise<string> {
  const carol = await invitePerson(h);
  await heldPinRoom(h);
  await quietOf(h, () => h.root.services.chat.send({ principal: carol, chatId: h.chatId, content: "An owed reply." }));
  await between();
  return await newestWire(h, async () => {
    using _online = await hostOnline(h);
    const replied = async (): Promise<boolean> =>
      (await h.root.services.chat.listMessages({ principal: h.owner, chatId: h.chatId })).messages.some(({ role }) => role === "assistant");
    await expect.poll(replied, { timeout: 15_000 }).toBe(true);
    await h.root.settleBackground();
  });
}

test("a deferred drain carries the held pin's book", async () => {
  await using h = await textRoom(REPLIES.slice(0, 1), { group: { policy: "list", output: "per-speaker" } });
  expect(await memberSendDrained(h, () => Promise.resolve())).toContain(PINNED_RENDERED);
});

test("a deferred drain reads the pin at drain time, so a pin cleared while it waited sends no book", async () => {
  await using h = await textRoom(REPLIES.slice(0, 1), { group: { policy: "list", output: "per-speaker" } });
  expect(await memberSendDrained(h, () => pin(h, null))).not.toContain(PINNED_RENDERED);
});

test("generate, continue and impersonate carry the held pin's book", async () => {
  await using h = await textRoom(REPLIES.slice(0, 4));
  await heldPinRoom(h);
  await send(h);

  const generated = await wireOf(h, () => h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId }));
  expect(wireText(generated.newest)).toContain(PINNED_RENDERED);

  const tail = generated.outcome.messages.at(-1);
  if (tail === undefined) {
    throw new Error("generate returned no message");
  }
  expect(await newestWire(h, () => h.root.services.chat.continueTurn({ principal: h.owner, chatId: h.chatId, messageId: tail.id }))).toContain(PINNED_RENDERED);

  const impersonate = async (): Promise<void> => {
    for await (const _delta of h.root.services.chat.impersonateStream({ signal: new AbortController().signal, principal: h.owner, chatId: h.chatId })) {
      // The stream only runs while it is drained.
    }
  };
  expect(await newestWire(h, impersonate)).toContain(PINNED_RENDERED);
});

test.for([
  ["older", true],
  ["newer", false],
] as const)("a book the seat and a pin %s than it both hold renders against the seat", async ([, pinFirst]) => {
  await using h = await textRoom(REPLIES.slice(0, 1));
  const first = await seatPersona(h, h.owner, pinFirst ? "Pinned" : "Speaking", "The older persona.");
  const second = await seatPersona(h, h.owner, pinFirst ? "Speaking" : "Pinned", "The newer persona.");
  const [pinned, speaking] = pinFirst ? [first, second] : [second, first];
  const { bookId } = await pinLore(h, h.owner, pinned.id, { content: "SHARED {{user}} walks" });
  await h.root.services.worldInfo.attachToPersona({ principal: h.owner, personaId: speaking.id, bookId });
  await h.root.services.persona.setActivePersona({ principal: h.owner, chatId: h.chatId, personaId: speaking.id });
  await pin(h, pinned.id);

  expect((await previewOf(h)).text).toContain("SHARED Speaking walks");
  const wire = await newestWire(h, () => send(h));
  expect(wire).toContain("SHARED Speaking walks");
  expect(wire).not.toContain("SHARED Pinned walks");
});

test("a pin book joins the ordinary budget walk: a lower entry drops and the trace names it", async () => {
  await using h = await textRoom([]);
  const lower = await h.root.services.worldInfo.createBook({ principal: h.owner, input: createBookSchema.parse({ name: "Chat book" }) });
  const dropped = await h.root.services.worldInfo.createEntry({
    principal: h.owner,
    bookId: lower.id,
    input: createEntrySchema.parse({ title: "Chat entry", content: "LOWER-CHAT-ENTRY ".repeat(20) }),
  });
  await h.root.services.worldInfo.updateEntry({ principal: h.owner, entryId: dropped.id, input: { priority: 1 } });
  await h.root.services.worldInfo.attachToChat({ principal: h.owner, chatId: h.chatId, bookId: lower.id });
  await h.root.services.settings.updateUserSettingsSection({ principal: h.owner, input: { section: "worldInfo", patch: { tokenBudget: 150 } } });
  const pinned = await seatPersona(h, h.owner, "Ledgerkeeper", "The pinned persona.");
  await pin(h, pinned.id);
  await seatPersona(h, h.owner, "Wanderer", "The persona speaking now.");
  expect((await previewOf(h)).text).toContain("LOWER-CHAT-ENTRY");

  await pinLore(h, h.owner, pinned.id, { content: "HIGHER-PIN-ENTRY ".repeat(20), priority: 100 });
  const { prompt, trace } = await h.root.services.chat.previewAssembly({ signal: new AbortController().signal, principal: h.owner, chatId: h.chatId });
  expect(prompt.static).toContain("HIGHER-PIN-ENTRY");
  expect(prompt.static).not.toContain("LOWER-CHAT-ENTRY");
  expect(trace.worldInfoDropped).toEqual([{ id: dropped.id, reason: "budget" }]);
});
