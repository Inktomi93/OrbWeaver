// @subject packages/ui/src/primitives/pixel-scene/pixel-scene.tsx
// A pixel scene is a stage of whole art pixels drawn in depth layers of boxed slots. Its sky window follows the scheme
// (day with clouds in a light scheme, night with stars in a dark one), its surfaces take the active theme's colors, a
// faint pattern quiets toward its ground under increased contrast, every shape and every ground and ink role paints, its layers stack in depth order, a slot clips art wider than its box, a view crops the stage at the same unit, and only a
// labelled actor is named to assistive tech.

import type { OsPreferenceMode } from "@orb/contracts/settings/appearance";
import { appearanceChannelName } from "@orb/kit/appearance-manifest";
import { expect, test } from "@orb/testkit/ct-corpus";
import { DARK_CUSTOM_THEME, LIGHT_TONE_THEME } from "@orb/testkit/iso";
import { PIXEL_SCENE_DEPTHS, PIXEL_SCENE_ROLES, PIXEL_SCENE_SHAPES } from "@orb/ui/pixel-scene";
import type { Locator, Page } from "@playwright/test";
import type { PixelSceneStory, PixelSceneSurfacesStory } from "./_pixel-scene-stories.tsx";
import { ACTOR_BOX, STAGE } from "./pixel-scene-stage.ts";

const STORY = "tests/ui/primitives/pixel-scene/_pixel-scene-stories/PixelSceneStory";
const SURFACES_STORY = "tests/ui/primitives/pixel-scene/_pixel-scene-stories/PixelSceneSurfacesStory";
const MEDIA = { colorScheme: "dark", contrast: "no-preference", forcedColors: "none", reducedMotion: "reduce" } as const;
const VIEW = { x: 30, y: 10, w: 60, h: 80 } as const;

test.use({ viewport: { width: 480, height: 1100 } });

// The sky's gradient, and whether its clouds and its stars paint: each layer's color drawn to a canvas, read as alpha.
function sky(scene: Locator): Promise<{ gradient: string; clouds: boolean; stars: boolean }> {
  return scene.locator('[data-shape="sky"]').evaluate((window) => {
    const context = document.createElement("canvas").getContext("2d");
    if (context === null) {
      throw new Error("no 2d context");
    }
    const paints = (color: string): boolean => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return (context.getImageData(0, 0, 1, 1).data[3] ?? 0) > 0;
    };
    return {
      gradient: getComputedStyle(window).backgroundImage,
      clouds: paints(getComputedStyle(window, "::before").backgroundColor),
      stars: paints(getComputedStyle(window, "::after").backgroundColor),
    };
  });
}

const wallColor = (scene: Locator): Promise<string> => scene.locator('[data-shape="gingham"]').evaluate((node) => getComputedStyle(node).backgroundColor);

// How far the faint wall pattern's ink (its ::after mask's paint) stands off the wall's ground: the summed channel
// distance of the two, each drawn to a canvas, since the computed values are oklch.
const patternLift = (scene: Locator): Promise<number> =>
  scene.locator('[data-shape="gingham"]').evaluate((node) => {
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (context === null) {
      throw new Error("no 2d context");
    }
    const rgb = (color: string): number[] => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    };
    const ink = rgb(getComputedStyle(node, "::after").backgroundColor);
    const ground = rgb(getComputedStyle(node).backgroundColor);
    return ink.reduce((sum, channel, index) => sum + Math.abs(channel - (ground[index] ?? 0)), 0);
  });

const CONTRAST_ATTRIBUTE = appearanceChannelName("increasedContrast");
const ON: OsPreferenceMode = "on";
const OFF: OsPreferenceMode = "off";

async function setIncreasedContrast(page: Page, mode: OsPreferenceMode | null): Promise<void> {
  await page.evaluate(
    ({ attribute, value }) => {
      if (value === null) {
        document.documentElement.removeAttribute(attribute);
      } else {
        document.documentElement.setAttribute(attribute, value);
      }
    },
    { attribute: CONTRAST_ATTRIBUTE, value: mode },
  );
}

async function setTheme(page: Page, theme: string | null): Promise<void> {
  await page.evaluate((name) => {
    if (name === null) {
      document.documentElement.removeAttribute("data-theme");
    } else {
      document.documentElement.dataset["theme"] = name;
    }
  }, theme);
}

test("the scene's sky follows the scheme and its wall follows the palette", async ({ mount, page }, testInfo) => {
  await page.emulateMedia(MEDIA);
  const story = await mount<typeof PixelSceneStory>(STORY, {});
  const scene = story.locator('[data-slot="pixel-scene"]');
  const night = await sky(scene);
  const hearthWall = await wallColor(scene);
  expect(night).toMatchObject({ clouds: false, stars: true });
  await testInfo.attach("pixel-scene-hearth", { body: await story.screenshot(), contentType: "image/png" });

  await setTheme(page, "light");
  await expect.poll(async () => (await sky(scene)).gradient).not.toBe(night.gradient);
  expect(await sky(scene)).toMatchObject({ clouds: true, stars: false });
  expect(await wallColor(scene)).not.toBe(hearthWall);
  await testInfo.attach("pixel-scene-light", { body: await story.screenshot(), contentType: "image/png" });
  await setTheme(page, null);
});

test("a custom theme carries its ground into the sky and the wall", async ({ mount, page }, testInfo) => {
  await page.emulateMedia(MEDIA);
  const hearth = await mount<typeof PixelSceneStory>(STORY, {});
  const hearthScene = hearth.locator('[data-slot="pixel-scene"]');
  const hearthSky = await sky(hearthScene);
  const hearthWall = await wallColor(hearthScene);
  await hearth.unmount();
  const custom = await mount<typeof PixelSceneStory>(STORY, { tokens: DARK_CUSTOM_THEME });
  const customScene = custom.locator('[data-slot="pixel-scene"]');
  expect((await sky(customScene)).gradient).not.toBe(hearthSky.gradient);
  expect(await wallColor(customScene)).not.toBe(hearthWall);
  await testInfo.attach("pixel-scene-custom", { body: await custom.screenshot(), contentType: "image/png" });
});

test("increased contrast, set in the app or asked by the system, quiets a faint pattern toward its ground, and off holds it", async ({ mount, page }) => {
  await page.emulateMedia(MEDIA);
  const story = await mount<typeof PixelSceneStory>(STORY, {});
  const scene = story.locator('[data-slot="pixel-scene"]');
  const base = await patternLift(scene);
  // The figure shows at all: a quiet step, not none.
  expect(base).toBeGreaterThan(0);
  await setIncreasedContrast(page, ON);
  const quieted = await patternLift(scene);
  expect(quieted).toBeLessThan(base);

  await setIncreasedContrast(page, null);
  await page.emulateMedia({ ...MEDIA, contrast: "more" });
  expect(await patternLift(scene)).toBe(quieted);
  await setIncreasedContrast(page, OFF);
  expect(await patternLift(scene)).toBe(base);
  await setIncreasedContrast(page, null);
});

test("layers stack in depth order, art pixels are whole, and a slot clips art wider than its box", async ({ mount, page }) => {
  await page.emulateMedia(MEDIA);
  const story = await mount<typeof PixelSceneStory>(STORY, {});
  const scene = story.locator('[data-slot="pixel-scene"]');
  const layers = await scene
    .locator('[data-slot="pixel-scene-layer"]')
    .evaluateAll((nodes) => nodes.map((node) => ({ depth: node.getAttribute("data-depth"), isolated: getComputedStyle(node).isolation === "isolate" })));
  expect(layers).toEqual(PIXEL_SCENE_DEPTHS.map((depth) => ({ depth, isolated: true })));
  // The fore mug paints over the floor's rug where they meet.
  const mug = await scene.locator('[data-scene-slot="mug"] [data-slot="sprite"]').evaluate((node) => {
    const box = node.getBoundingClientRect();
    const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height - 2);
    return top === node || node.contains(top);
  });
  expect(mug).toBe(true);

  const geometry = await scene.evaluate((root, stage) => {
    const window = root.querySelector('[data-slot="pixel-scene-window"]');
    const clip = root.querySelector('[data-scene-slot="clipped"]');
    const art = clip?.querySelector('[data-slot="sprite"]');
    if (window === null || clip === null || art === null || art === undefined) {
      throw new Error("the scene did not lay out");
    }
    const unit = Number.parseFloat(getComputedStyle(window).getPropertyValue("--pixel-unit"));
    const slot = clip.getBoundingClientRect();
    const drawn = art.getBoundingClientRect();
    const past = document.elementFromPoint(slot.right + 1, slot.bottom - 2);
    return {
      unit,
      width: window.getBoundingClientRect().width,
      stageWidth: stage.w * unit,
      artWider: drawn.width > slot.width,
      shownPastEdge: past === art || art.contains(past),
    };
  }, STAGE);
  expect(Number.isInteger(geometry.unit)).toBe(true);
  expect(geometry.width).toBe(geometry.stageWidth);
  // The positive control: the art is wider than its box, so the box is what stops it.
  expect(geometry.artWider).toBe(true);
  expect(geometry.shownPastEdge).toBe(false);
  // Decor is aria-hidden; the labelled actor is the scene's one image.
  await expect(scene.getByRole("img")).toHaveCount(1);
  await expect(story.getByRole("img", { name: "Scene actor", exact: true })).toBeVisible();
});

test("a view crops the stage to its box and fits the unit to the box", async ({ mount, page }) => {
  await page.emulateMedia(MEDIA);
  const whole = await mount<typeof PixelSceneStory>(STORY, {});
  const wholeUnit = await whole
    .locator('[data-slot="pixel-scene-window"]')
    .evaluate((node) => Number.parseFloat(getComputedStyle(node).getPropertyValue("--pixel-unit")));
  await whole.unmount();
  const story = await mount<typeof PixelSceneStory>(STORY, { view: VIEW });
  const cropped = await story.locator('[data-slot="pixel-scene"]').evaluate((root, view) => {
    const window = root.querySelector('[data-slot="pixel-scene-window"]');
    const actor = root.querySelector('[data-scene-slot="actor"]');
    if (window === null || actor === null) {
      throw new Error("the scene did not lay out");
    }
    const unit = Number.parseFloat(getComputedStyle(window).getPropertyValue("--pixel-unit"));
    const frame = window.getBoundingClientRect();
    return { unit, width: frame.width / unit, height: frame.height / unit, actorX: (actor.getBoundingClientRect().x - frame.x) / unit, viewX: view.x };
  }, VIEW);
  expect(cropped).toMatchObject({ width: VIEW.w, height: VIEW.h });
  expect(Number.isInteger(cropped.unit)).toBe(true);
  // A narrower box takes a larger whole unit in the same room.
  expect(cropped.unit).toBeGreaterThan(wholeUnit);
  // The actor stands as far into the view as its box sits past the view's edge on the stage.
  expect(cropped.actorX).toBe(ACTOR_BOX.x - VIEW.x);
});

// A shape that is a flat color or a gradient paints without a mask; every other shape paints through its pattern's mask.
const UNMASKED_SHAPES: readonly string[] = ["solid", "sky"];

interface SurfacePaint {
  readonly background: boolean;
  readonly gradient: boolean;
  readonly mask: boolean;
  readonly ink: boolean;
}

// What a surface slot paints: its own background color and gradient, and its pseudo-element's mask and background color.
// A color paints when drawing it to a canvas leaves any alpha, as the sky read above does.
function paintOf(slot: Locator): Promise<SurfacePaint> {
  return slot.evaluate((node): SurfacePaint => {
    const context = document.createElement("canvas").getContext("2d");
    if (context === null) {
      throw new Error("no 2d context");
    }
    const paints = (color: string): boolean => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return (context.getImageData(0, 0, 1, 1).data[3] ?? 0) > 0;
    };
    const own = getComputedStyle(node);
    const after = getComputedStyle(node, "::after");
    return {
      background: paints(own.backgroundColor),
      gradient: own.backgroundImage !== "none",
      mask: after.maskImage !== "none",
      ink: paints(after.backgroundColor),
    };
  });
}

function shapePaints(shape: string, painted: SurfacePaint): boolean {
  if (shape === "sky") {
    return painted.gradient;
  }
  return UNMASKED_SHAPES.includes(shape) ? painted.background : painted.mask;
}

test("every shape, every ground role and every ink role of the pixel scene paints", async ({ mount, page }) => {
  await page.emulateMedia(MEDIA);
  const story = await mount<typeof PixelSceneSurfacesStory>(SURFACES_STORY, {});
  const slot = (shape: string, ground: string, ink: string): Locator =>
    story.locator(`[data-slot="pixel-scene-slot"][data-shape="${shape}"][data-ground="${ground}"][data-ink="${ink}"]`);
  const unpainted: string[] = [];
  let checked = 0;
  for (const shape of PIXEL_SCENE_SHAPES) {
    checked += 1;
    if (!shapePaints(shape, await paintOf(slot(shape, "muted", "tone")))) {
      unpainted.push(`shape ${shape}`);
    }
  }
  for (const role of PIXEL_SCENE_ROLES) {
    checked += 2;
    if (!(await paintOf(slot("solid", role, role))).background) {
      unpainted.push(`ground ${role}`);
    }
    if (!(await paintOf(slot("gingham", "page", role))).ink) {
      unpainted.push(`ink ${role}`);
    }
  }
  // The positive control: every member was found and read, so an empty list is a scene that painted, not a scan that missed.
  expect(checked).toBe(PIXEL_SCENE_SHAPES.length + PIXEL_SCENE_ROLES.length * 2);
  expect(unpainted).toEqual([]);
});

// The tone-tint role reads the surrounding tone scope; outside one it takes the neutral tone's tint. Its ground and its ink
// each differ from what they sit on, so the surface shows against the wall.
const UNSCOPED_LIGHT_CASES = [
  { name: "the light seed", theme: "light", tokens: undefined },
  { name: "a custom light theme", theme: null, tokens: LIGHT_TONE_THEME },
] as const;

function tintAgainstWall(slot: Locator): Promise<{ ground: string; ink: string; wall: string }> {
  return slot.evaluate((node) => ({
    ground: getComputedStyle(node).backgroundColor,
    ink: getComputedStyle(node, "::after").backgroundColor,
    wall: getComputedStyle(node.closest('[data-slot="pixel-scene-window"]') ?? node).backgroundColor,
  }));
}

for (const { name, theme, tokens } of UNSCOPED_LIGHT_CASES) {
  test(`outside any tone scope the tone-tint role still paints and shows against the wall, under ${name}`, async ({ mount, page }) => {
    await page.emulateMedia({ ...MEDIA, colorScheme: "light" });
    const story = await mount<typeof PixelSceneSurfacesStory>(SURFACES_STORY, { toned: false, ...(tokens === undefined ? {} : { tokens }) });
    await setTheme(page, theme);
    const slot = (shape: string, ground: string, ink: string): Locator =>
      story.locator(`[data-slot="pixel-scene-slot"][data-shape="${shape}"][data-ground="${ground}"][data-ink="${ink}"]`);
    const groundSlot = slot("solid", "tone-tint", "tone-tint");
    const inkSlot = slot("gingham", "page", "tone-tint");

    expect((await paintOf(groundSlot)).background).toBe(true);
    expect((await paintOf(inkSlot)).ink).toBe(true);
    const groundSeen = await tintAgainstWall(groundSlot);
    expect(groundSeen.ground).not.toBe(groundSeen.wall);
    const inkSeen = await tintAgainstWall(inkSlot);
    expect(inkSeen.ink).not.toBe(inkSeen.ground);
    await setTheme(page, null);
  });
}
