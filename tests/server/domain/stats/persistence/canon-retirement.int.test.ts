// Canon that leaves its owner's stats scope leaves the live rollups exactly as a rebuild from canon puts them: deleting
// the only character of a room, or a room whose characters sit nowhere else, takes the room's turns, words, tokens and
// counts out of every owner grain, while the spend already paid stays shown and moves into the owner's spend ledger,
// so a rebuild, a second rebuild and a restore of the same library onto itself all show the same totals.
// @subject packages/server/src/domain/stats/persistence/retire-canon.ts
// @subject packages/server/src/domain/stats/persistence/rebuild-from-canon.ts
// @subject packages/server/src/domain/spend/persistence/spend-ledger-portability.ts
// @subject packages/server/src/domain/stats/substrate/rebuild-rollups.ts
// @subject packages/server/src/domain/character/persistence/card.ts
// @subject packages/server/src/domain/chat/verbs/chat-lifecycle.ts
import type { CharacterDetail } from "@orb/contracts/character";
import { createCharacterSchema } from "@orb/contracts/character";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY, CSRF_HEADER } from "@orb/contracts/identity";
import { CUSTOM_OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { ActivityBucket, CharacterStatsView, ModelStatRow, OwnerStatsView } from "@orb/contracts/stats";
import { RETIRED_CANON_KIND } from "@orb/contracts/stats";
import { dailyStats, modelStats, ownerStats, spendLedger } from "@orb/db";
import { HTTP_STATUS } from "@orb/kit/http-status";
import type { ChatId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_TEXT_MODEL,
  exportLibrary,
  plantPreEstimatedFlagRetiredSpend,
  restoreBundleTally,
  SIGNED_IN_ROUTE,
  sdkRoom,
} from "@orb/testkit/node/composed";
import { and, eq } from "drizzle-orm";
import { textRoom } from "../../chat/scenario-physical.ts";

const STEP_MS = 60_000;
// The scripted provider's usage (4 in, 2 out) at the connection's price (1 and 2 per million tokens).
const TURN_USD = (4 * 1 + 2 * 2) / 1_000_000;
const LOOPBACK = "127.0.0.1";

interface Shown {
  readonly overview: OwnerStatsView | null;
  readonly models: readonly ModelStatRow[];
  readonly timeline: readonly ActivityBucket[];
  readonly characters: readonly (CharacterStatsView | null)[];
}

/** Every owner figure the dashboard reads. */
async function shown(h: ChatRoot, characters: readonly CharacterDetail[]): Promise<Shown> {
  const stats = h.root.services.stats;
  return {
    overview: await stats.overview(h.owner.userId),
    models: await stats.byModel(h.owner.userId),
    timeline: await stats.timeseries(h.owner.userId),
    characters: await Promise.all(characters.map(async (card) => await stats.character(h.owner.userId, card.id))),
  };
}

/** What the live writes left, then a rebuild from canon, then a second rebuild over the first. */
async function liveThenRebuiltTwice(h: ChatRoot, characters: readonly CharacterDetail[]): Promise<readonly [Shown, Shown, Shown]> {
  const live = await shown(h, characters);
  h.root.clock.advance(STEP_MS);
  await h.root.services.stats.reconcile(h.owner.userId);
  const rebuilt = await shown(h, characters);
  h.root.clock.advance(STEP_MS);
  await h.root.services.stats.reconcile(h.owner.userId);
  return [live, rebuilt, await shown(h, characters)];
}

interface TwoRooms {
  readonly h: ChatRoot;
  readonly leaving: CharacterDetail;
  readonly staying: CharacterDetail;
  readonly stayingRoom: ChatId;
  /** The clock at the staying room's turn. */
  readonly stayingAt: number;
}

/** A room for the default character and a second room for a second character, one priced turn in each. */
async function twoPaidRooms(options: Parameters<typeof textRoom>[1] = {}, laterReplies: readonly string[] = []): Promise<TwoRooms> {
  await using construction = new AsyncDisposableStack();
  const h = construction.use(await textRoom(["The leaving answer.", "The staying answer.", ...laterReplies], options));
  await bindPricedConnection(h);
  const rooms = await seatAndSpeak(h, "leaving-first");
  construction.move();
  return rooms;
}

async function bindPricedConnection(h: ChatRoot): Promise<void> {
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 } },
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { pricing: { inputPerMTok: 1, outputPerMTok: 2 } } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { pricing: { inputPerMTok: 1, outputPerMTok: 2 } } },
      ],
    },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
}

/** Seats a second character in a room of its own and sends one turn in each room, in the order named. */
async function seatAndSpeak(h: ChatRoot, order: "leaving-first" | "leaving-last"): Promise<TwoRooms> {
  const [leaving] = h.characters;
  if (leaving === undefined) {
    throw new Error("the room seated no character");
  }
  const staying = await h.caller.character.create({
    input: createCharacterSchema.parse({ handle: "staying-voice", name: "Staying Voice", description: "Sits in a room of its own." }),
  });
  const stayingRoom = (await h.caller.chat.startChat({ characterIds: [staying.id], opening: "none" })).chat.id;
  let stayingAt = 0;
  for (const chatId of order === "leaving-first" ? [h.chatId, stayingRoom] : [stayingRoom, h.chatId]) {
    h.root.clock.advance(STEP_MS);
    if (chatId === stayingRoom) {
      stayingAt = h.root.clock.now();
    }
    expect((await h.root.services.chat.send({ principal: h.owner, chatId, content: "Speak." })).aborted).toBe(false);
  }
  await h.root.settleBackground();
  return { h, leaving, staying, stayingRoom, stayingAt };
}

async function retiredRows(h: ChatRoot): Promise<number> {
  const rows = await h.root.db
    .select({ id: spendLedger.id })
    .from(spendLedger)
    .where(and(eq(spendLedger.ownerId, h.owner.userId), eq(spendLedger.kind, RETIRED_CANON_KIND)));
  return rows.length;
}

/** A fresh card seated in the leaving room, which a character delete left with no character seat. */
async function reseat(h: ChatRoot, handle: string): Promise<CharacterDetail> {
  const card = await h.caller.character.create({ input: createCharacterSchema.parse({ handle, name: handle, description: "Takes the empty seat." }) });
  h.root.clock.advance(STEP_MS);
  await h.root.services.chat.addCharacterToChat({ principal: h.owner, chatId: h.chatId, characterId: card.id });
  return card;
}

test("deleting the only character of a room leaves the live stats equal to a rebuild, with the paid spend still shown", async () => {
  const { h, leaving, staying } = await twoPaidRooms();
  await using _room = h;
  const before = await shown(h, [staying]);
  expect(before.overview).toMatchObject({ characters: 2, chats: 2, userTurns: 2, assistantTurns: 2 });
  expect(before.overview?.costUsd).toBeCloseTo(2 * TURN_USD, 12);

  h.root.clock.advance(STEP_MS);
  await h.root.services.character.remove({ principal: h.owner, characterId: leaving.id });

  const [live, rebuilt, again] = await liveThenRebuiltTwice(h, [staying]);
  expect(live.overview).toMatchObject({ characters: 1, chats: 1, userTurns: 1, assistantTurns: 1 });
  expect(live.overview?.costUsd).toBe(before.overview?.costUsd);
  expect(live.models.map((row) => row.costUsd)).toEqual(before.models.map((row) => row.costUsd));
  expect(live.characters).toEqual(before.characters);
  expect(rebuilt).toEqual(live);
  expect(again).toEqual(live);
});

test("deleting a room whose characters sit nowhere else leaves the live stats equal to a rebuild, with the paid spend still shown", async () => {
  const { h, leaving, staying } = await twoPaidRooms();
  await using _room = h;
  const before = await shown(h, [leaving, staying]);

  h.root.clock.advance(STEP_MS);
  await h.root.services.chat.delete({ principal: h.owner, chatId: h.chatId });

  const [live, rebuilt, again] = await liveThenRebuiltTwice(h, [leaving, staying]);
  expect(live.overview).toMatchObject({ characters: 1, chats: 1, userTurns: 1, assistantTurns: 1 });
  expect(live.overview?.costUsd).toBe(before.overview?.costUsd);
  expect(live.models.map((row) => row.costUsd)).toEqual(before.models.map((row) => row.costUsd));
  expect(live.overview?.costUsd).toBeCloseTo(2 * TURN_USD, 12);
  // The library card lost its only room, so it holds no rollup on either path; the other card is untouched.
  expect(live.characters).toEqual([null, before.characters[1]]);
  expect(rebuilt).toEqual(live);
  expect(again).toEqual(live);
});

test("re-seating a room after its only character is deleted counts its paid turn once, through every delete and re-seat", async () => {
  const { h, leaving, staying } = await twoPaidRooms();
  await using _room = h;
  let gone = leaving;
  for (const handle of ["first-heir", "second-heir"]) {
    h.root.clock.advance(STEP_MS);
    await h.root.services.character.remove({ principal: h.owner, characterId: gone.id });
    const [emptied, emptiedRebuilt] = await liveThenRebuiltTwice(h, [staying]);
    expect(emptied.overview).toMatchObject({ characters: 1, chats: 1, userTurns: 1, assistantTurns: 1 });
    expect(emptied.overview?.costUsd).toBeCloseTo(2 * TURN_USD, 12);
    expect(emptiedRebuilt).toEqual(emptied);
    expect(await retiredRows(h)).toBe(1);

    const heir = await reseat(h, handle);
    const [live, rebuilt, again] = await liveThenRebuiltTwice(h, [staying, heir]);
    expect(live.overview).toMatchObject({ characters: 2, chats: 2, userTurns: 2, assistantTurns: 2 });
    expect(live.overview?.costUsd).toBeCloseTo(2 * TURN_USD, 12);
    expect(live.models.map((row) => row.generations)).toEqual([2]);
    expect(await retiredRows(h)).toBe(0);
    expect(rebuilt).toEqual(live);
    expect(again).toEqual(live);
    gone = heir;
  }
});

test("a retired spend row stored before the estimated flag existed still leaves when its room is re-seated, so a rebuild shows the spend once", async () => {
  const { h, leaving, staying } = await twoPaidRooms();
  await using _room = h;
  await h.root.services.character.remove({ principal: h.owner, characterId: leaving.id });
  // The retirement stored the leaving room's estimated sample as estimated; a build before the flag held its default.
  await plantPreEstimatedFlagRetiredSpend(h.root, h.owner.userId);
  expect(await retiredRows(h)).toBe(1);

  const heir = await reseat(h, "heir");
  const [live, rebuilt] = await liveThenRebuiltTwice(h, [staying, heir]);
  expect(await retiredRows(h)).toBe(0);
  expect(live.overview?.costUsd).toBeCloseTo(2 * TURN_USD, 12);
  expect(rebuilt.overview?.costUsd).toBeCloseTo(2 * TURN_USD, 12);
  expect(rebuilt).toEqual(live);
});

test("a timeline and model row the re-seat recreates states its estimated share, so a priced turn after it matches a rebuild", async () => {
  await using h = await textRoom(["The unpriced answer.", "The priced answer."]);
  const [only] = h.characters;
  if (only === undefined) {
    throw new Error("the room seated no character");
  }
  h.root.clock.advance(STEP_MS);
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Speak." })).aborted).toBe(false);
  await h.root.settleBackground();
  h.root.clock.advance(STEP_MS);
  await h.root.services.character.remove({ principal: h.owner, characterId: only.id });
  const heir = await reseat(h, "heir");
  await bindPricedConnection(h);
  h.root.clock.advance(STEP_MS);
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Speak again." })).aborted).toBe(false);
  await h.root.settleBackground();

  const [live, rebuilt] = await liveThenRebuiltTwice(h, [heir]);
  // The priced turn's whole cost is estimated on every grain, on rows the re-seat recreated.
  expect(live.overview?.estimatedCostUsd).toBeCloseTo(TURN_USD, 12);
  expect(live.models.map((row) => row.estimatedCostUsd)).toEqual([expect.closeTo(TURN_USD, 12)]);
  expect(live.timeline.map((bucket) => bucket.estimatedCostUsd).filter((share) => share !== 0)).toEqual([expect.closeTo(TURN_USD, 12)]);
  expect(rebuilt).toEqual(live);
});

test("re-seating an emptied room stamps the timeline and model rows it recreates with the clock at the seat", async () => {
  await using h = await textRoom(["The only answer."]);
  const [only] = h.characters;
  if (only === undefined) {
    throw new Error("the room seated no character");
  }
  h.root.clock.advance(STEP_MS);
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Speak." })).aborted).toBe(false);
  await h.root.settleBackground();
  h.root.clock.advance(STEP_MS);
  await h.root.services.character.remove({ principal: h.owner, characterId: only.id });
  const owned = async (): Promise<readonly number[]> => [
    ...(await h.root.db.select({ at: dailyStats.computedAt }).from(dailyStats).where(eq(dailyStats.ownerId, h.owner.userId))).map((row) => row.at),
    ...(await h.root.db.select({ at: modelStats.computedAt }).from(modelStats).where(eq(modelStats.ownerId, h.owner.userId))).map((row) => row.at),
  ];
  expect(await owned()).toEqual([]);

  await reseat(h, "heir");

  expect(await owned()).toEqual([h.root.clock.now(), h.root.clock.now()]);
});

// An unpriced turn leaves no retired spend behind, so only the settle after the delete can move last activity back.
for (const leave of ["character delete", "room delete"] as const) {
  test(`a ${leave} that removes the latest turn moves last activity back to the latest turn left, as a rebuild does`, async () => {
    await using h = await textRoom(["The staying answer.", "The leaving answer."]);
    const { leaving, stayingAt } = await seatAndSpeak(h, "leaving-last");
    expect((await h.root.services.stats.overview(h.owner.userId))?.lastActivityAt).toBeGreaterThan(stayingAt);

    h.root.clock.advance(STEP_MS);
    if (leave === "character delete") {
      await h.root.services.character.remove({ principal: h.owner, characterId: leaving.id });
    } else {
      await h.root.services.chat.delete({ principal: h.owner, chatId: h.chatId });
    }

    const [live, rebuilt] = await liveThenRebuiltTwice(h, []);
    expect(live.overview?.lastActivityAt).toBe(stayingAt);
    expect(rebuilt.overview?.lastActivityAt).toBe(stayingAt);
  });
}

test("restoring a bundle onto a library holding the same retired sample with the other estimated flag adds no retired spend", async () => {
  const { h, leaving } = await twoPaidRooms({ server: { physicalPeer: () => LOOPBACK, env: { [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: "owner" } } });
  await using _room = h;
  expect((await h.root.http.request(SIGNED_IN_ROUTE, { headers: { [CSRF_HEADER]: "1" } })).status).toBe(HTTP_STATUS.ok);
  h.root.clock.advance(STEP_MS);
  await h.root.services.character.remove({ principal: h.owner, characterId: leaving.id });
  expect(await retiredRows(h)).toBe(1);
  const bundle = await exportLibrary(h.root);

  // The held row reads as one a build before the flag stored it, while the bundle states the sample estimated.
  await plantPreEstimatedFlagRetiredSpend(h.root, h.owner.userId);
  expect(await restoreBundleTally(h.root, bundle)).toMatchObject({ status: "succeeded", failed: 0 });

  expect(await retiredRows(h)).toBe(1);
});

test("restoring a library onto itself after a room delete adds no retired spend and shows the same totals", async () => {
  const { h, staying } = await twoPaidRooms({ server: { physicalPeer: () => LOOPBACK, env: { [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: "owner" } } }, [
    "The later answer.",
  ]);
  await using _room = h;
  expect((await h.root.http.request(SIGNED_IN_ROUTE, { headers: { [CSRF_HEADER]: "1" } })).status).toBe(HTTP_STATUS.ok);
  h.root.clock.advance(STEP_MS);
  await h.root.services.chat.delete({ principal: h.owner, chatId: h.chatId });
  const retired = async (): Promise<readonly string[]> =>
    (
      await h.root.db
        .select({ id: spendLedger.id })
        .from(spendLedger)
        .where(and(eq(spendLedger.ownerId, h.owner.userId), eq(spendLedger.kind, RETIRED_CANON_KIND)))
    )
      .map((row) => row.id)
      .toSorted();
  expect(await retired()).toHaveLength(1);
  const bundle = await exportLibrary(h.root);

  // The library moves on after the export (D376: an unchanged file lands nothing): a later paid room is deleted, so
  // the ledger holds a retired row the bundle lacks and the bundle's ledger file is read against it.
  const later = (await h.caller.chat.startChat({ characterIds: [staying.id], opening: "none" })).chat.id;
  h.root.clock.advance(STEP_MS);
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: later, content: "Speak." })).aborted).toBe(false);
  await h.root.settleBackground();
  h.root.clock.advance(STEP_MS);
  await h.root.services.chat.delete({ principal: h.owner, chatId: later });
  const held = await retired();
  expect(held).toHaveLength(2);
  const before = await shown(h, [staying]);

  expect(await restoreBundleTally(h.root, bundle)).toMatchObject({ status: "succeeded", failed: 0 });

  expect(await retired()).toEqual(held);
  const [live, rebuilt] = await liveThenRebuiltTwice(h, [staying]);
  expect(live).toEqual(before);
  expect(rebuilt).toEqual(before);
});

// A retired sample keeps the notional flag its leg carried: a paid turn on a route that runs as a child process is
// notional, and deleting its room moves it into the ledger as notional, so the rebuild counts it where the live
// rollup kept it.
test("deleting a room whose paid turn ran on a child-process route keeps the notional sample on the live stats and on a rebuild", async () => {
  await using fixture = await sdkRoom({ script: { text: "A retired notional reply.", failed: false, cost: 0.25 } });
  const { h } = fixture;
  // The owner view does not serve the notional count, so the rollup row is read where it is kept.
  const notionalSamples = async (): Promise<number | undefined> =>
    (await h.root.db.select({ notional: ownerStats.notionalCostSamples }).from(ownerStats).where(eq(ownerStats.ownerId, h.owner.userId)).get())?.notional;
  const seeded = (await notionalSamples()) ?? 0;
  h.root.clock.advance(STEP_MS);
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Speak." })).aborted).toBe(false);
  await h.root.settleBackground();
  const paid = await notionalSamples();
  // Positive control: the turn itself counted as notional before any retirement.
  expect(paid).toBe(seeded + 1);

  h.root.clock.advance(STEP_MS);
  await h.root.services.chat.delete({ principal: h.owner, chatId: h.chatId });
  expect(await retiredRows(h)).toBeGreaterThan(0);
  expect(await notionalSamples()).toBe(paid);
  h.root.clock.advance(STEP_MS);
  await h.root.services.stats.reconcile(h.owner.userId);
  expect(await notionalSamples()).toBe(paid);
});
