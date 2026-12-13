// The familiar's idle quirks in the Den through the composed section door over a real root. Resting awake, it plays the
// quirks its bond tier has unlocked in turn: each tier's own and every lower tier's, never a higher tier's. A wander
// glides its slot along the floor and brings it back to its own place; reduced motion makes it jump.
// @subject packages/client/src/features/buddy/hooks/use-den-quirks.ts
// @subject packages/client/src/features/buddy/lib/den-model.ts
// @subject packages/client/src/features/buddy/components/den-room.tsx

import type { BuddyBondTier } from "@orb/contracts/buddy";
import {
  BUDDY_BOND_TIER_XP,
  BUDDY_BOND_TIERS,
  BUDDY_EVENT_DEFS,
  BUDDY_MOOD_DEFS,
  BUDDY_MOODS,
  BUDDY_PET_DEFAULT,
  buddyFavouriteFood,
} from "@orb/contracts/buddy";
import { MS_PER_SECOND } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/ct-corpus";
import { nonEmpty } from "@orb/testkit/iso";
import type { Locator, Page } from "@playwright/test";
import { DEN_DEFAULT_PET_NAME } from "#client/features/buddy/lib/buddy-copy.ts";
import type { DenQuirkStep } from "#client/features/buddy/lib/den-model.ts";
import { DEN_POSE_STEP_MS, DEN_QUIRK_EVERY_MS, DEN_QUIRKS } from "#client/features/buddy/lib/den-model.ts";
import { DEN_FIXED_SLOTS } from "#client/features/buddy/lib/den-rooms.ts";
import type { Caller, CorpusPlayback } from "./_buddy-world.ts";
import { buddyCorpusHarness, DEN_PROCEDURES, denViewport, hatchedUser, serveDenDoors } from "./_buddy-world.ts";
import type { DenStory } from "./_shell-stories.tsx";

const STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const WIDTH = 1280;

const pet = (page: Page): Locator => page.getByRole("img", { name: DEN_DEFAULT_PET_NAME, exact: true });
const familiarSlot = (page: Page): Locator => page.locator('[data-scene-slot="familiar"]');

// A hatched member whose familiar has just reached `tier`, through the favourite food's treats.
async function denAtTier(page: Page, corpus: CorpusPlayback, tier: BuddyBondTier): Promise<{ readonly caller: Caller } & AsyncDisposable> {
  const root = await buddyCorpusHarness(() => {
    throw new Error("quirks never call the model");
  });
  const caller = await hatchedUser(root, "instanceOwner");
  await caller.buddy.startSession({ name: "Quirks" });
  const food = buddyFavouriteFood(BUDDY_PET_DEFAULT);
  for (let xp = 0; xp < BUDDY_BOND_TIER_XP[tier]; xp += BUDDY_EVENT_DEFS["fed-favourite"].xp) {
    await caller.buddy.feed({ food });
  }
  expect((await caller.buddy.companion()).bond.tier).toBe(tier);
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  return {
    caller,
    [Symbol.asyncDispose]: async (): Promise<void> => {
      await root[Symbol.asyncDispose]();
    },
  };
}

// The pose each quirk opens with, which no other quirk opens with, so the opening names the quirk.
const opening = (tier: BuddyBondTier): readonly string[] => DEN_QUIRKS[tier].map((quirk) => quirk[0].pose);

// The pet plays `quirk` from its rest: the rest is skipped, then each step's pose and place shows in turn, then the pet
// is back at rest. An installed clock flows, so the steps play at their own pace while the expects poll each one; only
// the long rest is jumped. The rest's timer is armed by an effect after the rest paints, so a jump that lands first
// misses it and is tried again.
async function playsQuirk(page: Page, quirk: readonly DenQuirkStep[], rest: string): Promise<void> {
  await expect(async () => {
    await page.clock.fastForward(DEN_QUIRK_EVERY_MS);
    await expect(pet(page)).not.toHaveAttribute("data-pose", rest, { timeout: DEN_POSE_STEP_MS });
  }).toPass();
  for (const step of quirk) {
    await expect(pet(page)).toHaveAttribute("data-pose", step.pose);
    await expect(familiarSlot(page)).toHaveCSS("--orb-slot-x", String(DEN_FIXED_SLOTS.familiar.box.x - step.left));
  }
  await expect(pet(page)).toHaveAttribute("data-pose", rest);
  await expect(familiarSlot(page)).toHaveCSS("--orb-slot-x", String(DEN_FIXED_SLOTS.familiar.box.x));
}

test("every tier's quirk openings are distinct and no mood's pose, so an opening names its quirk apart from the rest", () => {
  const all = BUDDY_BOND_TIERS.flatMap(opening);
  expect(new Set(all).size).toBe(all.length);
  const resting = new Set<string>(BUDDY_MOODS.map((mood) => BUDDY_MOOD_DEFS[mood].pose));
  expect(nonEmpty(all).filter((pose) => resting.has(pose))).toStrictEqual([]);
});

for (const tier of BUDDY_BOND_TIERS) {
  test(`a familiar at the ${tier} tier plays its own and every lower tier's quirks in turn, and never a higher tier's`, async ({ corpus, mount, page }) => {
    // Every step plays at its own pace: a long run at the higher tiers.
    test.slow();
    await page.clock.install();
    await using den = await denAtTier(page, corpus, tier);
    const { pose: rest } = await den.caller.buddy.companion();
    await denViewport(page, WIDTH);
    await mount<typeof DenStory>(STORY, {});
    await expect(pet(page)).toHaveAttribute("data-pose", rest);
    const reached = BUDDY_BOND_TIERS.slice(0, BUDDY_BOND_TIERS.indexOf(tier) + 1).flatMap(
      (unlocked): readonly (readonly DenQuirkStep[])[] => DEN_QUIRKS[unlocked],
    );
    // A full round and the first quirk again, in table order: every unlocked quirk shows, and no higher one does.
    for (const quirk of [...reached, ...reached.slice(0, 1)]) {
      await playsQuirk(page, quirk, rest);
    }
  });
}

test("a wander glides the familiar's slot along the floor: its slot eases to the new place instead of jumping", async ({ corpus, mount, page }) => {
  await page.emulateMedia({ colorScheme: "dark", contrast: "no-preference", forcedColors: "none", reducedMotion: "no-preference" });
  await page.clock.install();
  await using den = await denAtTier(page, corpus, "acquaintance");
  const { pose: rest } = await den.caller.buddy.companion();
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  // The stranger tier's quirk comes first and stays in place; the acquaintance tier's stroll follows it.
  const [look] = DEN_QUIRKS.stranger;
  await playsQuirk(page, look, rest);
  await expect(familiarSlot(page)).toHaveCSS("transition-property", "inset-inline-start");
  await expect(familiarSlot(page)).toHaveCSS("transition-duration", `${String(DEN_POSE_STEP_MS / MS_PER_SECOND)}s`);
  const [stroll] = DEN_QUIRKS.acquaintance;
  await playsQuirk(page, stroll, rest);
  // Reduced motion: the slot jumps to each place.
  await page.emulateMedia({ colorScheme: "dark", contrast: "no-preference", forcedColors: "none", reducedMotion: "reduce" });
  await expect(familiarSlot(page)).toHaveCSS("transition-property", "none");
});
