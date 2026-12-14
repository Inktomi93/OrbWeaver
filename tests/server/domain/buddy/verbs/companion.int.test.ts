// @subject packages/server/src/domain/buddy/verbs/companion.ts
// @subject packages/server/src/domain/buddy/substrate/companion.ts
// @subject packages/server/src/domain/buddy/verbs/hatch.ts
// The companion (D366) through the composed root and the tRPC door, with the model scripted at its HTTP edge. The
// hatch form applies at the first hatch only; host events alone set the mood and grow the stats and bond, a lower mood
// waits out a higher one's hold and every mood decays; the buddy sleeps by time and never while a build runs; and the
// greeting names what ended while the user was away.

import { spawn } from "node:child_process";
import type { BuddyCompanionView, BuddyFood, BuddyPet, BuddyPose } from "@orb/contracts/buddy";
import {
  BUDDY_BOND_TIER_XP,
  BUDDY_EVENT_DEFS,
  BUDDY_FOODS,
  BUDDY_MOOD_DEFS,
  BUDDY_PET_DEFAULT,
  BUDDY_PET_PACKS,
  BUDDY_SETTINGS_PROPOSAL_PATH,
  BUDDY_TEMPERAMENT_STATS,
  buddyFavouriteFood,
} from "@orb/contracts/buddy";
import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { BUDDY_DEN_ROOM_AUTO, BUDDY_IDLE_MINUTES_DEFAULT, USER_SETTINGS_SCHEMA_VERSION } from "@orb/contracts/settings";
import { ID_PREFIX } from "@orb/kit/ids";
import { MS_PER_MINUTE } from "@orb/kit/time";
import { finiteReplies } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
} from "@orb/testkit/node/composed";
import { BUDDY_MOOD_DECAY_MS, BUDDY_MOOD_HOLD_MS } from "#server/domain/buddy/substrate/index.ts";
import { parseUserSettings } from "#server/domain/settings/codec/user-settings.ts";
import { HOST_COMMAND_ACTION } from "#workbench/commands.ts";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, runQueued } from "./build-run.ts";

const USAGE = { promptTokens: 40, completionTokens: 8 };
// A treat of a food the pet does not favour: the plain `fed`, whatever the pick.
const plainTreat = (pet: BuddyPet): { readonly food: BuddyFood } => ({
  food: BUDDY_FOODS.find((food) => food !== buddyFavouriteFood(pet)) ?? BUDDY_FOODS[0],
});
// A Cozy creature's row for a pose, as the pack's bound sprite plays it; the default pet unless one is named.
function cozyRow(pose: BuddyPose, creature: string = BUDDY_PET_DEFAULT.creature): string {
  const found = BUDDY_PET_PACKS["cozy-pixel-animals"].creatures[creature];
  if (found === undefined) {
    throw new Error(`the Cozy pack holds no ${creature}`);
  }
  return found.sprite.rows[pose].name;
}

test("the hatch form applies once; chat and feed set the mood by priority and hold, grow stats and bond, and the mood decays", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("companion", [
    { text: "Hi.", toolCalls: [], usage: USAGE },
    { text: "Hi again.", toolCalls: [], usage: USAGE },
  ]);
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: provider.execute, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);

  // A pet the pack does not hold, and an own sheet that is not the caller's, are refused and hatch nothing.
  await expect(
    caller.buddy.hatch({
      grants: [],
      connectionId: await buddyModel(caller),
      pet: { pack: "cozy-pixel-animals", creature: "spirit-fox" },
    }),
  ).toThrowTRPCError("BAD_REQUEST");
  await expect(
    caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller), pet: { pack: "own", sheetAssetId: root.idSource.typeId(ID_PREFIX.asset) } }),
  ).toThrowTRPCError("NOT_FOUND");
  await expect(caller.buddy.status()).resolves.toMatchObject({ hatched: false });

  await caller.buddy.hatch({
    grants: [],
    connectionId: await buddyModel(caller),
    name: "Pip",
    temperament: "curious",
    pet: BUDDY_PET_DEFAULT,
  });
  // A later hatch keeps the companion it finds.
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller), name: "Other", temperament: "warm" });
  const { personality, ...hatched } = await caller.buddy.companion();
  // The canned soul for its temperament; tests/server/domain/buddy/verbs/voice.int.test.ts pins the line itself.
  expect(personality).toMatch(/\S/u);
  const start = BUDDY_TEMPERAMENT_STATS.curious;
  expect(hatched).toStrictEqual({
    name: "Pip",
    temperament: "curious",
    pet: BUDDY_PET_DEFAULT,
    mood: "content",
    pose: "idle",
    animation: cozyRow("idle"),
    asleep: false,
    stats: start,
    bond: { xp: 0, tier: "stranger", nextTierXp: 10 },
    memoryOn: false,
    stopped: null,
    reaction: null,
    reactions: [],
  } satisfies Omit<BuddyCompanionView, "personality">);

  const connection = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      server: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });

  // A chat turn is a talk: its mood, its stat and its experience.
  await caller.buddy.chat({ text: "Hello?" });
  const talked = await caller.buddy.companion();
  expect(talked).toMatchObject({ mood: BUDDY_EVENT_DEFS.talk.mood, pose: "thinking", animation: cozyRow("thinking") });
  expect(talked.stats).toStrictEqual({ ...start, wit: start.wit + 1 });

  // Feeding outranks talk, so it sets its mood at once.
  await caller.buddy.feed(plainTreat(BUDDY_PET_DEFAULT));
  const fed = await caller.buddy.companion();
  expect(fed).toMatchObject({ mood: BUDDY_EVENT_DEFS.fed.mood, bond: { xp: BUDDY_EVENT_DEFS.talk.xp + BUDDY_EVENT_DEFS.fed.xp } });
  expect(fed.stats).toStrictEqual({ ...start, wit: start.wit + 1, warmth: start.warmth + 1 });

  // A talk inside the hold grows its stat and leaves the higher mood; past the hold it sets its own.
  await caller.buddy.chat({ text: "Again?" });
  const held = await caller.buddy.companion();
  expect(held.mood).toBe(BUDDY_EVENT_DEFS.fed.mood);
  expect(held.stats.wit).toBe(start.wit + 2);
  root.clock.advance(BUDDY_MOOD_DECAY_MS);
  expect((await caller.buddy.companion()).mood).toBe("content");
  expect(BUDDY_MOOD_HOLD_MS).toBeLessThan(BUDDY_MOOD_DECAY_MS);
});

test("the buddy sleeps past its user's idle timer, and the greeting names what ended meanwhile without waking it", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("greet", [{ text: "Done.", toolCalls: [], usage: USAGE }]);
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: provider.execute, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run"], connectionId: await buddyModel(caller) });
  const connection = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      server: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
  const sessionId = (await caller.buddy.startSession({ name: "greet" })).id;

  // The first visit has nothing before it.
  await expect(caller.buddy.greet()).resolves.toStrictEqual({ awayMs: null, endedSince: [], proposalsWaiting: 0, stopped: null, story: null });
  const { id } = await caller.buddy.send({ sessionId, text: "Hi." });
  expect(builtResult(await runQueued(root, principal, id))).toMatchObject({ end: "replied" });
  const endedAt = root.clock.now();

  // Past the idle timer with nothing running, the buddy sleeps; a minute short, it is awake. The default pet is a Cozy
  // animal, so each pose plays its row of the creature's bound sprite: the sleep row while asleep.
  root.clock.advance(BUDDY_IDLE_MINUTES_DEFAULT * MS_PER_MINUTE - MS_PER_MINUTE);
  await expect(caller.buddy.companion()).resolves.toMatchObject({
    asleep: false,
    pet: BUDDY_PET_DEFAULT,
    pose: "idle",
    animation: cozyRow("idle"),
  });
  root.clock.advance(2 * MS_PER_MINUTE);
  await expect(caller.buddy.companion()).resolves.toMatchObject({ asleep: true, pose: "sleeping", animation: cozyRow("sleeping") });
  // The settings chip reads the same sleep through `buddy.status`, not only the Den's companion read.
  await expect(caller.buddy.status()).resolves.toMatchObject({ hatched: true, activity: "asleep" });

  // The greeting names the build that ended while the user was away, and is a read: the buddy stays asleep.
  await expect(caller.buddy.greet()).resolves.toStrictEqual({
    awayMs: (BUDDY_IDLE_MINUTES_DEFAULT + 1) * MS_PER_MINUTE,
    endedSince: [{ sessionId, outcome: "replied", endedAt }],
    proposalsWaiting: 0,
    stopped: null,
    // Past the idle timer the familiar also tells what it did; the care suite checks which story.
    story: expect.any(String),
  });
  await expect(caller.buddy.companion()).resolves.toMatchObject({ asleep: true, pose: "sleeping" });
  // A second greet reads the same last activity, so it names the same visit: opening the Den writes nothing.
  await expect(caller.buddy.greet()).resolves.toStrictEqual({
    awayMs: (BUDDY_IDLE_MINUTES_DEFAULT + 1) * MS_PER_MINUTE,
    endedSince: [{ sessionId, outcome: "replied", endedAt }],
    proposalsWaiting: 0,
    stopped: null,
    story: expect.any(String),
  });
});

test("a Cozy creature, which has no colour variant, reads back as itself and plays its own sprite", async () => {
  await using root = await createServerHarness({ startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const caller = await root.internalCallerFor((await root.actor()).id);
  const cow = { pack: "cozy-pixel-animals", creature: "cow" } as const;
  // Positive control: the creature is not the default, so a read that falls back to the default shows.
  expect(cow.creature).not.toBe(BUDDY_PET_DEFAULT.creature);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller), pet: cow });
  await expect(caller.buddy.companion()).resolves.toMatchObject({ pet: cow, pose: "idle", animation: cozyRow("idle", cow.creature) });
  expect((await caller.buddy.companion()).pet).toStrictEqual(cow);
});

test("the user's own idle timer puts the buddy to sleep at that time, and never leaves only the admin's ceiling", async () => {
  const ceilingMinutes = 30;
  const timerMinutes = 5;
  await using root = await createServerHarness({ startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({
    partial: { buddyEnabled: true, buddyIdleCeilingMinutes: ceilingMinutes },
  });
  const caller = await root.internalCallerFor((await root.actor()).id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  // No activity has stamped the sleep anchor, so it reads from the hatch instant.
  expect((await caller.buddy.companion()).asleep).toBe(false);

  // A timer the user set: asleep a moment past it, long before the ceiling.
  await caller.settings.updateUserSettingsSection({ section: "buddy", patch: { idleMinutes: timerMinutes } });
  root.clock.advance(timerMinutes * MS_PER_MINUTE);
  // Away for exactly the timer is not past it.
  await expect(caller.buddy.companion()).resolves.toMatchObject({ asleep: false });
  root.clock.advance(1);
  await expect(caller.buddy.companion()).resolves.toMatchObject({ asleep: true, pose: "sleeping" });

  // "never": the user's timer no longer sleeps it, and the ceiling still does. A play is the return that moves the
  // sleep anchor now; a greet is a read and would leave the buddy asleep.
  await caller.buddy.play();
  await caller.settings.updateUserSettingsSection({ section: "buddy", patch: { idleMinutes: "never" } });
  root.clock.advance(ceilingMinutes * MS_PER_MINUTE);
  await expect(caller.buddy.companion()).resolves.toMatchObject({ asleep: false });
  root.clock.advance(1);
  await expect(caller.buddy.companion()).resolves.toMatchObject({ asleep: true });
});

test("a user settings blob from before the buddy section reads back with the default idle timer, room, reactions, build preset, and an unanswered hatch prompt", () => {
  // The version before the buddy section: the lift carries it through and the absent section reads as its default.
  const before = parseUserSettings({ schemaVersion: USER_SETTINGS_SCHEMA_VERSION - 1 }, USER_SETTINGS_SCHEMA_VERSION - 1);
  expect(before.buddy).toStrictEqual({
    denRoom: BUDDY_DEN_ROOM_AUTO,
    idleMinutes: BUDDY_IDLE_MINUTES_DEFAULT,
    hatchPrompt: 0,
    reactions: true,
    preset: null,
  });
});

test("a current-version settings blob written before the familiar's preset reads the field's own default", () => {
  // The backward step this change ships: a blob stamped at the current version whose buddy section has no `preset` key
  // gathers the field's default, so the addition costs no lift and no version move.
  const stored = parseUserSettings(
    {
      schemaVersion: USER_SETTINGS_SCHEMA_VERSION,
      buddy: { denRoom: BUDDY_DEN_ROOM_AUTO, idleMinutes: BUDDY_IDLE_MINUTES_DEFAULT, hatchPrompt: 0, reactions: true },
    },
    USER_SETTINGS_SCHEMA_VERSION,
  );
  expect(stored.buddy.preset).toBeNull();
});

test("a lower mood waits out the hold to the millisecond, and a treat as strong as the showing mood renews it", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("hold-edge", [
    { text: "Hi.", toolCalls: [], usage: USAGE },
    { text: "Hi again.", toolCalls: [], usage: USAGE },
  ]);
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: provider.execute, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const caller = await root.internalCallerFor((await root.actor()).id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  // The treat's mood outranks a talk's, so a talk waits out its hold; the clock is whole milliseconds.
  expect(BUDDY_MOOD_DEFS[BUDDY_EVENT_DEFS.fed.mood].priority).toBeGreaterThan(BUDDY_MOOD_DEFS[BUDDY_EVENT_DEFS.talk.mood].priority);

  await caller.buddy.feed(plainTreat(BUDDY_PET_DEFAULT));
  root.clock.advance(BUDDY_MOOD_HOLD_MS - 1);
  await caller.buddy.chat({ text: "One ms short of the hold." });
  expect((await caller.buddy.companion()).mood).toBe(BUDDY_EVENT_DEFS.fed.mood);
  root.clock.advance(1);
  await caller.buddy.chat({ text: "Exactly at the hold." });
  expect((await caller.buddy.companion()).mood).toBe(BUDDY_EVENT_DEFS.talk.mood);
});

test("a second treat inside the hold starts the mood's decay over, and the bond reaches a tier at its first experience", async () => {
  await using root = await createServerHarness({ startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const caller = await root.internalCallerFor((await root.actor()).id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });

  await caller.buddy.feed(plainTreat(BUDDY_PET_DEFAULT));
  root.clock.advance(BUDDY_MOOD_HOLD_MS - 1);
  await caller.buddy.feed(plainTreat(BUDDY_PET_DEFAULT));
  // The first treat's mood has run its decay by now; the second's, a hold later, has not.
  root.clock.advance(BUDDY_MOOD_DECAY_MS - BUDDY_MOOD_HOLD_MS + 1);
  expect((await caller.buddy.companion()).mood).toBe(BUDDY_EVENT_DEFS.fed.mood);

  // Treats until one short of the first tier, then the one that reaches it exactly.
  const treats = BUDDY_BOND_TIER_XP.acquaintance / BUDDY_EVENT_DEFS.fed.xp;
  expect(Number.isInteger(treats)).toBe(true);
  for (let fed = 2; fed < treats - 1; fed += 1) {
    await caller.buddy.feed(plainTreat(BUDDY_PET_DEFAULT));
  }
  expect((await caller.buddy.companion()).bond).toStrictEqual({
    xp: (treats - 1) * BUDDY_EVENT_DEFS.fed.xp,
    tier: "stranger",
    nextTierXp: BUDDY_BOND_TIER_XP.acquaintance,
  });
  await caller.buddy.feed(plainTreat(BUDDY_PET_DEFAULT));
  expect((await caller.buddy.companion()).bond).toStrictEqual({
    xp: BUDDY_BOND_TIER_XP.acquaintance,
    tier: "acquaintance",
    nextTierXp: BUDDY_BOND_TIER_XP.friend,
  });
});

test("the greeting counts the sessions whose head holds a proposal, not the sessions", async () => {
  await using root = await createServerHarness({ startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: ["workspace-write", HOST_COMMAND_ACTION.check, "propose", "settings"], connectionId: await buddyModel(caller) });
  await caller.buddy.startSession({ name: "empty" });
  const proposing = await caller.buddy.startSession({ name: "proposing" });
  await expect(caller.buddy.greet()).resolves.toMatchObject({ proposalsWaiting: 0 });

  const proposal = { changes: [{ section: "chat", key: "enterSends", value: false }] };
  const script = `mkdir -p "$(dirname /work/${BUDDY_SETTINGS_PROPOSAL_PATH})" && printf '%s' '${JSON.stringify(proposal)}' > /work/${BUDDY_SETTINGS_PROPOSAL_PATH}`;
  await expect(root.services.buddy.runWorkbench({ principal, sessionId: proposing.id, script })).resolves.toMatchObject({ kind: "finished", exitCode: 0 });
  expect((await caller.buddy.listProposals()).map((session) => session.id)).toStrictEqual([proposing.id]);
  await expect(caller.buddy.greet()).resolves.toMatchObject({ proposalsWaiting: 1 });
});
