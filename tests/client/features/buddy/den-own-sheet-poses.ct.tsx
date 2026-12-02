// The Den plays a made-your-own sheet from the row each pose owns: asleep sleeps from the sleeping row, a treat eats from
// the eating row, and a resting familiar's sitting quirk sits from the sitting row, both facing poses sharing it. Each
// case names the sprite's pose and the row its background sits on, and proves the drawn sheet is the pack in use. The
// asleep case also proves the visit greeting is a read: opening the Den leaves the sleeping row asleep.
// @subject packages/client/src/features/buddy/lib/den-pet.ts
// @subject packages/client/src/features/buddy/lib/den-model.ts
// @subject packages/contracts/src/buddy/index.ts

import type { BuddyPose } from "@orb/contracts/buddy";
import { BUDDY_OWN_PET_PACK, BUDDY_OWN_SHEET_ATLAS, BUDDY_OWN_SHEET_GRID, BUDDY_OWN_SHEET_POSES, BUDDY_OWN_SHEET_ROWS } from "@orb/contracts/buddy";
import { ID_PREFIX } from "@orb/kit/ids";
import { MS_PER_MINUTE } from "@orb/kit/time";
import type { TrpcRecorder } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makeSizedImageBytes, seedAsset } from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import { DEN_DEFAULT_PET_NAME } from "#client/features/buddy/lib/buddy-copy.ts";
import { DEN_POSE_STEP_MS, DEN_QUIRK_EVERY_MS, DEN_QUIRKS } from "#client/features/buddy/lib/den-model.ts";
import type { Caller, CorpusPlayback } from "./_buddy-world.ts";
import { buddyCorpusHarness, DEN_PROCEDURES, denViewport, giveTreat, hatchedUser, serveDenDoors } from "./_buddy-world.ts";
import type { DenStory } from "./_shell-stories.tsx";

const STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const WIDTH = 1280;
// The asset read builds the drawn sheet's URL; the treat's door is the one care action the eat case takes.
const DOORS = [...DEN_PROCEDURES, "assets.resolveBlobRefs", "buddy.feed"] as const;

const pet = (page: Page): Locator => page.getByRole("img", { name: DEN_DEFAULT_PET_NAME, exact: true });

// The vertical background offset the sprite shows for a pose's row, by the same math the sprite itself uses: the last
// row sits at 100%.
function rowPosition(pose: BuddyPose): number {
  const row = BUDDY_OWN_SHEET_ROWS.indexOf(BUDDY_OWN_SHEET_POSES[pose]);
  return (row * 100) / (BUDDY_OWN_SHEET_ATLAS.rows - 1);
}

// The sprite's computed row offset. The browser serializes the percentage to a fixed number of decimals, so the case
// compares the numbers rather than their spelling.
async function shownRow(page: Page): Promise<number> {
  const value = await pet(page).evaluate((node) => getComputedStyle(node).backgroundPositionY);
  return Number.parseFloat(value);
}

// The sprite shows `pose`, and its background sits on that pose's own row of the sheet.
function expectPose(page: Page, pose: BuddyPose): Promise<void> {
  return expect(pet(page)).toHaveAttribute("data-pose", pose);
}

async function expectRow(page: Page, pose: BuddyPose): Promise<void> {
  await expect.poll(async () => shownRow(page)).toBeCloseTo(rowPosition(pose), 3);
}

// The background is the drawn sheet `hash` names, not the placeholder.
function expectSheet(page: Page, hash: string): Promise<void> {
  return expect(pet(page)).toHaveCSS("background-image", new RegExp(`/api/blob/${hash}`, "u"));
}

interface OwnSheetDen extends AsyncDisposable {
  readonly caller: Caller;
  readonly hash: string;
  /** The served doors' recorder: the asleep case waits for the visit greeting to land before it reads the pose. */
  readonly recorder: TrpcRecorder;
}

// A hatched owner whose familiar wears a drawn sheet of the pose grid's size, seeded on the root.
async function denWithSheet(page: Page, corpus: CorpusPlayback, asleep = false): Promise<OwnSheetDen> {
  const root = await buddyCorpusHarness(() => {
    throw new Error("the Den's own rows never call the model");
  });
  const caller = await hatchedUser(root, "instanceOwner");
  const grid = BUDDY_OWN_SHEET_GRID;
  const { stored } = await seedAsset(root, {
    automationDepth: 0,
    principal: await root.principalFor(root.ownerId),
    bytes: makeSizedImageBytes(root.idSource.typeId(ID_PREFIX.asset), grid.columns * grid.cellWidth, grid.rows * grid.cellHeight),
    kind: "generated",
    mime: "image/png",
  });
  await caller.buddy.setPet({ pet: { pack: BUDDY_OWN_PET_PACK, sheetAssetId: stored.assetId } });
  await caller.buddy.startSession({ name: "Own rows" });
  if (asleep) {
    await caller.settings.updateUserSettingsSection({ section: "buddy", patch: { idleMinutes: 1 } });
    // Past the user's idle timer, so the first companion read is asleep.
    root.clock.advance(2 * MS_PER_MINUTE);
  }
  const recorder = await serveDenDoors({ page, corpus }, caller, DOORS);
  return {
    caller,
    hash: stored.hash,
    recorder,
    [Symbol.asyncDispose]: async (): Promise<void> => {
      await root[Symbol.asyncDispose]();
    },
  };
}

test("asleep, the drawn sheet sleeps from its sleeping row, and opening the Den moves no companion write", async ({ corpus, mount, page }) => {
  await using den = await denWithSheet(page, corpus, true);
  // Positive control: the familiar is asleep before the Den opens, so a greeting that stamped the visit would wake it.
  expect((await den.caller.buddy.companion()).asleep).toBe(true);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  // The mount fires the visit's greeting; wait for it to land, so the pose and the state below are read after it. The
  // dev shell may mount the band twice, so the count is "at least one" — every greeting is a read.
  await expect.poll(() => den.recorder.count("buddy.greet")).toBeGreaterThanOrEqual(1);
  await expectPose(page, "sleeping");
  // The read the surface painted from still says asleep after the greeting: the visit moved no sleep anchor, so the
  // sleeping row is the state, not a frame of some care.
  expect((await den.caller.buddy.companion()).asleep).toBe(true);
  await expectRow(page, "sleeping");
  await expectSheet(page, den.hash);
});

test("a treat eats from the drawn sheet's eating row", async ({ corpus, mount, page }) => {
  await using den = await denWithSheet(page, corpus);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  // The drawn sheet is the pack in use before care starts, so the eat case below is not the placeholder's row.
  await expectSheet(page, den.hash);

  await giveTreat(page);
  // The treat can land as `fed` or as `fed-favourite`; this case proves the drawn sheet's eating row, not which branch the
  // host chose, so the event only has to be the treat landing.
  await expect.poll(async () => (await den.caller.buddy.companion()).reaction?.event).toMatch(/^fed/);
  await expectPose(page, "eating");
  await expectRow(page, "eating");
  await expectSheet(page, den.hash);
  // The care ends, and the familiar stands back at its mood's own pose.
  await expect(pet(page)).toHaveAttribute("data-pose", (await den.caller.buddy.companion()).pose);
});

test("a sitting quirk sits from the drawn sheet's sitting row, both facing poses sharing it", async ({ corpus, mount, page }) => {
  await page.clock.install();
  await using den = await denWithSheet(page, corpus);
  const { pose: rest } = await den.caller.buddy.companion();
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await expectSheet(page, den.hash);

  // The rest's timer is armed by an effect after the rest paints, so a jump that lands first is tried again.
  await expect(async () => {
    await page.clock.fastForward(DEN_QUIRK_EVERY_MS);
    await expect(pet(page)).not.toHaveAttribute("data-pose", rest, { timeout: DEN_POSE_STEP_MS });
  }).toPass();
  const [look] = DEN_QUIRKS.stranger;
  for (const step of look) {
    await expectPose(page, step.pose);
    await expectRow(page, step.pose);
  }
  await expect(pet(page)).toHaveAttribute("data-pose", rest);
});
