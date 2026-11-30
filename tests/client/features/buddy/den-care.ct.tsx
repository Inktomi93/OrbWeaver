// The familiar's care in the Den through the composed section door over a real root. A treat names its food from a menu:
// the plain food plays the eating pose and the favourite plays eating then happy, each standing its food in the room's
// food slot; play plays running then happy. The mute writes the reactions setting, so it holds across a remount, and
// while the session's model is at work the bubble keeps to the mood's own line instead of the newest reaction.
// @subject packages/client/src/features/buddy/components/den-care.tsx
// @subject packages/client/src/features/buddy/hooks/use-den-care.ts
// @subject packages/client/src/features/buddy/components/den-perch.tsx

import type { BuddyFood } from "@orb/contracts/buddy";
import { BUDDY_EVENT_DEFS, BUDDY_FOODS, BUDDY_PET_DEFAULT, buddyFavouriteFood } from "@orb/contracts/buddy";
import { routeTrpc, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { present } from "@orb/testkit/iso";
import { COZY_PIXEL_ART } from "@orb/ui/cozy-pixel";
import type { Locator, Page } from "@playwright/test";
import { DEN_DEFAULT_PET_NAME, DEN_MOOD_LINE, DEN_MUTE_ACTION, DEN_MUTE_FAILED, DEN_PLAY_ACTION } from "#client/features/buddy/lib/buddy-copy.ts";
import { DEN_CARE_POSES, DEN_FOOD_ART } from "#client/features/buddy/lib/den-model.ts";
import type { Caller } from "./_buddy-world.ts";
import { buddyHarness, DEN_PROCEDURES, giveTreat, hatchedUser, PLAIN_FOOD, serveDenDoors } from "./_buddy-world.ts";
import type { DenStory } from "./_den-stories.tsx";

const STORY = "tests/client/features/buddy/_den-stories/DenStory";
const WIDTH = 960;
const FAVOURITE: BuddyFood = buddyFavouriteFood(BUDDY_PET_DEFAULT);

// The mute is the buddy section's `reactions` patch (the same write as the Reactions switch).
function isMuteWrite(write: unknown): boolean {
  return (
    typeof write === "object" &&
    write !== null &&
    "section" in write &&
    write.section === "buddy" &&
    "patch" in write &&
    typeof write.patch === "object" &&
    write.patch !== null &&
    "reactions" in write.patch
  );
}

async function careDen(page: Page, refuseMute = false): Promise<{ readonly caller: Caller } & AsyncDisposable> {
  const root = await buddyHarness(() => {
    throw new Error("care never calls the model");
  });
  const caller = await hatchedUser(root, "member");
  await caller.buddy.startSession({ name: "Care" });
  const doors = [...DEN_PROCEDURES, "buddy.feed", "buddy.play"] as const;
  if (refuseMute) {
    // Only the mute's own write is refused before the server sees it; every other settings write reaches the real server.
    const settingsWrite = "settings.updateUserSettingsSection";
    await routeTrpc(page, {
      ...serveCorpusProcedures(
        caller,
        doors.filter((door) => door !== settingsWrite),
      ),
      ...serveCorpusProcedures(caller, [settingsWrite], (write) => (isMuteWrite(write) ? trpcError({ code: "INTERNAL_SERVER_ERROR" }) : undefined)),
    });
  } else {
    await serveDenDoors(page, caller, doors);
  }
  return {
    caller,
    [Symbol.asyncDispose]: async (): Promise<void> => {
      await root[Symbol.asyncDispose]();
    },
  };
}

const pet = (page: Page): Locator => page.getByRole("img", { name: DEN_DEFAULT_PET_NAME, exact: true });
const foodSlot = (page: Page): Locator => page.locator('[data-scene-slot="food"] [data-slot="sprite"]');

// The pet plays each pose of `poses` in order, then returns to `rest`.
async function playsInOrder(page: Page, poses: readonly string[], rest: string): Promise<void> {
  for (const pose of poses) {
    await expect(pet(page)).toHaveAttribute("data-pose", pose);
  }
  await expect(pet(page)).toHaveAttribute("data-pose", rest);
}

test("the plain food plays the eating pose and the favourite plays eating then happy, each standing in the food slot", async ({ mount, page }) => {
  await using den = await careDen(page);
  await mount<typeof DenStory>(STORY, { width: WIDTH });
  await expect(foodSlot(page)).toHaveCount(0);

  await giveTreat(page, PLAIN_FOOD);
  // After the care the pet returns to the pose of the mood the treat left.
  await expect.poll(async () => (await den.caller.buddy.companion()).reaction?.event).toBe("fed");
  await playsInOrder(page, DEN_CARE_POSES.fed, (await den.caller.buddy.companion()).pose);
  await expect(foodSlot(page)).toHaveCount(1);

  await giveTreat(page, FAVOURITE);
  await expect.poll(async () => (await den.caller.buddy.companion()).mood).toBe(BUDDY_EVENT_DEFS["fed-favourite"].mood);
  await playsInOrder(page, DEN_CARE_POSES["fed-favourite"], (await den.caller.buddy.companion()).pose);
  // The slot's art is the served food's, and no two foods share art, so the art names the food.
  expect(new Set(BUDDY_FOODS.map((food) => DEN_FOOD_ART[food])).size).toBe(BUDDY_FOODS.length);
  // The bundler serves the art under its file's stem plus a content hash.
  const stem = present(COZY_PIXEL_ART[DEN_FOOD_ART[FAVOURITE]].url.split("/").at(-1)).replace(/\.png$/u, "");
  await expect(foodSlot(page)).toHaveCSS("background-image", new RegExp(`/${stem}-[^/]+\\.png`, "u"));
});

test("play plays running then happy and grows the familiar's Mischief", async ({ mount, page }) => {
  await using den = await careDen(page);
  const before = await den.caller.buddy.companion();
  await mount<typeof DenStory>(STORY, { width: WIDTH });
  await page.getByRole("button", { name: DEN_PLAY_ACTION, exact: true }).click();
  await expect.poll(async () => (await den.caller.buddy.companion()).stats.mischief).toBe(before.stats.mischief + 1);
  await playsInOrder(page, DEN_CARE_POSES.played, (await den.caller.buddy.companion()).pose);
});

test("the mute holds across a remount, and muted a treat says no line", async ({ mount, page }) => {
  await using den = await careDen(page);
  const mounted = await mount<typeof DenStory>(STORY, { width: WIDTH });
  const mute = page.getByRole("button", { name: DEN_MUTE_ACTION, exact: true });
  await expect(mute).toHaveAttribute("aria-pressed", "false");
  await mute.click();
  await expect.poll(async () => (await den.caller.settings.getUserSettings()).config.buddy.reactions).toBe(false);
  await mounted.unmount();

  await mount<typeof DenStory>(STORY, { width: WIDTH });
  await expect(mute).toHaveAttribute("aria-pressed", "true");
  await giveTreat(page);
  await expect(page.getByText(DEN_MOOD_LINE.playful, { exact: true })).toBeVisible();
  expect((await den.caller.buddy.companion()).reactions).toStrictEqual([]);
});

test("a refused mute says so in its own words and leaves the familiar unmuted", async ({ mount, page }) => {
  await using den = await careDen(page, true);
  await mount<typeof DenStory>(STORY, { width: WIDTH });
  const mute = page.getByRole("button", { name: DEN_MUTE_ACTION, exact: true });
  await mute.click();
  await expect(page.getByText(DEN_MUTE_FAILED, { exact: true })).toBeVisible();
  await expect(mute).toHaveAttribute("aria-pressed", "false");
  expect((await den.caller.settings.getUserSettings()).config.buddy.reactions).toBe(true);
});

test("while the session's model is at work the bubble keeps to the mood's line, not the newest reaction", async ({ mount, page }) => {
  await using den = await careDen(page);
  await den.caller.buddy.feed({ food: PLAIN_FOOD });
  const fed = await den.caller.buddy.companion();
  const [session] = await den.caller.buddy.listSessions();
  // The harness runs no jobs, so the build stays queued: its model is about to stream.
  await den.caller.buddy.send({ sessionId: present(session).id, text: "Count." });
  await mount<typeof DenStory>(STORY, { width: WIDTH });
  await expect(page.getByText(DEN_MOOD_LINE[(await den.caller.buddy.companion()).mood], { exact: true })).toBeVisible();
  await expect(page.getByText(present(fed.reaction).line, { exact: true })).toHaveCount(0);
});
