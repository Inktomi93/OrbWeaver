// The Den's room through the composed section door over a real root: a layered pixel scene whose layers stack in
// their depth order, whose props never touch the familiar's slot, and whose art pixels are whole CSS pixels at phone and
// desktop widths. Its surfaces take the active theme's colors, the room follows the familiar's strongest stat as host
// events grow it, and a room the user picks in the familiar's settings is read back after a reload.
// @subject packages/client/src/features/buddy/components/den-room.tsx
// @subject packages/ui/src/primitives/pixel-scene/pixel-scene.tsx

import { BUDDY_PET_PACKS, BUDDY_STAT_ROOM, BUDDY_STATS } from "@orb/contracts/buddy";
import { BUDDY_DEN_ROOMS } from "@orb/contracts/settings";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { expect, test } from "@orb/testkit/ct-corpus";
import { DARK_CUSTOM_THEME, LIGHT_TONE_THEME, nonEmpty, present } from "@orb/testkit/iso";
import { PIXEL_SCENE_DEPTHS } from "@orb/ui/pixel-scene";
import { TOKENS } from "@orb/ui/tokens";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { DEN_DEFAULT_PET_NAME, DEN_FEED_ACTION, DEN_OPEN_SETTINGS, DEN_PLAY_ACTION, DEN_ROOM_LABEL } from "#client/features/buddy/lib/buddy-copy.ts";
import { DEN_STAGE, denRoomSlots } from "#client/features/buddy/lib/den-rooms.ts";
import type { Caller, CorpusPlayback } from "./_buddy-world.ts";
import { buddyCorpusHarness, DEN_PROCEDURES, denViewport, giveTreat, hatchedUser, serveDenDoors, showFamiliarPane } from "./_buddy-world.ts";
import type { DenStory } from "./_shell-stories.tsx";

const STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const DESKTOP = 1280;
const PHONES = [360, 390] as const;
const MEDIA = { colorScheme: "dark", contrast: "no-preference", forcedColors: "none", reducedMotion: "reduce" } as const;
const ROOM_FIELD = CONFIG_CATALOG.buddy.den.settings.room.label;

// A hatched member with one session, so the Den draws its band. The hatch's default temperament makes focus the top stat.
async function denWithSession(page: Page, corpus: CorpusPlayback): Promise<{ readonly caller: Caller } & AsyncDisposable> {
  const root = await buddyCorpusHarness(() => {
    throw new Error("the room never calls the model");
  });
  const caller = await hatchedUser(root, "instanceOwner");
  await caller.buddy.startSession({ name: "Room" });
  await serveDenDoors({ page, corpus }, caller, [...DEN_PROCEDURES, "buddy.feed", "buddy.play"]);
  return {
    caller,
    [Symbol.asyncDispose]: async (): Promise<void> => {
      await root[Symbol.asyncDispose]();
    },
  };
}

const scene = (page: Page): Locator => page.locator('[data-slot="den-band"] [data-slot="pixel-scene"]');
// The wall is the back layer's first surface: its figure names the room.
const wall = (page: Page): Locator => scene(page).locator('[data-slot="pixel-scene-layer"][data-depth="back"] > [data-slot="pixel-scene-slot"]').first();
const wallOf = (room: (typeof BUDDY_DEN_ROOMS)[number]): string => {
  const first = denRoomSlots(room)[0];
  if (first?.kind !== "surface") {
    throw new Error("a room starts with its wall");
  }
  return first.paint.shape;
};

// Each picture lands in the run's output directory for the rendered review.
async function shoot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await scene(page).screenshot({ path: testInfo.outputPath(`cb-den-${name}.png`) });
}

test.use({ viewport: { width: 1100, height: 1400 } });

test("the layers stack in depth order and the familiar paints over the rug it stands on", async ({ corpus, mount, page }) => {
  await page.emulateMedia(MEDIA);
  await using _den = await denWithSession(page, corpus);
  await denViewport(page, DESKTOP);
  await mount<typeof DenStory>(STORY, {});
  await expect(scene(page)).toBeVisible();
  // Each layer is its own stacking context, drawn in depth order, so document order is paint order.
  const order = await scene(page)
    .locator('[data-slot="pixel-scene-layer"]')
    .evaluateAll((layers) => layers.map((layer) => ({ depth: layer.getAttribute("data-depth"), isolated: getComputedStyle(layer).isolation === "isolate" })));
  expect(order).toEqual(PIXEL_SCENE_DEPTHS.map((depth) => ({ depth, isolated: true })));
  // What the eye sees at the familiar's feet is the familiar, not the rug beneath it; at a shelf's art it is the art, not
  // the wall behind it.
  const onTop = (target: Locator): Promise<boolean> =>
    target.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height - 2);
      return top === node || node.contains(top);
    });
  expect(await onTop(page.getByRole("img", { name: DEN_DEFAULT_PET_NAME, exact: true }).first())).toBe(true);
  expect(await onTop(scene(page).locator('[data-depth="mid"] [data-scene-slot="prop"] [data-slot="sprite"]').first())).toBe(true);
});

for (const width of [...PHONES, DESKTOP]) {
  test(`at ${String(width)}px every art pixel is whole, the stage fits, and no prop touches the familiar's slot`, async ({ corpus, mount, page }, testInfo) => {
    await page.emulateMedia(MEDIA);
    await using _den = await denWithSession(page, corpus);
    await denViewport(page, width);
    await mount<typeof DenStory>(STORY, {});
    await showFamiliarPane(page);
    await expect(scene(page)).toBeVisible();
    const geometry = await scene(page).evaluate((root, stage) => {
      const window = root.querySelector('[data-slot="pixel-scene-window"]');
      if (window === null) {
        throw new Error("no stage");
      }
      const unit = Number.parseFloat(getComputedStyle(window).getPropertyValue("--pixel-unit"));
      const box = window.getBoundingClientRect();
      return { unit, width: box.width, stageWidth: stage.w * unit, rootWidth: root.getBoundingClientRect().width };
    }, DEN_STAGE);
    expect(Number.isInteger(geometry.unit)).toBe(true);
    expect(geometry.unit).toBeGreaterThanOrEqual(1);
    expect(geometry.width).toBe(geometry.stageWidth);
    expect(geometry.width).toBeLessThanOrEqual(geometry.rootWidth);
    const familiar = await scene(page).locator('[data-scene-slot="familiar"]').boundingBox();
    const props = await scene(page)
      .locator('[data-scene-slot="prop"], [data-scene-slot="toy"], [data-scene-slot="food"], [data-scene-slot="cocoon"]')
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const box = node.getBoundingClientRect();
          return { x: box.x, y: box.y, width: box.width, height: box.height };
        }),
      );
    if (familiar === null) {
      throw new Error("the familiar's slot did not lay out");
    }
    expect(props.length).toBeGreaterThan(0);
    const touching = nonEmpty(props).filter(
      (box) => box.x < familiar.x + familiar.width && familiar.x < box.x + box.width && box.y < familiar.y + familiar.height && familiar.y < box.y + box.height,
    );
    expect(touching).toEqual([]);
    // Nothing in the familiar's band spills sideways out of its pane.
    const overflow = await page.locator('[data-slot="den-band"]').evaluate((host) => host.scrollWidth - host.clientWidth);
    expect(overflow).toBe(0);
    await shoot(page, testInfo, `bounds-${String(width)}`);
  });
}

test("the room takes the active theme's colors: a seed palette and a custom theme each recolor its wall", async ({ corpus, mount, page }, testInfo) => {
  await page.emulateMedia(MEDIA);
  await using _den = await denWithSession(page, corpus);
  const colors = (): Promise<{ wall: string; floor: string }> =>
    scene(page).evaluate((root) => {
      const slots = root.querySelectorAll('[data-slot="pixel-scene-layer"][data-depth="back"] > [data-slot="pixel-scene-slot"]');
      const color = (index: number): string => {
        const node = slots[index];
        if (node === undefined) {
          throw new Error(`the back layer has no slot ${String(index)}`);
        }
        return getComputedStyle(node).backgroundColor;
      };
      return { wall: color(0), floor: color(2) };
    });
  await denViewport(page, DESKTOP);
  await mount<typeof DenStory>(STORY, {});
  await expect(scene(page)).toBeVisible();
  const hearth = await colors();
  await shoot(page, testInfo, "theme-hearth");
  await page.evaluate(() => {
    document.documentElement.dataset["theme"] = "light";
  });
  await expect.poll(async () => (await colors()).wall).not.toBe(hearth.wall);
  expect((await colors()).floor).not.toBe(hearth.floor);
  await shoot(page, testInfo, "theme-light");
  await page.evaluate(() => {
    document.documentElement.removeAttribute("data-theme");
  });
  for (const [name, tokens] of [
    ["custom-dark", DARK_CUSTOM_THEME],
    ["custom-light", LIGHT_TONE_THEME],
  ] as const) {
    await denViewport(page, DESKTOP);
    await mount<typeof DenStory>(STORY, { tokens });
    await expect(scene(page)).toBeVisible();
    expect((await colors()).wall).not.toBe(hearth.wall);
    await shoot(page, testInfo, `theme-${name}`);
  }
});

test("the rug's figure paints in the theme's own hue in the perch, outside any tone scope", async ({ corpus, mount, page }) => {
  await page.emulateMedia(MEDIA);
  await using _den = await denWithSession(page, corpus);
  await denViewport(page, DESKTOP);
  await mount<typeof DenStory>(STORY, {});
  const rug = scene(page).locator('[data-slot="pixel-scene-layer"][data-depth="floor"] > [data-slot="pixel-scene-slot"][data-weight="strong"]').first();
  await expect(rug).toBeAttached();
  // Both colors drawn to a canvas, since the computed values are oklch.
  const vars = { primary: TOKENS["color.primary"].cssVar, foreground: TOKENS["color.foreground"].cssVar };
  const paint = await rug.evaluate((node, { primary, foreground }) => {
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (context === null) {
      throw new Error("no 2d context");
    }
    const rgb = (color: string): string => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data].join(",");
    };
    return {
      figure: rgb(getComputedStyle(node, "::after").backgroundColor),
      primary: rgb(getComputedStyle(document.documentElement).getPropertyValue(primary)),
      foreground: rgb(getComputedStyle(document.documentElement).getPropertyValue(foreground)),
    };
  }, vars);
  // The positive control: the theme's hue and its text color differ, so a figure equal to the first is not the second.
  expect(paint.primary).not.toBe(paint.foreground);
  expect(paint.figure).toBe(paint.primary);
});

test("the room follows the familiar's strongest stat as host events grow it", async ({ corpus, mount, page }) => {
  await page.emulateMedia(MEDIA);
  await using _den = await denWithSession(page, corpus);
  await denViewport(page, DESKTOP);
  await mount<typeof DenStory>(STORY, {});
  // A fresh familiar of the default temperament leads with focus.
  await expect(wall(page)).toHaveAttribute("data-shape", wallOf("studio"));
  const feed = page.getByRole("button", { name: DEN_FEED_ACTION, exact: true });
  // Each treat grows warmth by one; three carry it past focus.
  for (const _treat of [1, 2, 3]) {
    await giveTreat(page);
    await expect(feed).toBeEnabled();
  }
  await expect(wall(page)).toHaveAttribute("data-shape", wallOf("garden"));
});

test("playing with the familiar makes Mischief its strongest stat, and the Den follows it to the playroom", async ({ corpus, mount, page }) => {
  await page.emulateMedia(MEDIA);
  await using den = await denWithSession(page, corpus);
  const { stats } = await den.caller.buddy.companion();
  await denViewport(page, DESKTOP);
  await mount<typeof DenStory>(STORY, {});
  await expect(wall(page)).toHaveAttribute("data-shape", wallOf("studio"));
  const play = page.getByRole("button", { name: DEN_PLAY_ACTION, exact: true });
  // One play past the strongest other stat puts Mischief alone at the top.
  const others = Math.max(...BUDDY_STATS.filter((stat) => stat !== "mischief").map((stat) => stats[stat]));
  for (let plays = stats.mischief; plays <= others; plays += 1) {
    await play.click();
    await expect(play).toBeEnabled();
  }
  await expect(wall(page)).toHaveAttribute("data-shape", wallOf(BUDDY_STAT_ROOM.mischief));
});

test("a room picked in the familiar's settings is the one the Den draws after a reload", async ({ corpus, mount, page }) => {
  await page.emulateMedia(MEDIA);
  await using den = await denWithSession(page, corpus);
  await denViewport(page, DESKTOP);
  await mount<typeof DenStory>(STORY, {});
  await expect(wall(page)).toHaveAttribute("data-shape", wallOf("studio"));
  await page.getByRole("button", { name: DEN_OPEN_SETTINGS, exact: true }).first().click();
  await page.getByRole("combobox", { name: ROOM_FIELD, exact: true }).click();
  await page.getByRole("option", { name: DEN_ROOM_LABEL.library, exact: true }).click();
  await expect(page.getByRole("combobox", { name: ROOM_FIELD, exact: true })).toHaveText(DEN_ROOM_LABEL.library);
  const stored = await den.caller.settings.getUserSettings();
  expect(stored.config.buddy.denRoom).toBe("library");

  // A fresh mount navigates the page again: nothing survives but what the server stored.
  await denViewport(page, DESKTOP);
  await mount<typeof DenStory>(STORY, {});
  await expect(wall(page)).toHaveAttribute("data-shape", wallOf("library"));
});

const THEMES = [
  { name: "hearth", scheme: "dark" },
  { name: "mocha", scheme: "dark" },
  { name: "light", scheme: "light" },
  { name: "custom-light", scheme: "light", tokens: LIGHT_TONE_THEME },
  { name: "custom-dark", scheme: "dark", tokens: DARK_CUSTOM_THEME },
] as const;

for (const room of BUDDY_DEN_ROOMS) {
  test(`the ${room} draws its own wall under every shipped theme and a light and a dark custom theme, each in its own colors`, async ({
    corpus,
    mount,
    page,
  }, testInfo) => {
    // Ten mounts of the composed Den in one case.
    test.slow();
    await using den = await denWithSession(page, corpus);
    await den.caller.settings.updateUserSettingsSection({ section: "buddy", patch: { denRoom: room } });
    const walls = new Set<string>();
    for (const theme of THEMES) {
      await page.emulateMedia({ ...MEDIA, colorScheme: theme.scheme });
      for (const width of [PHONES[1], DESKTOP]) {
        await denViewport(page, width);
        await mount<typeof DenStory>(STORY, "tokens" in theme ? { tokens: theme.tokens } : {});
        await showFamiliarPane(page);
        await expect(wall(page)).toHaveAttribute("data-shape", wallOf(room));
        // The app writes the user's own appearance as it settles, so the seed goes on once the room is drawn.
        await page.evaluate((name) => {
          if (name === "hearth" || name.startsWith("custom")) {
            document.documentElement.removeAttribute("data-theme");
          } else {
            document.documentElement.dataset["theme"] = name;
          }
        }, theme.name);
        walls.add(await wall(page).evaluate((node) => getComputedStyle(node).backgroundColor));
        await shoot(page, testInfo, `${room}-${theme.name}-${String(width)}`);
      }
    }
    expect(walls.size).toBe(THEMES.length);
  });
}

// The animals at the two ends of the pack's headroom, and the default between: the turkey's art all but fills its frame,
// the newt's sits in its lower part.
const HEADROOM_ANIMALS = ["turkey", "fox", "newt"] as const;
// How far above the head the emote may stand, in art pixels: the familiar's tight gap, never the frame's empty rows.
const EMOTE_GAP_MAX = 8;
const RGBA_CHANNELS = 4;

for (const creature of HEADROOM_ANIMALS) {
  test(`the mood emote stands on the ${creature}'s head, not over its frame's empty rows`, async ({ corpus, mount, page }) => {
    await page.emulateMedia(MEDIA);
    await using den = await denWithSession(page, corpus);
    await den.caller.buddy.setPet({ pet: { pack: "cozy-pixel-animals", creature } });
    await denViewport(page, DESKTOP);
    await mount<typeof DenStory>(STORY, {});
    const familiar = scene(page).locator('[data-scene-slot="familiar"]');
    const pet = familiar.getByRole("img", { name: DEN_DEFAULT_PET_NAME, exact: true });
    await expect(pet).toBeVisible();
    const sheet = present(BUDDY_PET_PACKS["cozy-pixel-animals"].creatures[creature]);
    const rows = Object.fromEntries(Object.entries(sheet.sprite.rows).map(([pose, state]) => [pose, state.row]));
    // The head's top is read from the sheet's own pixels: the first opaque row of the frame the pet shows.
    const fit = await pet.evaluate(
      async (node, { rows: poseRows, frame, channels }) => {
        const emote = node.parentElement?.querySelector('[data-slot="sprite"]');
        const row = poseRows[node.getAttribute("data-pose") ?? ""];
        if (emote === null || emote === undefined || row === undefined) {
          throw new Error("no emote, or a pose the sheet has no row for");
        }
        const image = new Image();
        image.src = /url\("(.+)"\)/u.exec(getComputedStyle(node).backgroundImage)?.[1] ?? "";
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = frame;
        canvas.height = frame;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (context === null) {
          throw new Error("no 2d context");
        }
        const cell = Number(node.getAttribute("data-frame") ?? "0");
        context.drawImage(image, cell * frame, row * frame, frame, frame, 0, 0, frame, frame);
        const alpha = context.getImageData(0, 0, frame, frame).data;
        const opaque = Array.from({ length: frame }, (_row, y) =>
          Array.from({ length: frame }, (_column, x) => alpha[(y * frame + x) * channels + channels - 1] ?? 0).some((value) => value > 0),
        );
        const top = opaque.indexOf(true);
        const box = node.getBoundingClientRect();
        const artPixel = box.height / frame;
        const head = box.top + top * artPixel;
        return { gap: (head - emote.getBoundingClientRect().bottom) / artPixel };
      },
      { rows, frame: sheet.frame, channels: RGBA_CHANNELS },
    );
    // On the head: never into it, and no further above it than a few art pixels.
    expect(fit.gap).toBeGreaterThanOrEqual(0);
    expect(fit.gap).toBeLessThanOrEqual(EMOTE_GAP_MAX);
  });
}
