// Checkpoints are immutable bookmarks: creating and restoring one leaves the rpg_snapshots and rpg_checkpoints
// rows it points at, and the canon rows, byte-for-byte as stored.
// @subject packages/server/src/domain/rpg/verbs/checkpoint/create-checkpoint.ts
// @subject packages/server/src/domain/rpg/verbs/checkpoint/restore-checkpoint.ts
// @subject packages/server/src/domain/rpg/persistence/checkpoints.ts
// @subject packages/server/src/domain/rpg/persistence/snapshots.ts
// @subject packages/server/src/domain/rpg/snapshot-edit.ts

import { setImmediate } from "node:timers/promises";
import { declaredCapabilitySchema } from "@orb/contracts/inference";
import { RPG_CHECKPOINT_TRIGGERS, RPG_LITE_TOOL_NAMES, RPG_SNAPSHOT_KIND } from "@orb/contracts/rpg";
import { messages, rpgCheckpoints, rpgSnapshots } from "@orb/db";
import { isConstraintViolation } from "@orb/db/query";
import { DomainForbiddenError, DomainNotFoundError } from "@orb/kit/errors";
import type { ChatId, RpgGameId, RpgSnapshotId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { finiteReplies, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  freshHeldDb,
  refuseWrites,
  seedChatInvite,
  seedCorpusActors,
  seedRecallRoom,
} from "@orb/testkit/node/composed";
import { captureRpgSnapshot, seedRpgCheckpointRows, seedRpgGameRows } from "@orb/testkit/node/rows";
import { and, eq, getTableName } from "drizzle-orm";
import { RPG_NO_CHANGES_TOOL } from "#server/domain/rpg/substrate/extraction.ts";

const INTENT = { maxContextTokens: 32_000, maxOutputTokens: 128 };
// Enough event-loop turns for a flush that is not queued behind a held section to finish against in-memory SQLite.
const QUEUE_TURNS = 40;
const SAVED_LOCATION = "Bookmarked observatory";
const EDITED_LOCATION = "Later observatory";

interface FoldedScene extends Awaited<ReturnType<typeof seedCorpusActors>> {
  readonly caller: Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
  readonly chatId: ChatId;
  readonly game: Awaited<ReturnType<typeof seedRpgGameRows>>;
  readonly assistant: Awaited<ReturnType<ServerTestHarness["services"]["chat"]["send"]>>["messages"][number];
  readonly snapshot: typeof rpgSnapshots.$inferSelect;
}

const SCENE_REPLY = "The traveller studies the observatory.";

const sceneCalls = (weather: string, recentEvent: string): { readonly name: string; readonly argumentsJson: string }[] => [
  { name: RPG_LITE_TOOL_NAMES[2], argumentsJson: JSON.stringify({ location: "Model observatory", weather: { type: weather }, recentEvent }) },
];

function physicalScene(second?: "rain" | "quiet"): Disposable & ReturnType<typeof createCorpusProviderExecution> {
  using construction = new DisposableStack();
  const nextCalls = construction.use(
    finiteReplies("checkpoint physical", [
      sceneCalls("clear", "The traveller entered."),
      ...(second === "rain" ? [sceneCalls("rain", "Rain reached the dome.")] : []),
      ...(second === "quiet" ? [[{ name: RPG_NO_CHANGES_TOOL, argumentsJson: "{}" }]] : []),
    ]),
  ).take;
  const execution = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "The traveller preserves the observatory ledger.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => ({ text: SCENE_REPLY, toolCalls: nextCalls() }),
  });
  const lifetime = construction.move();
  return { ...execution, [Symbol.dispose]: () => lifetime.dispose() };
}

async function foldedScene(root: ServerTestHarness): Promise<FoldedScene> {
  const actors = await seedCorpusActors(root);
  await root.services.connection.update({
    principal: actors.owner,
    connectionId: actors.connections.text.id,
    patch: {
      declared: declaredCapabilitySchema.parse({
        ...actors.connections.text.declared,
        generation: { ...actors.connections.text.declared?.generation, tools: { parallel: true, silencesProse: false } },
      }),
    },
  });
  const caller = await root.internalCallerFor(root.ownerId);
  const chatId = await seedRecallRoom(caller, INTENT);
  const game = await seedRpgGameRows(root, { principal: actors.owner, chatId, mode: "lite" });
  const turn = await root.services.chat.send({ principal: actors.owner, chatId, content: "Enter the observatory." });
  expect(turn.aborted).toBe(false);
  const assistant = turn.messages.find((message) => message.role === "assistant");
  if (assistant === undefined) {
    throw new Error("the actual folded turn produced no assistant variant");
  }
  await root.settleBackground();
  const [snapshot] = await root.db.select().from(rpgSnapshots).where(eq(rpgSnapshots.variantId, assistant.selectedVariantId));
  if (snapshot === undefined) {
    throw new Error("the actual folded turn produced no snapshot");
  }
  expect(snapshot).toMatchObject({ gameId: game.id, messageId: assistant.id, variantId: assistant.selectedVariantId, committed: 0 });
  return { ...actors, caller, chatId, game, assistant, snapshot };
}

async function capturedRows(
  root: ServerTestHarness,
  gameId: RpgGameId,
  chatId: ChatId,
): Promise<{
  readonly snapshots: readonly (typeof rpgSnapshots.$inferSelect)[];
  readonly checkpoints: readonly (typeof rpgCheckpoints.$inferSelect)[];
  readonly canon: readonly (typeof messages.$inferSelect)[];
}> {
  return {
    snapshots: await root.db.select().from(rpgSnapshots).where(eq(rpgSnapshots.gameId, gameId)).orderBy(rpgSnapshots.id),
    checkpoints: await root.db.select().from(rpgCheckpoints).where(eq(rpgCheckpoints.gameId, gameId)).orderBy(rpgCheckpoints.id),
    canon: await root.db.select().from(messages).where(eq(messages.chatId, chatId)).orderBy(messages.seq),
  };
}

test("a checkpoint freezes a real folded draft across host edits and continuation and restores its exact hand state", async () => {
  using wire = physicalScene("rain");
  await using root = await createServerHarness({ providerFetch: wire.execute });
  const scene = await foldedScene(root);
  const params = { principal: scene.owner, chatId: scene.chatId };
  const targetRef = { kind: "user", userId: scene.owner.userId } as const;
  expect(await root.services.rpg.patchActor({ ...params, targetRef, ops: [{ op: "addItem", item: { name: "Saved observatory key" } }] })).toEqual({ ok: true });
  expect(await root.services.rpg.editSnapshot({ ...params, patch: { location: SAVED_LOCATION } })).toEqual({ ok: true });
  const checkpoint = await seedRpgCheckpointRows(root, { ...params, label: "Observatory bookmark" });
  const bookmarked = await captureRpgSnapshot(root.db, checkpoint.snapshotId);
  expect(await root.services.rpg.patchActor({ ...params, targetRef, ops: [{ op: "addItem", item: { name: "Later observatory key" } }] })).toEqual({ ok: true });
  expect(await root.services.rpg.editSnapshot({ ...params, patch: { location: EDITED_LOCATION } })).toEqual({ ok: true });
  expect(await captureRpgSnapshot(root.db, checkpoint.snapshotId)).toEqual(bookmarked);
  expect(bookmarked).toMatchObject({
    gameId: scene.game.id,
    messageId: null,
    variantId: null,
    asOfMessageId: null,
    committed: 1,
    kind: RPG_SNAPSHOT_KIND.bookmark,
  });
  expect(bookmarked.id).not.toBe(scene.snapshot.id);

  const continued = await root.services.chat.continueTurn({ ...params, messageId: scene.assistant.id });
  expect(continued.aborted).toBe(false);
  await root.settleBackground();
  const original = await root.db.select().from(rpgSnapshots).where(eq(rpgSnapshots.variantId, scene.assistant.selectedVariantId));
  expect(original).toMatchObject([
    { id: scene.snapshot.id, gameId: scene.game.id, messageId: scene.assistant.id, variantId: scene.assistant.selectedVariantId },
  ]);
  expect(original).toHaveLength(1);
  expect((await root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal })).ambient).toMatchObject({
    location: EDITED_LOCATION,
    weather: { type: "rain" },
  });
  expect(await captureRpgSnapshot(root.db, checkpoint.snapshotId)).toEqual(bookmarked);
  await root.services.rpg.restoreCheckpoint({ ...params, checkpointId: checkpoint.id });
  // Restore writes the saved state back as a real hand beat at the restore marker.
  const marker = (await root.services.chat.listMessages(params)).messages.at(-1);
  if (marker === undefined) {
    throw new Error("the restore posted no marker");
  }
  const [restored, ...others] = await root.db.select().from(rpgSnapshots).where(eq(rpgSnapshots.asOfMessageId, marker.id));
  expect(others).toEqual([]);
  expect(restored).toEqual({ ...bookmarked, id: restored?.id, asOfMessageId: marker.id, createdAt: root.clock.now(), kind: RPG_SNAPSHOT_KIND.hand });
  expect(present(restored).id).not.toBe(bookmarked.id);
  expect((await root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal })).ambient).toMatchObject({
    location: SAVED_LOCATION,
    weather: { type: "clear" },
  });
  expect(wire.requests.filter((request) => request === "POST /v1/chat/completions")).toHaveLength(2);
});

test("a checkpoint on a hand head saves a bookmark copy and leaves the hand row and canon untouched", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const caller = await root.internalCallerFor(root.ownerId);
  const { chat } = await caller.chat.startChat({ characterIds: [], opening: "none" });
  const params = { principal, chatId: chat.id };
  const game = await seedRpgGameRows(root, { ...params, mode: "lite" });
  expect(await root.services.rpg.editSnapshot({ ...params, patch: { location: SAVED_LOCATION } })).toEqual({ ok: true });
  const before = await capturedRows(root, game.id, chat.id);
  const [hand] = before.snapshots;
  if (hand === undefined) {
    throw new Error("the hand edit left no hand row");
  }
  const checkpoint = await seedRpgCheckpointRows(root, { ...params, label: "Existing hand state" });
  const bookmark = await captureRpgSnapshot(root.db, checkpoint.snapshotId);
  expect(bookmark).toEqual({ ...hand, id: checkpoint.snapshotId, asOfMessageId: null, kind: RPG_SNAPSHOT_KIND.bookmark, createdAt: checkpoint.createdAt });
  const after = await capturedRows(root, game.id, chat.id);
  expect(after.snapshots.filter((row) => row.id !== checkpoint.snapshotId)).toEqual(before.snapshots);
  expect(after.canon).toEqual(before.canon);
  expect((await root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal })).ambient?.location).toBe(SAVED_LOCATION);
});

test("a real user-committed turn saves a bookmark copy off the ladder and preserves the source variant", async () => {
  using wire = physicalScene("quiet");
  await using root = await createServerHarness({ providerFetch: wire.execute });
  const scene = await foldedScene(root);
  const params = { principal: scene.owner, chatId: scene.chatId };
  const next = await root.services.chat.send({ ...params, content: "Preserve the observed turn without changing state." });
  expect(next.aborted).toBe(false);
  const tail = next.messages.find((message) => message.role === "assistant");
  if (tail === undefined) {
    throw new Error("the quiet committing turn produced no real assistant tail");
  }
  await root.settleBackground();
  const source = await captureRpgSnapshot(root.db, scene.snapshot.id);
  expect(source.committed).toBe(1);
  const checkpoint = await seedRpgCheckpointRows(root, { ...params, label: "Committed turn" });
  const bookmark = await captureRpgSnapshot(root.db, checkpoint.snapshotId);
  expect(bookmark).toEqual({
    ...source,
    id: bookmark.id,
    messageId: null,
    variantId: null,
    asOfMessageId: null,
    committed: 1,
    kind: RPG_SNAPSHOT_KIND.bookmark,
    createdAt: checkpoint.createdAt,
  });
  expect(bookmark.id).not.toBe(source.id);
  expect(tail.id).not.toBe(scene.assistant.id);
  expect(await captureRpgSnapshot(root.db, source.id)).toEqual(source);
  expect(await root.db.select().from(rpgSnapshots).where(eq(rpgSnapshots.variantId, scene.assistant.selectedVariantId))).toEqual([source]);
});

test("the database refuses a checkpoint that pins a turn or hand row and admits the same insert on a bookmark", async () => {
  using wire = physicalScene();
  await using root = await createServerHarness({ providerFetch: wire.execute });
  const scene = await foldedScene(root);
  const bookmark = await seedRpgCheckpointRows(root, { principal: scene.owner, chatId: scene.chatId, label: "Saved copy" });
  // A restore writes the saved state back as a hand row.
  await root.services.rpg.restoreCheckpoint({ principal: scene.owner, chatId: scene.chatId, checkpointId: bookmark.id });
  const [hand] = await root.db
    .select()
    .from(rpgSnapshots)
    .where(and(eq(rpgSnapshots.gameId, scene.game.id), eq(rpgSnapshots.kind, RPG_SNAPSHOT_KIND.hand)));
  if (hand === undefined) {
    throw new Error("the restore left no hand row");
  }
  const pin = async (snapshotId: RpgSnapshotId): Promise<void> => {
    await root.db.insert(rpgCheckpoints).values({
      id: root.ids.typeId(ID_PREFIX.rpgCheckpoint),
      gameId: scene.game.id,
      snapshotId,
      label: "Pinned by hand",
      trigger: RPG_CHECKPOINT_TRIGGERS[0],
      createdAt: root.clock.now(),
    });
  };
  for (const beat of [scene.snapshot.id, hand.id]) {
    const refusal = await pin(beat).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(isConstraintViolation(refusal)?.kind).toBe("foreign-key");
  }
  await pin(bookmark.snapshotId);
  expect(await root.db.select().from(rpgCheckpoints).where(eq(rpgCheckpoints.snapshotId, bookmark.snapshotId))).toHaveLength(2);
});

for (const table of [rpgSnapshots, rpgCheckpoints]) {
  test(`failed native ${getTableName(table)} insertion leaves neither bookmark snapshot nor checkpoint and releases the owner`, async () => {
    using wire = physicalScene();
    await using root = await createServerHarness({ providerFetch: wire.execute });
    const scene = await foldedScene(root);
    const params = { principal: scene.owner, chatId: scene.chatId };
    const before = await capturedRows(root, scene.game.id, scene.chatId);
    await using refusal = await refuseWrites(root.db, { table, event: "INSERT", message: "checkpoint write refused" });
    try {
      await expect(root.services.rpg.createCheckpoint({ ...params, label: "Refused native write" })).rejects.toThrow("checkpoint write refused");
      expect(await capturedRows(root, scene.game.id, scene.chatId)).toEqual(before);
    } finally {
      await refusal.lift();
    }
    const checkpoint = await seedRpgCheckpointRows(root, { ...params, label: "Allowed retry" });
    expect(await captureRpgSnapshot(root.db, checkpoint.snapshotId)).toMatchObject({ gameId: scene.game.id, committed: 1, variantId: null });
    expect(await captureRpgSnapshot(root.db, scene.snapshot.id)).toEqual(scene.snapshot);
  });
}

test("checkpoint writes and restores retain actual host and game authority without a foreign mutation", async () => {
  using wire = physicalScene();
  await using root = await createServerHarness({ providerFetch: wire.execute });
  const scene = await foldedScene(root);
  const params = { principal: scene.owner, chatId: scene.chatId };
  const checkpoint = await seedRpgCheckpointRows(root, { ...params, label: "Host bookmark" });
  const member = await root.principalFor(scene.secondUserId);
  const invitation = await seedChatInvite(root, { ...params, input: { invitedHandle: member.handle } });
  await root.services.chat.acceptInvite({ principal: member, inviteId: invitation.inviteId });
  const stranger = await root.principalFor((await root.actor({ role: "admin" })).id);
  const before = await capturedRows(root, scene.game.id, scene.chatId);
  await expect(root.services.rpg.createCheckpoint({ ...params, principal: member, label: "Member bookmark" })).rejects.toBeInstanceOf(DomainForbiddenError);
  await expect(root.services.rpg.restoreCheckpoint({ ...params, principal: member, checkpointId: checkpoint.id })).rejects.toBeInstanceOf(DomainForbiddenError);
  await expect(root.services.rpg.createCheckpoint({ ...params, principal: stranger, label: "Foreign bookmark" })).rejects.toBeInstanceOf(DomainNotFoundError);
  await expect(root.services.rpg.restoreCheckpoint({ ...params, principal: stranger, checkpointId: checkpoint.id })).rejects.toBeInstanceOf(
    DomainNotFoundError,
  );
  const other = await scene.caller.chat.startChat({ characterIds: [], opening: "none" });
  await scene.caller.rpg.createGame({ chatId: other.chat.id, mode: "lite" });
  expect(await scene.caller.rpg.editSnapshot({ chatId: other.chat.id, patch: { location: "Other game" } })).toEqual({ ok: true });
  const foreign = await seedRpgCheckpointRows(root, { ...params, chatId: other.chat.id, label: "Other game bookmark" });
  await expect(root.services.rpg.restoreCheckpoint({ ...params, checkpointId: foreign.id })).rejects.toBeInstanceOf(DomainNotFoundError);
  expect(await capturedRows(root, scene.game.id, scene.chatId)).toEqual(before);
});

test("a held checkpoint commit serializes a competing hand edit through its new immutable head", async () => {
  using held = await freshHeldDb();
  using wire = physicalScene();
  await using ownership = new AsyncDisposableStack();
  const root = ownership.use(await createServerHarness({ db: held.db, providerFetch: wire.execute }));
  const scene = await foldedScene(root);
  const params = { principal: scene.owner, chatId: scene.chatId };
  expect(await root.services.rpg.editSnapshot({ ...params, patch: { location: SAVED_LOCATION } })).toEqual({ ok: true });
  const pending: Promise<void>[] = [];
  const gate = held.hold(/^insert into "rpg_checkpoints"/u);
  try {
    const checkpointWrite = root.services.rpg.createCheckpoint({ ...params, label: "Held bookmark" });
    pending.push(checkpointWrite.then(() => undefined));
    await gate.reached;
    gate.disarm();
    const edit = root.services.rpg.editSnapshot({ ...params, patch: { location: EDITED_LOCATION } });
    pending.push(edit.then(() => undefined));
    expect((await root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal })).ambient?.location).toBe(SAVED_LOCATION);
    expect(await root.db.select().from(rpgSnapshots).where(eq(rpgSnapshots.gameId, scene.game.id))).toHaveLength(1);
    gate.release();
    const checkpointId = await checkpointWrite;
    expect(await edit).toEqual({ ok: true });
    const checkpoint = await root.db.select().from(rpgCheckpoints).where(eq(rpgCheckpoints.id, checkpointId)).get();
    if (checkpoint === undefined) {
      throw new Error("the actual held checkpoint did not commit");
    }
    expect((await root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal })).ambient?.location).toBe(EDITED_LOCATION);
    expect(await captureRpgSnapshot(root.db, checkpoint.snapshotId)).toMatchObject({ location: SAVED_LOCATION, committed: 1, variantId: null });
  } finally {
    gate.release();
    await Promise.all(pending);
  }
});

test("a real continuation during a held bookmark writes after it without replacing its saved state or source variant identity", async () => {
  using held = await freshHeldDb();
  using wire = physicalScene("rain");
  await using ownership = new AsyncDisposableStack();
  const root = ownership.use(await createServerHarness({ db: held.db, providerFetch: wire.execute, rpgTrace: true }));
  const scene = await foldedScene(root);
  const params = { principal: scene.owner, chatId: scene.chatId };
  const pending: Promise<void>[] = [];
  const settled = (): number => (root.app.rpgTrace?.recent({ chatId: scene.chatId }) ?? []).filter(({ event }) => event.phase === "flushed").length;
  const settledBefore = settled();
  const checkpointGate = held.hold(/^insert into "rpg_checkpoints"/u);
  try {
    const checkpointWrite = root.services.rpg.createCheckpoint({ ...params, label: "Continuation bookmark" });
    pending.push(checkpointWrite.then(() => undefined));
    await checkpointGate.reached;
    checkpointGate.disarm();
    // The continuation's turn write shares the bookmark's per-game section, so it queues behind the held bookmark.
    const continuation = root.services.chat.continueTurn({ ...params, messageId: scene.assistant.id });
    pending.push(continuation.then(() => undefined));
    expect((await continuation).aborted).toBe(false);
    // Queued, not lost and not early: while the bookmark holds the section the continuation's flush has not
    // settled and its variant's row still carries the saved weather; it lands once the bookmark commits.
    for (let turn = 0; turn < QUEUE_TURNS; turn += 1) {
      await setImmediate();
    }
    expect(settled()).toBe(settledBefore);
    expect((await root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal })).ambient?.weather).toEqual(scene.snapshot.weather);
    checkpointGate.release();
    const checkpointId = await checkpointWrite;
    await root.settleBackground();
    expect(settled()).toBe(settledBefore + 1);
    const checkpoint = await root.db.select().from(rpgCheckpoints).where(eq(rpgCheckpoints.id, checkpointId)).get();
    if (checkpoint === undefined) {
      throw new Error("the actual held checkpoint did not commit");
    }
    const bookmark = await captureRpgSnapshot(root.db, checkpoint.snapshotId);
    expect(bookmark.weather).toEqual(scene.snapshot.weather);
    expect(bookmark).toMatchObject({ committed: 1, variantId: null, messageId: null, asOfMessageId: null, kind: RPG_SNAPSHOT_KIND.bookmark });
    const originals = await root.db.select().from(rpgSnapshots).where(eq(rpgSnapshots.variantId, scene.assistant.selectedVariantId));
    expect(originals).toHaveLength(1);
    expect(originals[0]).toMatchObject({
      id: scene.snapshot.id,
      messageId: scene.assistant.id,
      variantId: scene.assistant.selectedVariantId,
      weather: { type: "rain" },
    });
    expect((await root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal })).ambient?.weather).toMatchObject({ type: "rain" });
    expect(await captureRpgSnapshot(root.db, checkpoint.snapshotId)).toEqual(bookmark);
    await root.services.rpg.restoreCheckpoint({ ...params, checkpointId });
    expect((await root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal })).ambient?.weather).toEqual(scene.snapshot.weather);
  } finally {
    checkpointGate.release();
    await Promise.all(pending);
  }
});

test("a held restore orders a competing hand gesture after its faithful narrator and snapshot batch", async () => {
  using held = await freshHeldDb();
  using wire = physicalScene();
  await using ownership = new AsyncDisposableStack();
  const root = ownership.use(await createServerHarness({ db: held.db, providerFetch: wire.execute }));
  const scene = await foldedScene(root);
  const params = { principal: scene.owner, chatId: scene.chatId };
  const targetRef = { kind: "user", userId: scene.owner.userId } as const;
  expect(await root.services.rpg.patchActor({ ...params, targetRef, ops: [{ op: "addItem", item: { name: "Saved key" } }] })).toEqual({ ok: true });
  const checkpoint = await seedRpgCheckpointRows(root, { ...params, label: "Restore ordering" });
  const saved = await captureRpgSnapshot(root.db, checkpoint.snapshotId);
  expect(await root.services.rpg.patchActor({ ...params, targetRef, ops: [{ op: "addItem", item: { name: "Discarded later key" } }] })).toEqual({ ok: true });
  const pending: Promise<void>[] = [];
  const gate = held.hold(/^insert into "messages"/u);
  try {
    const restore = root.services.rpg.restoreCheckpoint({ ...params, checkpointId: checkpoint.id });
    pending.push(restore);
    await gate.reached;
    gate.disarm();
    const edit = root.services.rpg.patchActor({ ...params, targetRef, ops: [{ op: "addItem", item: { name: "After restore key" } }] });
    pending.push(edit.then(() => undefined));
    expect(
      (await root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal })).actors.find((actor) => actor.actorRef.kind === "user")
        ?.volatile?.inventory,
    ).toHaveLength(2);
    gate.release();
    await restore;
    expect(await edit).toEqual({ ok: true });
    const tracker = await root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal });
    expect(tracker.actors.find((actor) => actor.actorRef.kind === "user")?.volatile?.inventory.map((item) => item.name)).toEqual([
      "Saved key",
      "After restore key",
    ]);
    expect(await captureRpgSnapshot(root.db, checkpoint.snapshotId)).toEqual(saved);
  } finally {
    gate.release();
    await Promise.all(pending);
  }
});

test("a native restore snapshot failure keeps both the narrator and saved state absent before a successful retry", async () => {
  using wire = physicalScene();
  await using root = await createServerHarness({ providerFetch: wire.execute });
  const scene = await foldedScene(root);
  const params = { principal: scene.owner, chatId: scene.chatId };
  const checkpoint = await seedRpgCheckpointRows(root, { ...params, label: "Restore failure" });
  expect(await root.services.rpg.editSnapshot({ ...params, patch: { location: EDITED_LOCATION } })).toEqual({ ok: true });
  const before = await capturedRows(root, scene.game.id, scene.chatId);
  await using refusal = await refuseWrites(root.db, { table: rpgSnapshots, event: "INSERT", message: "restore snapshot refused" });
  try {
    await expect(root.services.rpg.restoreCheckpoint({ ...params, checkpointId: checkpoint.id })).rejects.toThrow("restore snapshot refused");
    expect(await capturedRows(root, scene.game.id, scene.chatId)).toEqual(before);
  } finally {
    await refusal.lift();
  }
  await root.services.rpg.restoreCheckpoint({ ...params, checkpointId: checkpoint.id });
  expect((await root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal })).ambient?.location).toBe(scene.snapshot.location);
  const after = await capturedRows(root, scene.game.id, scene.chatId);
  expect(after.snapshots).toHaveLength(before.snapshots.length + 1);
  expect(after.canon).toHaveLength(before.canon.length + 1);
});

// The tail turn writes the model location, its swipe writes nothing, and the next turn changes only the weather.
function tailSwipeScene(): Disposable & ReturnType<typeof createCorpusProviderExecution> {
  const scene = (weather: string): { readonly name: string; readonly argumentsJson: string } => ({
    name: RPG_LITE_TOOL_NAMES[2],
    argumentsJson: JSON.stringify({ location: "Model observatory", weather: { type: weather }, recentEvent: "The traveller entered." }),
  });
  const replies = [
    [scene("clear")],
    [{ name: RPG_NO_CHANGES_TOOL, argumentsJson: "{}" }],
    [{ name: RPG_LITE_TOOL_NAMES[2], argumentsJson: JSON.stringify({ weather: { type: "rain" } }) }],
  ];
  using construction = new DisposableStack();
  const nextCalls = construction.use(finiteReplies("tail swipe", replies)).take;
  const execution = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "The traveller preserves the observatory ledger.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => ({ text: SCENE_REPLY, toolCalls: nextCalls() }),
  });
  const lifetime = construction.move();
  return { ...execution, [Symbol.dispose]: () => lifetime.dispose() };
}

type Ambient = Awaited<ReturnType<ServerTestHarness["services"]["rpg"]["getTrackerView"]>>["ambient"];

async function tailSwipeStates(checkpoint: boolean): Promise<{ readonly head: Ambient; readonly swiped: Ambient; readonly next: Ambient }> {
  using wire = tailSwipeScene();
  await using root = await createServerHarness({ providerFetch: wire.execute });
  const scene = await foldedScene(root);
  const params = { principal: scene.owner, chatId: scene.chatId };
  const ambient = async (): Promise<Ambient> => (await root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal })).ambient;
  const head = await ambient();
  if (checkpoint) {
    await seedRpgCheckpointRows(root, { ...params, label: "Tail bookmark" });
  }
  expect((await root.services.chat.swipe({ ...params, messageId: scene.assistant.id })).aborted).toBe(false);
  await root.settleBackground();
  const swiped = await ambient();
  expect((await root.services.chat.send({ ...params, content: "Wait for the weather." })).aborted).toBe(false);
  await root.settleBackground();
  return { head, swiped, next: await ambient() };
}

test("a checkpoint on the tail turn does not hold the room's state against a swipe or the next turn", async () => {
  const control = await tailSwipeStates(false);
  const bookmarked = await tailSwipeStates(true);
  expect(control.head).toMatchObject({ location: "Model observatory" });
  expect(control.swiped).not.toEqual(control.head);
  expect(bookmarked).toEqual(control);
});
