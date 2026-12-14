// @subject packages/server/src/domain/buddy/verbs/companion.ts
// @subject packages/server/src/domain/buddy/substrate/reactions.ts
// @subject packages/server/src/domain/buddy/persistence/companion.ts
// The familiar's care through the composed root and the tRPC door: a treat names its food, and one food of the menu is the
// familiar's favourite, which draws a bigger reaction while every other food still gives the plain treat's, with
// nothing ever taken away. Playing with its toy grows Mischief, so ordinary play can make Mischief its strongest stat
// and the Den's own room follows it to the playroom. A return past the idle timer tells one warm story of what the
// familiar did and moves no stat, bond or line; the mood settles by its own decay, never by the read; a quick return
// tells none.

import { spawn } from "node:child_process";
import type { BuddyCompanionView, BuddyFood, BuddyStat } from "@orb/contracts/buddy";
import { BUDDY_EVENT_DEFS, BUDDY_FOODS, BUDDY_STAT_ROOM, BUDDY_STATS, buddyDenRoomOf } from "@orb/contracts/buddy";
import { MS_PER_MINUTE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
} from "@orb/testkit/node/composed";
import { BUDDY_MOOD_DECAY_MS, BUDDY_MOOD_HOLD_MS } from "#server/domain/buddy/substrate/index.ts";
import { AWAY_STORIES } from "#server/domain/buddy/substrate/reaction-pools.ts";
import { buddyModel } from "../buddy-model.ts";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

// No case reaches a model: care is host events and pool lines.
async function careRoot(): Promise<ServerTestHarness> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => {
      throw new Error("the familiar's care reached a model");
    },
  });
  await using construction = new AsyncDisposableStack();
  const root = construction.use(await createServerHarness({ pluginSpawn: spawn, providerFetch: provider.execute, startJobs: false }));
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  construction.move();
  return root;
}

async function hatchedCaller(root: ServerTestHarness): Promise<Caller> {
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  return caller;
}

// What a treat changed: the experience it added, the mood it left, and how each stat moved.
interface Effect {
  readonly xp: number;
  readonly mood: BuddyCompanionView["mood"];
  readonly stats: Readonly<Record<(typeof BUDDY_STATS)[number], number>>;
}

function effectOf(before: BuddyCompanionView, after: BuddyCompanionView): Effect {
  const grew = (stat: BuddyStat): number => after.stats[stat] - before.stats[stat];
  return {
    xp: after.bond.xp - before.bond.xp,
    mood: after.mood,
    stats: { lore: grew("lore"), wit: grew("wit"), warmth: grew("warmth"), mischief: grew("mischief"), focus: grew("focus") },
  };
}

test("one food is the familiar's favourite and draws the bigger reaction; every other food gives the plain treat's and takes nothing", async () => {
  await using root = await careRoot();
  const caller = await hatchedCaller(root);
  const served = async (food: BuddyFood): Promise<Effect> => {
    // Past the last treat's hold, so each treat's own mood shows.
    root.clock.advance(BUDDY_MOOD_HOLD_MS);
    const before = await caller.buddy.companion();
    await caller.buddy.feed({ food });
    return effectOf(before, await caller.buddy.companion());
  };
  const effects = new Map<BuddyFood, Effect>();
  for (const food of BUDDY_FOODS) {
    effects.set(food, await served(food));
  }
  const favourite = BUDDY_EVENT_DEFS["fed-favourite"];
  const plain = BUDDY_EVENT_DEFS.fed;
  const loved = [...effects].filter(([, effect]) => effect.xp === favourite.xp).map(([food]) => food);
  expect(loved).toHaveLength(1);
  const [best] = loved;
  for (const [food, effect] of effects) {
    const def = food === best ? favourite : plain;
    expect({ food, effect }).toStrictEqual({
      food,
      effect: { xp: def.xp, mood: def.mood, stats: Object.fromEntries(BUDDY_STATS.map((stat) => [stat, stat === def.stat ? 1 : 0])) },
    });
  }
  // The favourite is the familiar's own and stays: it draws the same reaction again.
  expect(await served(best ?? BUDDY_FOODS[0])).toMatchObject({ xp: favourite.xp, mood: favourite.mood });
  // The treats were said in the history: each event once per cooldown, starting with the first served.
  const [first] = BUDDY_FOODS;
  expect((await caller.buddy.companion()).reactions.at(-1)?.event).toBe(first === best ? "fed-favourite" : "fed");
});

test("playing with the toy grows Mischief and bond and leaves the familiar playful", async () => {
  await using root = await careRoot();
  const caller = await hatchedCaller(root);
  const before = await caller.buddy.companion();
  await caller.buddy.play();
  const played = BUDDY_EVENT_DEFS.played;
  expect(effectOf(before, await caller.buddy.companion())).toStrictEqual({
    xp: played.xp,
    mood: played.mood,
    stats: Object.fromEntries(BUDDY_STATS.map((stat) => [stat, stat === played.stat ? 1 : 0])),
  });
  expect((await caller.buddy.companion()).reactions.map((reaction) => reaction.event)).toStrictEqual(["played"]);
});

test("ordinary play makes Mischief the familiar's strongest stat, and the Den's own room follows it to the playroom", async () => {
  await using root = await careRoot();
  const caller = await hatchedCaller(root);
  const { stats } = await caller.buddy.companion();
  const playroom = BUDDY_STAT_ROOM.mischief;
  expect(buddyDenRoomOf(stats)).not.toBe(playroom);
  // One play past the strongest other stat puts Mischief alone at the top.
  const others = Math.max(...BUDDY_STATS.filter((stat) => stat !== "mischief").map((stat) => stats[stat]));
  for (let plays = stats.mischief; plays <= others; plays += 1) {
    await caller.buddy.play();
  }
  const after = (await caller.buddy.companion()).stats;
  expect(after.mischief).toBe(others + 1);
  expect(buddyDenRoomOf(after)).toBe(playroom);
});

// The user's own idle timer, short of the mood's decay, so a mood a treat set still shows at the return.
const IDLE_MINUTES = 5;

async function fedThenAway(root: ServerTestHarness, awayMinutes: number): Promise<{ readonly caller: Caller; readonly left: BuddyCompanionView }> {
  const caller = await hatchedCaller(root);
  await caller.settings.updateUserSettingsSection({ section: "buddy", patch: { idleMinutes: IDLE_MINUTES } });
  await caller.buddy.greet();
  await caller.buddy.feed({ food: BUDDY_FOODS[0] });
  const left = await caller.buddy.companion();
  root.clock.advance(awayMinutes * MS_PER_MINUTE);
  return { caller, left };
}

test("a return past the idle timer tells one warm story and moves no stat, bond or line; the mood is left to its own decay", async () => {
  await using root = await careRoot();
  const { caller, left } = await fedThenAway(root, IDLE_MINUTES + 1);
  // Positive control: the treat's mood still shows at the return, so a settle would have been visible.
  expect(left.mood).not.toBe("content");
  const top = Math.max(...BUDDY_STATS.map((stat) => left.stats[stat]));
  const [strongest] = BUDDY_STATS.filter((stat) => left.stats[stat] === top);
  const { story } = await caller.buddy.greet();
  expect(AWAY_STORIES[strongest ?? "focus"]).toContain(story);
  const back = await caller.buddy.companion();
  // The read moves nothing: the mood still shows at its own decay (15 minutes), never at the greeting.
  expect(back).toMatchObject({ mood: left.mood, stats: left.stats, bond: left.bond, reactions: left.reactions });
  // A second greet reads the same last activity, so it tells the same story: opening the Den writes nothing.
  await expect(caller.buddy.greet()).resolves.toMatchObject({ story });
  root.clock.advance(BUDDY_MOOD_DECAY_MS);
  expect((await caller.buddy.companion()).mood).toBe("content");
});

test("a quick return tells no story and leaves the mood the treat set", async () => {
  await using root = await careRoot();
  const { caller, left } = await fedThenAway(root, IDLE_MINUTES - 1);
  await expect(caller.buddy.greet()).resolves.toMatchObject({ story: null });
  expect(await caller.buddy.companion()).toMatchObject({ mood: left.mood, stats: left.stats, bond: left.bond });
});
