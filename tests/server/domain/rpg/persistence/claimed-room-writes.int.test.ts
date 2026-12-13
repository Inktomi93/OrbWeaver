// Every rpg room write lands only in the claim's room: a door handed one room's claim and another room's game writes no
// row and answers the leak-free not-found, never a constraint error (D166). The host's dangling-pointer detach is an
// explicit host write, so on an unclaimed room it claims.
// @subject packages/server/src/domain/rpg/persistence/claimed-game.ts
// @subject packages/server/src/domain/rpg/persistence/journal.ts
// @subject packages/server/src/domain/rpg/persistence/games.ts
// @subject packages/server/src/domain/rpg/persistence/sheets.ts
// @subject packages/server/src/domain/rpg/persistence/snapshots.ts
// @subject packages/server/src/domain/rpg/persistence/checkpoints.ts
// @subject packages/server/src/domain/chat/verbs/set-rpg-pointer.ts

import type { RoomClaim } from "@orb/contracts/chat";
import { RPG_CHECKPOINT_TRIGGERS, RPG_JOURNAL_TYPES, RPG_SNAPSHOT_KIND, rpgSheetSchema } from "@orb/contracts/rpg";
import { rpgCheckpoints, rpgGames, rpgJournal, rpgSheets, rpgSnapshots, rpgTurnToolCalls } from "@orb/db";
import { DomainForbiddenError, DomainNotFoundError } from "@orb/kit/errors";
import type { ChatId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, seedChatInvite, seedCorpusActors } from "@orb/testkit/node/composed";
import { seedMessageRows, seedRpgGameRows } from "@orb/testkit/node/rows";
import { eq } from "drizzle-orm";
import { insertCheckpoint } from "#server/domain/rpg/persistence/checkpoints.ts";
import { updateGame } from "#server/domain/rpg/persistence/games.ts";
import { deleteJournalEntry, insertJournalEntry, updateJournalEntry } from "#server/domain/rpg/persistence/journal.ts";
import { upsertSheet } from "#server/domain/rpg/persistence/sheets.ts";
import { commitSnapshotForVariant, updateSnapshotState, writeHandSnapshot, writeStagedSnapshotAndJournal } from "#server/domain/rpg/persistence/snapshots.ts";
import { recordTurnToolCalls } from "#server/domain/rpg/persistence/turn-tool-calls.ts";
import { defaultSnapshotState } from "#server/domain/rpg/substrate/default-state.ts";

type Principal = Awaited<ReturnType<ServerTestHarness["principalFor"]>>;

// The claim chat hands rpg, taken through chat's own membership gate and claim op for the room's host.
async function claimFor(root: ServerTestHarness, host: Principal, chatId: ChatId): Promise<RoomClaim> {
  const membership = await root.app.chatRpgOps.getMembership(chatId, host.userId);
  if (membership === null) {
    throw new Error("the host has no seat in the room it started");
  }
  return await root.app.chatRpgOps.claimChat(membership.admission);
}

async function listed(root: ServerTestHarness, host: Principal, chatId: ChatId): Promise<boolean> {
  return (await root.services.chat.listChats({ principal: host })).items.some(({ id }) => id === chatId);
}

test("each rpg door refuses another room's game under this room's claim, writing nothing, and writes under that room's claim", async () => {
  await using root = await createServerHarness();
  const { owner: host } = await seedCorpusActors(root);
  const start = async (): Promise<ChatId> => (await root.services.chat.startChat({ principal: host, characterIds: [], opening: "none" })).chat.id;
  const [roomA, roomB] = [await start(), await start()];
  const gameA = await seedRpgGameRows(root, { principal: host, chatId: roomA, mode: "lite" });
  const gameB = await seedRpgGameRows(root, { principal: host, chatId: roomB, mode: "lite" });
  const claimA = await claimFor(root, host, roomA);
  const claimB = await claimFor(root, host, roomB);
  const refused = { constructor: DomainNotFoundError, ref: { kind: "chat", id: roomA } };
  const rowsOf = async (table: typeof rpgJournal | typeof rpgSheets | typeof rpgSnapshots | typeof rpgCheckpoints): Promise<number> =>
    (await root.db.select().from(table).where(eq(table.gameId, gameB.id))).length;
  const now = root.clock.now();
  const state = defaultSnapshotState();

  // Insert doors: INSERT … SELECT over room A's game row finds none, so nothing lands in room B.
  const entry = { gameId: gameB.id, type: RPG_JOURNAL_TYPES[0], title: "Planted", content: "planted", createdAt: now };
  await expect(insertJournalEntry(root.db, claimA, { ...entry, id: root.ids.typeId(ID_PREFIX.rpgJournal) })).rejects.toMatchObject(refused);
  const sheet = { gameId: gameB.id, characterId: null, userId: host.userId, sheet: rpgSheetSchema.parse({}), now };
  await expect(upsertSheet(root.db, claimA, { ...sheet, id: root.ids.typeId(ID_PREFIX.rpgSheet) })).rejects.toMatchObject(refused);
  const image = { state, fieldLocks: state.fieldLocks };
  await expect(writeHandSnapshot(root.db, claimA, image, { id: root.ids.typeId(ID_PREFIX.rpgSnapshot), gameId: gameB.id, now })).rejects.toMatchObject(refused);
  expect(await rowsOf(rpgJournal)).toBe(0);
  expect(await rowsOf(rpgSheets)).toBe(0);
  expect(await rowsOf(rpgSnapshots)).toBe(0);

  // Positive control: the same rows under room B's claim land, the absent columns filled as the VALUES path fills them.
  const written = await insertJournalEntry(root.db, claimB, { ...entry, id: root.ids.typeId(ID_PREFIX.rpgJournal) });
  expect(written).toMatchObject({ gameId: gameB.id, title: "Planted", label: "", variantId: null });
  const stored = await upsertSheet(root.db, claimB, { ...sheet, id: root.ids.typeId(ID_PREFIX.rpgSheet) });
  const hand = await writeHandSnapshot(root.db, claimB, image, { id: root.ids.typeId(ID_PREFIX.rpgSnapshot), gameId: gameB.id, now });
  expect(await rowsOf(rpgJournal)).toBe(1);
  expect(await rowsOf(rpgSheets)).toBe(1);
  expect(await rowsOf(rpgSnapshots)).toBe(1);

  // Update and delete doors: room A's claim scopes the WHERE, so room B's rows stay as they were.
  await expect(upsertSheet(root.db, claimA, { ...sheet, id: stored.id, sheet: rpgSheetSchema.parse({ className: "Forged" }) })).rejects.toMatchObject(refused);
  expect(await updateJournalEntry(root.db, claimA, { gameId: gameB.id, id: written.id }, { title: "Forged" })).toBe(false);
  expect(await deleteJournalEntry(root.db, claimA, gameB.id, written.id)).toBe(false);
  await expect(updateGame(root.db, claimA, gameB.id, { sessionNumber: 9 })).rejects.toMatchObject(refused);
  // A turn row in room B, keyed by its variant: the edit door reaches it only through room B's claim.
  const line = await seedMessageRows(root, { principal: host, chatId: roomB, content: "The scene in room B." });
  await root.db
    .update(rpgSnapshots)
    .set({ kind: RPG_SNAPSHOT_KIND.turn, messageId: line.slot.id, variantId: line.variant.id, asOfMessageId: null })
    .where(eq(rpgSnapshots.id, hand.id));
  await expect(updateSnapshotState(root.db, claimA, line.variant.id, { location: "Forged" })).rejects.toMatchObject(refused);
  await expect(
    insertCheckpoint(
      root.db,
      claimA,
      {
        id: root.ids.typeId(ID_PREFIX.rpgCheckpoint),
        gameId: gameB.id,
        snapshotId: root.ids.typeId(ID_PREFIX.rpgSnapshot),
        label: "Forged",
        trigger: RPG_CHECKPOINT_TRIGGERS[0],
        createdAt: now,
      },
      hand,
    ),
  ).rejects.toMatchObject(refused);
  expect(await root.db.select({ title: rpgJournal.title }).from(rpgJournal).where(eq(rpgJournal.id, written.id))).toEqual([{ title: "Planted" }]);
  expect(await root.db.select({ sheet: rpgSheets.sheet }).from(rpgSheets).where(eq(rpgSheets.id, stored.id))).toEqual([{ sheet: stored.sheet }]);
  expect(await root.db.select({ n: rpgGames.sessionNumber }).from(rpgGames).where(eq(rpgGames.id, gameB.id))).toEqual([{ n: gameB.sessionNumber }]);
  expect(await root.db.select({ location: rpgSnapshots.location }).from(rpgSnapshots).where(eq(rpgSnapshots.id, hand.id))).toEqual([
    { location: hand.location },
  ]);
  expect(await rowsOf(rpgCheckpoints)).toBe(0);
  expect(await rowsOf(rpgSnapshots)).toBe(1);

  // Positive control: each of them reaches room B's rows under room B's claim.
  expect(await updateJournalEntry(root.db, claimB, { gameId: gameB.id, id: written.id }, { title: "Edited" })).toBe(true);
  await updateGame(root.db, claimB, gameB.id, { sessionNumber: 9 });
  await updateSnapshotState(root.db, claimB, line.variant.id, { location: "Edited" });
  await insertCheckpoint(
    root.db,
    claimB,
    {
      id: root.ids.typeId(ID_PREFIX.rpgCheckpoint),
      gameId: gameB.id,
      snapshotId: root.ids.typeId(ID_PREFIX.rpgSnapshot),
      label: "Kept",
      trigger: RPG_CHECKPOINT_TRIGGERS[0],
      createdAt: now,
    },
    hand,
  );
  expect(await rowsOf(rpgCheckpoints)).toBe(1);
  expect(await deleteJournalEntry(root.db, claimB, gameB.id, written.id)).toBe(true);

  // The turn-arm writes: a turn's snapshot and journal, its tool-call record, and the user-commit lock-in.
  const beat = await seedMessageRows(root, { principal: host, chatId: roomB, content: "A later beat in room B." });
  const at = { messageId: beat.slot.id, variantId: beat.variant.id };
  const staged = (): Parameters<typeof writeStagedSnapshotAndJournal>[2] => ({
    state,
    target: { id: root.ids.typeId(ID_PREFIX.rpgSnapshot), gameId: gameB.id, now, ...at },
    journal: [{ ...entry, id: root.ids.typeId(ID_PREFIX.rpgJournal), variantId: beat.variant.id, sourceMessageId: beat.slot.id }],
  });
  const record = (): Parameters<typeof recordTurnToolCalls>[2] => ({
    id: root.ids.typeId(ID_PREFIX.rpgTurnToolCalls),
    gameId: gameB.id,
    ...at,
    calls: [],
    failure: "planted",
    createdAt: now,
  });
  const journalBefore = await rowsOf(rpgJournal);
  await expect(writeStagedSnapshotAndJournal(root.db, claimA, staged())).rejects.toMatchObject(refused);
  await expect(recordTurnToolCalls(root.db, claimA, record())).rejects.toMatchObject(refused);
  expect(await root.db.select().from(rpgSnapshots).where(eq(rpgSnapshots.variantId, beat.variant.id))).toEqual([]);
  expect(await rowsOf(rpgJournal)).toBe(journalBefore);
  expect(await root.db.select().from(rpgTurnToolCalls).where(eq(rpgTurnToolCalls.gameId, gameB.id))).toEqual([]);
  // Positive control: room B's claim writes the uncommitted turn row, its journal and its record.
  const staging = await writeStagedSnapshotAndJournal(root.db, claimB, staged());
  expect(staging).toMatchObject({ ok: true, row: { gameId: gameB.id, variantId: beat.variant.id, committed: 0 } });
  expect(await rowsOf(rpgJournal)).toBe(journalBefore + 1);
  expect(await recordTurnToolCalls(root.db, claimB, record())).toMatchObject({ gameId: gameB.id, failure: "planted" });
  // The lock-in under room A's claim leaves room B's turn row uncommitted; room B's claim commits it.
  const committedOf = async (): Promise<unknown> =>
    (await root.db.select({ committed: rpgSnapshots.committed }).from(rpgSnapshots).where(eq(rpgSnapshots.variantId, beat.variant.id)))[0]?.committed;
  await commitSnapshotForVariant(root.db, claimA, beat.variant.id);
  expect(await committedOf()).toBe(0);
  await commitSnapshotForVariant(root.db, claimB, beat.variant.id);
  expect(await committedOf()).toBe(1);

  // A conflict arm reaches only the claimed game: room B's claim and game with a variant room A already wrote for
  // must not update room A's rows through the variant's unique key.
  const aBeat = await seedMessageRows(root, { principal: host, chatId: roomA, content: "A beat in room A." });
  const aAt = { messageId: aBeat.slot.id, variantId: aBeat.variant.id };
  const aTarget = { id: root.ids.typeId(ID_PREFIX.rpgSnapshot), gameId: gameA.id, now, ...aAt };
  await writeStagedSnapshotAndJournal(root.db, claimA, { state: { ...state, location: "Room A" }, target: aTarget, journal: [] });
  const aRecord = { id: root.ids.typeId(ID_PREFIX.rpgTurnToolCalls), gameId: gameA.id, ...aAt, calls: [], failure: "room A", createdAt: now };
  await recordTurnToolCalls(root.db, claimA, aRecord);
  const refusedB = { constructor: DomainNotFoundError, ref: { kind: "chat", id: roomB } };
  const crossTarget = { id: root.ids.typeId(ID_PREFIX.rpgSnapshot), gameId: gameB.id, now, ...aAt };
  const crossJournal = [{ ...entry, id: root.ids.typeId(ID_PREFIX.rpgJournal), variantId: aBeat.variant.id, sourceMessageId: aBeat.slot.id }];
  const journalBeforeCross = await rowsOf(rpgJournal);
  await expect(
    writeStagedSnapshotAndJournal(root.db, claimB, { state: { ...state, location: "Forged" }, target: crossTarget, journal: crossJournal }),
  ).rejects.toMatchObject(refusedB);
  await expect(
    recordTurnToolCalls(root.db, claimB, { ...aRecord, id: root.ids.typeId(ID_PREFIX.rpgTurnToolCalls), gameId: gameB.id, failure: "forged" }),
  ).rejects.toMatchObject(refusedB);
  expect(
    await root.db
      .select({ gameId: rpgSnapshots.gameId, location: rpgSnapshots.location })
      .from(rpgSnapshots)
      .where(eq(rpgSnapshots.variantId, aBeat.variant.id)),
  ).toEqual([{ gameId: gameA.id, location: "Room A" }]);
  expect(
    await root.db
      .select({ gameId: rpgTurnToolCalls.gameId, failure: rpgTurnToolCalls.failure })
      .from(rpgTurnToolCalls)
      .where(eq(rpgTurnToolCalls.variantId, aBeat.variant.id)),
  ).toEqual([{ gameId: gameA.id, failure: "room A" }]);
  // The journal of a refused turn write lands nowhere: its variant is not a message of the claimed room.
  expect(await rowsOf(rpgJournal)).toBe(journalBeforeCross);
});

test("the host's detach of a dangling pointer claims the unclaimed room, and the member and the stranger are refused first", async () => {
  await using root = await createServerHarness();
  const { owner: host } = await seedCorpusActors(root);
  const member = await root.principalFor((await root.actor()).id);
  const stranger = await root.principalFor((await root.actor()).id);
  const husk = (await root.services.chat.startChat({ principal: host, characterIds: [], opening: "none", startAsGame: {} })).chat.id;
  // A dangle the product cannot produce on a husk: the game row goes, the pointer stays.
  await root.db.delete(rpgGames).where(eq(rpgGames.chatId, husk));
  expect((await root.services.chat.getChat({ principal: host, chatId: husk })).rpg).not.toBeNull();

  await expect(root.services.rpg.detachDanglingPointer({ principal: stranger, chatId: husk })).rejects.toBeInstanceOf(DomainNotFoundError);
  expect(await listed(root, host, husk)).toBe(false);

  await root.services.rpg.detachDanglingPointer({ principal: host, chatId: husk });
  expect(await listed(root, host, husk)).toBe(true);
  expect((await root.services.chat.getChat({ principal: host, chatId: husk })).rpg).toBeNull();

  // An invite claims a room, so the member refusal runs on the claimed room: still refused, still no write.
  const invitation = await seedChatInvite(root, { principal: host, chatId: husk, input: { invitedHandle: member.handle } });
  await root.services.chat.acceptInvite({ principal: member, inviteId: invitation.inviteId });
  await expect(root.services.rpg.detachDanglingPointer({ principal: member, chatId: husk })).rejects.toBeInstanceOf(DomainForbiddenError);
});

test("the host's detach on a room that never pointed at a game writes nothing and leaves the husk unclaimed", async () => {
  await using root = await createServerHarness();
  const { owner: host } = await seedCorpusActors(root);
  const plain = (await root.services.chat.startChat({ principal: host, characterIds: [], opening: "none" })).chat.id;
  await root.services.rpg.detachDanglingPointer({ principal: host, chatId: plain });
  expect(await listed(root, host, plain)).toBe(false);
  expect((await root.services.chat.getChat({ principal: host, chatId: plain })).rpg).toBeNull();
  // Positive control: a husk that does point at a vanished game is claimed by the same detach.
  const dangling = (await root.services.chat.startChat({ principal: host, characterIds: [], opening: "none", startAsGame: {} })).chat.id;
  await root.db.delete(rpgGames).where(eq(rpgGames.chatId, dangling));
  await root.services.rpg.detachDanglingPointer({ principal: host, chatId: dangling });
  expect(await listed(root, host, dangling)).toBe(true);
});
