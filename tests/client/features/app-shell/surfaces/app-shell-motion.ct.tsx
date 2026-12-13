// The shell's motion on the production panes and a corpus room: what each door's FLIP holds on its first painted
// frame and keeps inside its corridor, what reduced motion does instead, the phone's cancel, and the scoped section
// view transition. Every sampler records per animation frame, because the defects it judges are one frame wide.

import { spawn } from "node:child_process";
import { contextPaneLabel, contextToggleLabel, panelCloseName, SIDECAR_PANELS_NOUN, sectionBackName } from "@orb/client/lib";
import type { AppearanceSettings } from "@orb/contracts/settings/appearance";
import type { ChatId } from "@orb/kit/ids";
import {
  dropOn,
  emulateMedia,
  LAYOUT_SUBPIXEL_PX,
  releaseEmulatedMedia,
  resolvedLength,
  seedShellState,
  setPlatformTextSize,
  settledBox,
  shellTracks,
} from "@orb/testkit/browser/spec";
import { createShellAmbientReads, ROOM_PROCEDURES, routeTrpc, SECTION_LABELS, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { CorpusPlayback } from "@orb/testkit/iso";
import { nonEmpty } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { TOKENS } from "@orb/ui/tokens";
import type { Page, PlaywrightTestArgs } from "@playwright/test";
import sharp from "sharp";
import { z } from "zod";
import { COMMAND_MODAL_TITLE } from "#client/features/chat/lib/command-palette-names.ts";
import { TOAST_CLOSE_NAME } from "#ui/primitives/toast/toast-names.ts";
import type { AppShellRoomStory, AppShellStory } from "./_app-shell-stories.tsx";
import { namedGroupRoom, PHONE, SHELL_STORIES } from "./app-shell-ct.ts";

const STORY = `${SHELL_STORIES}/AppShellStory`;
const ROOM_STORY = `${SHELL_STORIES}/AppShellRoomStory`;
const LIST = '.shell-panel[data-panel-side="list"]';
const CONTEXT = '.shell-panel[data-panel-side="context"]';
const WIDE = { width: 1280, height: 800 } as const;
// At rem 20 the context pane resolves to an auto-overlay at 1280, so the both-docked layout needs a wider viewport.
const WIDE_REM20 = { width: 1680, height: 900 } as const;
const SQUEEZE_BINDS = { width: 1360, height: 900 } as const;
const OVERLAY_WIDTH = { width: 900, height: 800 } as const;
const REM20 = 1.25;
// The UA root font size the `:root { font-size }` scale multiplies; no token names a browser default.
const UA_ROOT_PX = 16;
const BOTH_DOCKED = { activeSection: "chats", panelOverrides: { chats: { list: "docked", context: "docked" } } } as const;
// What an open room offers a door to read, and what a section without a room offers.
const ROOM_BOXES = ["main", "trail", "listPanel", "contextPanel", "row", "composer", "listAction"] as const;
type DoorBox = (typeof ROOM_BOXES)[number];
// The boxes a door moves. The rail is absent: it is grid column 1 and no door moves it.
const DOOR_BOXES = {
  main: ".shell-main",
  trail: ".shell-topbar-trail",
  listPanel: LIST,
  contextPanel: CONTEXT,
  row: '[data-slot="message-row"]',
  composer: '[data-slot="composer"]',
  listAction: '[data-slot="list-pane-action"]',
} as const satisfies Readonly<Record<DoorBox, string>>;
// The LIST door moves the list pane itself, so its action travels with it by design and is not held.
const LIST_DOOR: readonly DoorBox[] = ["main", "trail", "listPanel", "row", "composer"];
const CONTEXT_DOOR: readonly DoorBox[] = ["main", "trail", "contextPanel", "listAction", "row", "composer"];
const CARRIERS: readonly DoorBox[] = ["row", "composer"];
// What a section without a room offers a door to read.
const SECTION_BOXES: readonly DoorBox[] = ["main", "trail", "listPanel"];
// A rounded pixel either side: the panel tracks and the centring margin each round to the device pixel.
const HOLD_SLACK = 2;
// Any real track is wider than this; a smaller travel means the door moved nothing.
const REAL_TRACK = 100;
// The good-layout ceiling of the cumulative layout shift score.
const CLS_BUDGET = 0.1;
const SAMPLE_FRAMES = 60;

// Playwright launches Chromium with `--hide-scrollbars`: its scrollbars take no layout space until a gutter rule reserves one.
// Without the flag they are classic, as Windows and Linux desktops draw them, and the thread's port gives up their width.
// The launch is a worker option, which a describe refuses, so the classic cases ride their own test type.
const classicScrollbarTest = test.extend({
  launchOptions: async ({ launchOptions }, provide) => {
    await provide({ ...launchOptions, ignoreDefaultArgs: ["--hide-scrollbars"] });
  },
});
const SCROLLBAR_REGIME_NAMES = ["default", "classic"] as const;
type ScrollbarRegimeName = (typeof SCROLLBAR_REGIME_NAMES)[number];
interface ScrollbarRegime {
  /** Prefixed to each describe, so the default cases keep their names. */
  readonly title: string;
  /** Whether a scrollbar the thread shows takes layout space: the control that the launch took. */
  readonly scrollbarTakesSpace: boolean;
}
const SCROLLBAR_REGIMES = {
  default: { title: "", scrollbarTakesSpace: false },
  classic: { title: "with classic scrollbars, ", scrollbarTakesSpace: true },
} as const satisfies Record<ScrollbarRegimeName, ScrollbarRegime>;

type Frame = Record<string, number>;
interface Census {
  readonly rest: Frame;
  readonly samples: readonly Frame[];
  readonly end: Frame;
}

// A corpus room whose thread fits the WIDE_REM20 port at the engine's text size and outgrows it at twice that; the growth
// case asserts both, so a corpus change that breaks the premise fails there, not silently.
const SHORT_ROOM_TITLE = "Getting started with Assistant";

let root: Awaited<ReturnType<typeof createCorpusHarness>>;
let roomId: ChatId;
let roomTitle: string;
let shortRoomId: ChatId;

test.beforeAll(async () => {
  root = await createCorpusHarness(undefined, { pluginSpawn: spawn });
  const rooms = (await (await root.internalCallerFor(root.ownerId)).chat.listChats({ limit: 100 })).items;
  const group = namedGroupRoom(rooms);
  roomId = group.id;
  // `namedGroupRoom` picks only a titled room.
  roomTitle = group.title ?? "";
  const short = rooms.find((room) => room.title === SHORT_ROOM_TITLE);
  if (short === undefined) {
    throw new Error(`The corpus has no room titled ${SHORT_ROOM_TITLE}`);
  }
  shortRoomId = short.id;
});

test.beforeEach(async ({ page }) => {
  await emulateMedia(page, {});
});

// The media session is per page and the page outlives the test; detach it so no later spec inherits the overrides.
test.afterEach(async ({ page }) => {
  await releaseEmulatedMedia(page);
});

test.afterAll(async () => {
  await root[Symbol.asyncDispose]();
});

// The motion cases follow the OS query at the default text size, whatever the corpus viewer chose.
const MOTION_BASE: Partial<AppearanceSettings> = { reducedMotion: "system", fontScale: 1 };

const FLANK_PANEL = "motion witness  ○○○○○○ 0/6";

/** Serve the shell, its sections and a room, with the corpus viewer's settings under `appearance`, and with
 *  `flank` the shipped Story Clocks readout, explicitly selected as a sidecar. */
async function routeMotion(page: Page, corpus: CorpusPlayback, appearance: Partial<AppearanceSettings> = {}, flank = false): Promise<void> {
  const caller = await root.internalCallerFor(root.ownerId);
  // The settings verbs run on the shared root, so each case writes its own appearance, and the flank column starts
  // open whatever an earlier case's door left.
  await caller.settings.updateUserSettingsSection({ section: "appearance", patch: { ...MOTION_BASE, ...appearance } });
  if (flank) {
    const plugin = (await caller.plugin.list()).find((candidate) => candidate.slug === "story-clocks");
    if (plugin === undefined) {
      throw new Error("The corpus has no shipped Story Clocks plugin");
    }
    await caller.plugin.setGrant({
      pluginId: plugin.id,
      grant: ["ui.surface", "chat.read", "chat.variables.write"],
      acknowledgedNetHosts: [...(plugin.netHosts ?? [])],
      acknowledgedProviderIds: plugin.providers.map(({ id }) => id),
      acknowledgedMatchAutomationEvents: plugin.matchAutomationEvents,
      enable: true,
    });
    const surfaces = (await caller.plugin.listSurfaces()).filter((candidate) => candidate.pluginId === plugin.id);
    const sidecar = surfaces.find((candidate) => candidate.anchor === "chat-flank");
    const controls = surfaces.find((candidate) => candidate.anchor === "chat-settings-section");
    if (sidecar === undefined || controls === undefined) {
      throw new Error("Story Clocks did not register its room readout and controls");
    }
    await caller.plugin.invokeUiAction({
      pluginId: plugin.id,
      surfaceId: controls.id,
      actionId: "start",
      values: { name: "Motion witness", segments: "6" },
      chatId: roomId,
    });
    await caller.settings.updateUserSettingsSection({
      section: "profile",
      patch: { flankCollapsed: false, sidecarChatPluginSurfaces: [{ pluginId: plugin.id, surfaceId: sidecar.id }] },
    });
  } else {
    await caller.settings.updateUserSettingsSection({ section: "profile", patch: { flankCollapsed: false, sidecarChatPluginSurfaces: [] } });
  }
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, root.ownerId),
    ...serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...ROOM_PROCEDURES, "plugin.getSurfaceState", "settings.updateUserSettingsSection"]),
  });
}

/** The boxes every read names besides the caller's: the corridor test needs `.shell-main`'s and the list pane's width. */
const WIDTH_BOXES = { mainWidth: ".shell-main", listPanelWidth: '.shell-panel[data-panel-side="list"]' } as const;

/**
 * Every named box's x, `.shell-main`'s width and the list pane's width, in one read so no two are a frame apart. A box
 * that is absent or has no box throws with its name: a missing box reads as NaN, and a NaN corridor passes or fails for
 * the wrong reason.
 */
function readBoxes(page: Page, boxes: readonly DoorBox[]): Promise<Frame> {
  return page.evaluate(
    ({ selectors, widths }) => {
      const read = (name: string, selector: string): DOMRect => {
        const element = document.querySelector(selector);
        if (element === null || element.getClientRects().length === 0) {
          throw new Error(`The ${name} box (${selector}) is ${element === null ? "absent" : "not rendered"}`);
        }
        return element.getBoundingClientRect();
      };
      const frame: Record<string, number> = {};
      for (const [name, selector] of Object.entries(selectors)) {
        frame[name] = Math.round(read(name, selector).x * 10) / 10;
      }
      for (const [name, selector] of Object.entries(widths)) {
        frame[name] = Math.round(read(name, selector).width);
      }
      return frame;
    },
    { selectors: Object.fromEntries(boxes.map((box) => [box, DOOR_BOXES[box]])), widths: WIDTH_BOXES },
  );
}

/** Record the same frame on every animation frame from now on, bounded so it cannot outlive the case. */
function startSampler(page: Page, boxes: readonly DoorBox[]): Promise<void> {
  return page.evaluate(
    ({ selectors, widths, limit }) => {
      const ring: Record<string, number>[] = [];
      Reflect.set(globalThis, "__shellFrames", ring);
      Reflect.set(globalThis, "__shellFramesError", null);
      const read = (name: string, selector: string): DOMRect => {
        const element = document.querySelector(selector);
        if (element === null || element.getClientRects().length === 0) {
          throw new Error(`The ${name} box (${selector}) is ${element === null ? "absent" : "not rendered"}`);
        }
        return element.getBoundingClientRect();
      };
      const sample = (): Record<string, number> => {
        const frame: Record<string, number> = {};
        for (const [name, selector] of Object.entries(selectors)) {
          frame[name] = Math.round(read(name, selector).x * 10) / 10;
        }
        for (const [name, selector] of Object.entries(widths)) {
          frame[name] = Math.round(read(name, selector).width);
        }
        return frame;
      };
      const tick = (): void => {
        if (ring.length > limit) {
          return;
        }
        try {
          ring.push(sample());
          requestAnimationFrame(tick);
        } catch (error) {
          Reflect.set(globalThis, "__shellFramesError", error instanceof Error ? error.message : String(error));
        }
      };
      requestAnimationFrame(tick);
    },
    { selectors: Object.fromEntries(boxes.map((box) => [box, DOOR_BOXES[box]])), widths: WIDTH_BOXES, limit: SAMPLE_FRAMES },
  );
}

async function readSamples(page: Page): Promise<Frame[]> {
  const { frames, error } = z.object({ frames: z.array(z.record(z.string(), z.number())), error: z.string().nullable() }).parse(
    await page.evaluate((): unknown => {
      const recorded: unknown = Reflect.get(globalThis, "__shellFrames");
      const failure: unknown = Reflect.get(globalThis, "__shellFramesError");
      return { frames: recorded, error: failure };
    }),
  );
  if (error !== null) {
    throw new Error(error);
  }
  return frames;
}

/**
 * Nothing in the grid is gliding: an endpoint read now is a resting position, not a frame of the glide. A scroll-driven
 * animation (the scroll fades on a scrolling pane) is "running" for as long as its pane exists and moves no box, so only
 * the document-timeline animations count.
 */
function waitForShellIdle(page: Page): Promise<unknown> {
  return page.waitForFunction(() => {
    const grid = document.querySelector(".shell-grid");
    return (
      grid !== null &&
      !grid.getAnimations({ subtree: true }).some((animation) => animation.playState === "running" && animation.timeline instanceof DocumentTimeline)
    );
  });
}

/** Drive one door and return the resting frame before, the per-frame ring across, and the resting frame after. */
async function driveDoor(page: Page, button: string, boxes: readonly DoorBox[]): Promise<Census> {
  await waitForShellIdle(page);
  const rest = await readBoxes(page, boxes);
  await startSampler(page, boxes);
  await page.getByRole("button", { name: button, exact: true }).click();
  await page.waitForFunction(
    (width) => Math.abs(Math.round(document.querySelector(".shell-main")?.getBoundingClientRect().width ?? width) - width) > 2,
    rest["mainWidth"] ?? 0,
  );
  await waitForShellIdle(page);
  return { rest, samples: await readSamples(page), end: await readBoxes(page, boxes) };
}

/** The frame the track resized in: every countered box must still be where it rested in that frame. */
function flipFrame(census: Census): number {
  const restWidth = census.rest["mainWidth"] ?? Number.NaN;
  return census.samples.findIndex((sample) => Math.abs((sample["mainWidth"] ?? Number.NaN) - restWidth) > HOLD_SLACK);
}

/** Per box: how far it stood from its rest on the first flipped frame, and every later frame outside its corridor. */
function doorVerdict(census: Census, boxes: readonly string[]): { readonly travelled: number; readonly cuts: string[]; readonly strays: string[] } {
  const index = flipFrame(census);
  const flipped = census.samples[index] ?? {};
  const cuts: string[] = [];
  const strays: string[] = [];
  for (const box of boxes) {
    const rest = census.rest[box] ?? Number.NaN;
    const end = census.end[box] ?? Number.NaN;
    if (!(Math.abs((flipped[box] ?? Number.NaN) - rest) <= HOLD_SLACK)) {
      cuts.push(`${box} ${String(flipped[box])} against rest ${String(rest)}`);
    }
    const low = Math.min(rest, end) - HOLD_SLACK;
    const high = Math.max(rest, end) + HOLD_SLACK;
    for (const sample of census.samples.slice(Math.max(index, 0))) {
      const x = sample[box] ?? Number.NaN;
      if (!(x >= low && x <= high)) {
        strays.push(`${box} ${String(x)} outside ${String(low)}…${String(high)}`);
      }
    }
  }
  const travelled = boxes.filter((box) => Math.abs((census.end[box] ?? 0) - (census.rest[box] ?? 0)) > REAL_TRACK / 2).length;
  return { travelled, cuts, strays };
}

/** Record every animation that starts in the document from now on. */
function recordAnimationStarts(page: Page): Promise<void> {
  return page.evaluate(() => {
    const names: string[] = [];
    Reflect.set(globalThis, "__animationStarts", names);
    document.addEventListener("animationstart", (event) => names.push(event.animationName));
  });
}

/** The FLIPs among them: a pane's own scroll fade starts an animation too, and it is no door's motion. */
async function animationStarts(page: Page): Promise<string[]> {
  const names = z.array(z.string()).parse(await page.evaluate((): unknown => Reflect.get(globalThis, "__animationStarts")));
  return names.filter((name) => name.endsWith("-flip"));
}

/** Sum every layout shift the browser scores from now on. A click drives each case, so recent input is not filtered. */
function recordLayoutShift(page: Page): Promise<void> {
  return page.evaluate(() => {
    const values: number[] = [];
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if ("value" in entry && typeof entry.value === "number") {
          values.push(entry.value);
        }
      }
    });
    observer.observe({ type: "layout-shift" });
    Reflect.set(globalThis, "__shiftObserver", observer);
    Reflect.set(globalThis, "__shiftValues", values);
  });
}

/** The scored total after two painted frames, with the observer's queued entries taken rather than waited for. */
async function layoutShift(page: Page): Promise<number> {
  const scored = await page.evaluate(
    () =>
      new Promise<unknown>((resolve) => {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const observer: unknown = Reflect.get(globalThis, "__shiftObserver");
            const values: unknown = Reflect.get(globalThis, "__shiftValues");
            const taken = observer instanceof PerformanceObserver ? observer.takeRecords() : [];
            const fresh = taken.flatMap((entry) => ("value" in entry && typeof entry.value === "number" ? [entry.value] : []));
            if (Array.isArray(values)) {
              values.push(...fresh);
            }
            resolve(values);
          }),
        );
      }),
  );
  return z
    .array(z.number())
    .parse(scored)
    .reduce((sum, value) => sum + value, 0);
}

/** The instrument's positive control: push the content region's children down by one chrome row, a shift the browser must score. */
async function plantShift(page: Page): Promise<void> {
  await page
    .locator("main.shell-content .shell-region-fill")
    .first()
    .evaluate((region, dimensionChromeRow) => {
      const spacer = region.ownerDocument.createElement("div");
      spacer.style.blockSize = `var(${dimensionChromeRow})`;
      spacer.style.flex = "none";
      region.prepend(spacer);
    }, TOKENS["dimension.chrome-row"].cssVar);
}

function mainX(page: Page): Promise<number> {
  return page.locator(".shell-main").evaluate((element) => Math.round(element.getBoundingClientRect().x));
}

function rootFontPx(page: Page): Promise<number> {
  return page.evaluate(() => Number.parseFloat(getComputedStyle(document.documentElement).fontSize));
}

/**
 * Record each FLIP's first keyframe translate, in px, by animation name, as the animation starts: a read after the
 * click can land after a short FLIP has already finished on a loaded machine.
 */
function recordFlipKeyframes(page: Page): Promise<void> {
  return page.evaluate(() => {
    const seen: Record<string, number> = {};
    Reflect.set(globalThis, "__flipKeyframes", seen);
    document.addEventListener("animationstart", (event) => {
      const animation =
        event.target instanceof Element
          ? event.target.getAnimations().find((candidate) => candidate instanceof CSSAnimation && candidate.animationName === event.animationName)
          : undefined;
      const translate = animation?.effect instanceof KeyframeEffect ? animation.effect.getKeyframes()[0]?.["translate"] : undefined;
      // A `calc()` with a percentage (the trail's counter reads its own width) has no px to read before it resolves, so it is not recorded.
      const px = typeof translate === "string" ? Number.parseFloat(translate) : Number.NaN;
      if (Number.isFinite(px)) {
        seen[event.animationName] = px;
      }
    });
  });
}

function flipKeyframes(page: Page): Promise<Record<string, number>> {
  return page.evaluate((): unknown => Reflect.get(globalThis, "__flipKeyframes")).then((keyframes) => z.record(z.string(), z.number()).parse(keyframes));
}

test.describe("the list door on Chats", () => {
  test.beforeEach(async ({ corpus, page }) => {
    await page.setViewportSize(WIDE);
    await seedShellState(page, { activeSection: "chats" });
    await routeMotion(page, corpus);
  });

  test("the content FLIP and the collapsing pane run as one event, and the grid track itself is never transitioned", async ({ mount, page }) => {
    await mount<typeof AppShellStory>(STORY, {});
    await expect(page.locator(LIST)).toHaveAttribute("data-panel-mode", "docked");
    await waitForShellIdle(page);
    // The readout is taken by a listener armed before the press, at the push's own start event: a poll after the press
    // misses a push that has already ended on a slow runner.
    await page.evaluate(() => {
      const main = document.querySelector(".shell-main");
      const pane = document.querySelector('.shell-panel[data-panel-side="list"]');
      const grid = document.querySelector(".shell-grid");
      if (main === null || pane === null || grid === null) {
        throw new Error("The shell is not mounted");
      }
      main.addEventListener(
        "animationstart",
        () => {
          const pushStyle = getComputedStyle(main);
          const paneStyle = getComputedStyle(pane);
          // A timing function holds commas of its own, so the transition lists split only on top-level commas.
          const arms = (list: string): string[] =>
            list
              .replace(/(?<!\()\([^)]*\)/gu, (group) => group.replaceAll(",", "\u{e000}"))
              .split(",")
              .map((part) => part.trim().replaceAll("\u{e000}", ","));
          const arm = arms(paneStyle.transitionProperty).indexOf("transform");
          Reflect.set(globalThis, "__listDoorMotion", {
            push: { duration: pushStyle.animationDuration, easing: pushStyle.animationTimingFunction },
            pane: { duration: arms(paneStyle.transitionDuration)[arm] ?? "absent", easing: arms(paneStyle.transitionTimingFunction)[arm] ?? "absent" },
            gridTransition: getComputedStyle(grid).transitionProperty,
          });
        },
        { once: true },
      );
    });
    await page.getByRole("button", { name: "Hide list panel", exact: true }).click();
    const readout = await page.waitForFunction((): unknown => Reflect.get(globalThis, "__listDoorMotion"));
    const timing = z.object({ duration: z.string(), easing: z.string() });
    const motion = z.object({ push: timing, pane: timing, gridTransition: z.string() }).parse(await readout.jsonValue());
    expect(motion.push.duration).not.toBe("0s");
    expect(motion.push).toStrictEqual(motion.pane);
    expect(motion.gridTransition).not.toContain("grid-template-columns");
  });

  test("hiding and showing the docked list scores no meaningful layout shift", async ({ mount, page }) => {
    await mount<typeof AppShellStory>(STORY, {});
    await expect(page.locator(LIST)).toHaveAttribute("data-panel-mode", "docked");
    await waitForShellIdle(page);
    await recordLayoutShift(page);
    await driveDoor(page, "Hide list panel", SECTION_BOXES);
    await driveDoor(page, "Show list panel", SECTION_BOXES);
    const toggled = await layoutShift(page);
    expect(toggled).toBeLessThan(CLS_BUDGET);
    await plantShift(page);
    expect(await layoutShift(page)).toBeGreaterThan(toggled);
  });

  test("the FLIP distance is the squeezed track and holds still while the list leaves", async ({ mount, page }) => {
    await page.setViewportSize(SQUEEZE_BINDS);
    await seedShellState(page, BOTH_DOCKED);
    await mount<typeof AppShellStory>(STORY, {});
    await expect(page.locator(CONTEXT)).toHaveAttribute("data-panel-mode", "docked");
    const docked = await resolvedLength(page, "var(--list-track-docked)");
    const [, listTrack = 0] = await shellTracks(page);
    expect(docked).toBeCloseTo(listTrack, 0);
    expect(docked).toBeLessThan(await resolvedLength(page, "var(--panel-w)"));
    await page.getByRole("button", { name: "Hide list panel", exact: true }).click();
    await expect(page.locator(LIST)).toHaveAttribute("data-panel-mode", "collapsed");
    expect(await resolvedLength(page, "var(--list-track-docked)")).toBeCloseTo(docked, 0);
  });
});

test.describe("a section swap", () => {
  test.beforeEach(async ({ corpus, page }) => {
    await page.setViewportSize(WIDE);
    await seedShellState(page, { activeSection: "chats" });
    await routeMotion(page, corpus);
  });

  test("with motion off the swap to Home arms no FLIP, keeps .shell-main in its corridor and scores no shift; with motion on the swap back runs it", async ({
    mount,
    page,
  }) => {
    await emulateMedia(page, { motion: "reduce" });
    await mount<typeof AppShellStory>(STORY, {});
    await expect(page.locator(LIST)).toHaveAttribute("data-panel-mode", "docked");
    await waitForShellIdle(page);
    await recordAnimationStarts(page);
    await recordLayoutShift(page);
    const startX = await mainX(page);
    await startSampler(page, ["main"]);
    await page.locator(".shell-rail").getByRole("button", { name: SECTION_LABELS.home, exact: true }).click();
    await expect.poll(() => mainX(page)).not.toBe(startX);
    await waitForShellIdle(page);
    const endX = await mainX(page);
    const samples = (await readSamples(page)).map((frame) => frame["main"] ?? Number.NaN);
    expect(Math.abs(endX - startX)).toBeGreaterThan(REAL_TRACK);
    expect(nonEmpty(samples).filter((x) => !(x >= Math.min(startX, endX) - 1 && x <= Math.max(startX, endX) + 1))).toStrictEqual([]);
    expect(await animationStarts(page)).toStrictEqual([]);
    const swapped = await layoutShift(page);
    expect(swapped).toBeLessThan(CLS_BUDGET);
    await plantShift(page);
    expect(await layoutShift(page)).toBeGreaterThan(swapped);

    await emulateMedia(page, {});
    await page.locator(".shell-rail").getByRole("button", { name: SECTION_LABELS.chats, exact: true }).click();
    await expect.poll(() => animationStarts(page)).toContain("shell-main-flip");
  });

  test("a read of a box the page does not have throws with the box's name, instead of measuring a NaN corridor", async ({ mount, page }) => {
    await mount<typeof AppShellStory>(STORY, {});
    await expect(page.locator(LIST)).toHaveAttribute("data-panel-mode", "docked");
    // The section has no room, so the transcript row is absent: both readers must say so.
    await expect(readBoxes(page, ["row"])).rejects.toThrow(`The row box (${DOOR_BOXES.row}) is absent`);
    await startSampler(page, ["row"]);
    await expect
      .poll(() =>
        readSamples(page).then(
          () => "read",
          (error: Error) => error.message,
        ),
      )
      .toBe(`The row box (${DOOR_BOXES.row}) is absent`);
    await expect(readBoxes(page, SECTION_BOXES)).resolves.toMatchObject({ main: expect.any(Number) });
  });

  test("under full motion the swap captures the content pane only, crossfaded at a fixed scale", async ({ mount, page }) => {
    await page.addInitScript(() => {
      const seen: { pseudos: string[]; groupMorphs: boolean; fit: string; anchor: string; oldReturns: boolean }[] = [];
      Reflect.set(globalThis, "__viewTransitions", seen);
      const start = document.startViewTransition.bind(document);
      document.startViewTransition = (update?: StartViewTransitionOptions | ViewTransitionUpdateCallback): ViewTransition => {
        const transition = start(update);
        // Sampled only until THIS transition finishes, so the next swap's fresh old snapshot is never read as a return.
        let finished = false;
        const stop = (): void => {
          finished = true;
        };
        transition.finished.then(stop, stop);
        transition.ready
          .then(() => {
            const pseudos = document
              .getAnimations()
              .map((animation) => (animation.effect instanceof KeyframeEffect ? animation.effect.pseudoElement : null))
              .filter((pseudo): pseudo is string => pseudo?.startsWith("::view-transition") === true);
            const image = getComputedStyle(document.documentElement, "::view-transition-new(orb-section-content)");
            const record = {
              pseudos,
              groupMorphs: pseudos.some((pseudo) => pseudo.startsWith("::view-transition-group(")),
              fit: image.objectFit,
              anchor: image.objectPosition,
              oldReturns: false,
            };
            seen.push(record);
            // The outgoing pane fades out and must stay out until the incoming one finishes: flag any return.
            const old = getComputedStyle(document.documentElement, "::view-transition-old(orb-section-content)");
            let faded = false;
            const tick = (): void => {
              if (finished || !document.documentElement.matches(":active-view-transition")) {
                return;
              }
              const opacity = Number.parseFloat(old.opacity);
              record.oldReturns ||= faded && opacity > 0.5;
              faded ||= opacity < 0.05;
              requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          })
          .catch(() => undefined);
        return transition;
      };
    });
    await mount<typeof AppShellStory>(STORY, {});
    const grid = page.locator(".shell-grid");
    for (const [label, id] of [
      [SECTION_LABELS.home, "home"],
      [SECTION_LABELS.chats, "chats"],
      [SECTION_LABELS.characters, "characters"],
    ] as const) {
      await page.locator(".shell-rail").getByRole("button", { name: label, exact: true }).click();
      await expect(grid).toHaveAttribute("data-section", id);
      await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition"));
    }
    const seen = z
      .array(z.object({ pseudos: z.array(z.string()), groupMorphs: z.boolean(), fit: z.string(), anchor: z.string(), oldReturns: z.boolean() }))
      .parse(await page.evaluate((): unknown => Reflect.get(globalThis, "__viewTransitions")));
    expect(seen.length).toBeGreaterThan(0);
    const pseudos = seen.flatMap((transition) => transition.pseudos);
    expect(pseudos).toContain("::view-transition-new(orb-section-content)");
    expect(nonEmpty(pseudos).filter((pseudo) => pseudo.includes("(root)"))).toStrictEqual([]);
    await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition"));
    expect(seen.map(({ groupMorphs, fit, anchor, oldReturns }) => ({ groupMorphs, fit, anchor, oldReturns }))).toStrictEqual(
      seen.map(() => ({ groupMorphs: false, fit: "none", anchor: "0px 0px", oldReturns: false })),
    );
  });
});

const PHASE_TOLERANCE_MS = 1;
const ENTRY_PLAYBACK_RATE = 0.001;

// Hold the document timeline, not individual rows: newcomers must inherit the production observer's cached origin.
async function holdDoorClock(page: Page, button: string, selector: string, animationName: string): Promise<AsyncDisposable> {
  const cdp = await page.context().newCDPSession(page);
  const release = async (): Promise<void> => {
    try {
      await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
    } finally {
      await cdp.detach();
    }
  };
  try {
    await cdp.send("Animation.enable");
    await cdp.send("Animation.setPlaybackRate", { playbackRate: ENTRY_PLAYBACK_RATE });
    await page.getByRole("button", { name: button, exact: true }).dispatchEvent("click");
    await page.waitForFunction(
      ({ target, name, phase }) => {
        const animation = document
          .querySelector(target)
          ?.getAnimations()
          .find((candidate) => candidate instanceof CSSAnimation && candidate.animationName === name);
        return animation?.playState === "running" && Number(animation.currentTime) > phase;
      },
      { target: selector, name: animationName, phase: 2 * PHASE_TOLERANCE_MS },
    );
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
    return { [Symbol.asyncDispose]: release };
  } catch (error) {
    await release();
    throw error;
  }
}

test.describe("a row mounted mid-door", () => {
  test("joins the list door's flip in phase instead of starting its own from the corner", async ({ corpus, mount, page }) => {
    await seedShellState(page, BOTH_DOCKED);
    await routeMotion(page, corpus);
    await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: roomId });
    await expect(page.locator(DOOR_BOXES.row).first()).toBeVisible();
    await waitForShellIdle(page);
    // The tracks already mounted, kept in page memory so the read below can tell a newcomer from them.
    await page.evaluate(() => {
      for (const track of document.querySelectorAll('[data-track="chat"]')) {
        track.setAttribute("data-ct-at-rest", "");
      }
    });
    await using _clock = await holdDoorClock(page, "Hide list panel", ".shell-main", "shell-main-flip");
    const read = await page.evaluate(async () => {
      const frame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));
      const scroller = document.querySelector('[data-slot="message-list-scroll"]');
      if (scroller === null) {
        throw new Error("The transcript scroller is absent");
      }
      const flip = (element: Element | null, name: string): Animation | undefined =>
        element?.getAnimations().find((candidate) => candidate instanceof CSSAnimation && candidate.animationName === name);
      const reference = flip(document.querySelector(".shell-main"), "shell-main-flip");
      if (reference === undefined) {
        throw new Error("The held list door animation is absent");
      }
      scroller.scrollTop = 0;
      let newcomers: Element[] = [];
      while (reference.playState === "running" && newcomers.length === 0) {
        await frame();
        newcomers = Array.from(document.querySelectorAll('[data-track="chat"]')).filter((track) => !track.hasAttribute("data-ct-at-rest"));
      }
      // Read in the next painted frame, over the newcomers still mounted then: the list drops rows it scrolled past.
      await frame();
      const mounted = Array.from(document.querySelectorAll('[data-track="chat"]')).filter((track) => !track.hasAttribute("data-ct-at-rest"));
      return {
        reference: reference.playState === "running" ? Number(reference.currentTime) : null,
        newcomers: mounted.map((track) => {
          const animation = flip(track, "shell-centre-flip");
          return animation === undefined ? null : Number(animation.currentTime);
        }),
      };
    });
    expect(read.reference, "the door's flip had already finished, so the read proves nothing").not.toBeNull();
    expect(read.reference).toBeGreaterThan(2 * PHASE_TOLERANCE_MS);
    expect(read.newcomers.length, "the scroll mounted no row mid-door, so the read proves nothing").toBeGreaterThan(0);
    for (const time of read.newcomers) {
      expect(Math.abs((time ?? Number.NaN) - (read.reference ?? Number.NaN))).toBeLessThan(PHASE_TOLERANCE_MS);
    }
  });
});

test.describe("a row mounted mid flank door", () => {
  test("joins the flank door's flip in phase instead of starting its own from the corner", async ({ corpus, mount, page }) => {
    await seedShellState(page, { activeSection: "chats" });
    await routeMotion(page, corpus, {}, true);
    await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: roomId });
    await expect(page.locator(DOOR_BOXES.row).first()).toBeVisible();
    await expect(page.getByText(FLANK_PANEL, { exact: true })).toBeVisible();
    await waitForShellIdle(page);
    await using _clock = await holdDoorClock(
      page,
      `Hide ${SIDECAR_PANELS_NOUN}`,
      '[data-slot="chat-room-flank-row"] [data-track="chat"]',
      "room-flank-centre-flip",
    );
    const read = await page.evaluate(async (maxFrames) => {
      const frame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));
      const scroller = document.querySelector('[data-slot="message-list-scroll"]');
      if (scroller === null) {
        throw new Error("The transcript scroller is absent");
      }
      // Read the row fresh each time: the room may re-render it across the door.
      const row = (): Element | null => document.querySelector('[data-slot="chat-room-flank-row"]');
      const flip = (element: Element): Animation | undefined =>
        element.getAnimations().find((candidate) => candidate instanceof CSSAnimation && candidate.animationName === "room-flank-centre-flip");
      const tracks = (): Element[] => Array.from(row()?.querySelectorAll('[data-track="chat"]') ?? []);
      const armed = new Set(tracks().filter((track) => flip(track) !== undefined));
      // Read before the scroll: the held clock fixes this time, and the scroll can replace every armed row.
      const at = Array.from(armed)
        .map(flip)
        .find((animation) => animation?.playState === "running");
      const reference = at === undefined ? null : Number(at.currentTime);
      scroller.scrollTop = 0;
      const newcomers = (): Element[] => tracks().filter((track) => !armed.has(track));
      for (let frames = 0; frames < maxFrames && newcomers().length === 0; frames += 1) {
        await frame();
      }
      await frame();
      return {
        reference,
        newcomers: newcomers().map((track) => {
          const animation = flip(track);
          return animation === undefined ? null : Number(animation.currentTime);
        }),
      };
    }, SAMPLE_FRAMES);
    expect(read.reference, "the door's flip had already finished, so the read proves nothing").not.toBeNull();
    expect(read.reference).toBeGreaterThan(2 * PHASE_TOLERANCE_MS);
    expect(read.newcomers.length, "the scroll mounted no row mid-door, so the read proves nothing").toBeGreaterThan(0);
    for (const time of read.newcomers) {
      expect(Math.abs((time ?? Number.NaN) - (read.reference ?? Number.NaN))).toBeLessThan(PHASE_TOLERANCE_MS);
    }
  });
});

test.describe("a door cut short", () => {
  test("a resize to a phone mid-door cancels the flip and releases its stamp", async ({ corpus, mount, page }) => {
    await seedShellState(page, BOTH_DOCKED);
    await routeMotion(page, corpus);
    await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: roomId });
    await expect(page.locator(DOOR_BOXES.row).first()).toBeVisible();
    await waitForShellIdle(page);
    // The page's animation clock stands still for the door, so its flip cannot end before the resize lands; the
    // release can then only come from the cancel.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Animation.enable");
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
    try {
      // Dispatched on the button: a stopped clock never lets the page's own transitions settle, which a pointer click's
      // actionability wait and hit test need.
      await page.getByRole("button", { name: "Hide list panel", exact: true }).dispatchEvent("click");
      await expect(page.locator(".shell-grid")).toHaveAttribute("data-list-flip", /.*/u);
      await page.setViewportSize(PHONE);
      await expect(page.locator(".shell-grid")).not.toHaveAttribute("data-list-flip", /.*/u);
    } finally {
      await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
      await cdp.detach();
    }
  });
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true, viewport: PHONE });

  test("the docking list sheet never enters from beyond its own width, and no shell box carries a FLIP rule", async ({ corpus, mount, page }) => {
    await seedShellState(page, { activeSection: "chats" });
    await routeMotion(page, corpus);
    await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: roomId });
    await expect(page.locator(DOOR_BOXES.composer)).toBeVisible();
    await expect(page.locator(DOOR_BOXES.row).first()).toBeVisible();
    await expect(page.locator(LIST)).toHaveAttribute("data-panel-mode", "collapsed");
    await waitForShellIdle(page);
    const width = Math.round((await page.locator(LIST).boundingBox())?.width ?? 0);
    expect(width).toBeGreaterThan(REAL_TRACK);
    await startSampler(page, ["listPanel"]);
    // Each mutation-observer delivery is one task's writes, so the stamp's records, kept by delivery, show whether the
    // stamp was dropped in the task that wrote it or waited for an animation to end.
    await page.evaluate(() => {
      const deliveries: (string | null)[][] = [];
      Reflect.set(globalThis, "__flipStamps", deliveries);
      const grid = document.querySelector(".shell-grid");
      if (grid === null) {
        throw new Error("The shell grid is absent");
      }
      new MutationObserver((records) => deliveries.push(records.map((record) => record.oldValue))).observe(grid, {
        attributeFilter: ["data-list-flip"],
        attributeOldValue: true,
      });
    });
    await page.getByRole("button", { name: sectionBackName(SECTION_LABELS.chats), exact: true }).click();
    await expect(page.locator(LIST)).toHaveAttribute("data-panel-mode", "docked");
    // The phone arms no FLIP, so nothing would ever end one: the stamp is released in the commit that wrote it.
    await expect(page.locator(".shell-grid")).not.toHaveAttribute("data-list-flip", /.*/u);
    expect(z.array(z.array(z.string().nullable())).parse(await page.evaluate((): unknown => Reflect.get(globalThis, "__flipStamps")))).toStrictEqual([
      [null, "in"],
    ]);
    const names = await page
      .locator(`${DOOR_BOXES.main}, ${DOOR_BOXES.trail}, ${LIST}, ${CONTEXT}`)
      .evaluateAll((elements) => elements.map((element) => getComputedStyle(element).animationName));
    expect(names).toStrictEqual(["none", "none", "none", "none"]);
    await waitForShellIdle(page);
    const xs = (await readSamples(page)).map((frame) => frame["listPanel"] ?? Number.NaN);
    expect(xs.length).toBeGreaterThan(2);
    expect(nonEmpty(xs).filter((x) => !(x >= -width - HOLD_SLACK && x <= HOLD_SLACK))).toStrictEqual([]);
    // The stamp is gone before any style reads it, so each arm is stamped here and read on the list band's action, the
    // one box a desktop door moves inside the list pane: on a phone no arm may move it.
    const arms = await page.locator(DOOR_BOXES.listAction).evaluate((action) => {
      const grid = document.querySelector(".shell-grid");
      if (grid === null) {
        throw new Error("The shell grid is absent");
      }
      return [
        ["data-list-flip", "in"],
        ["data-context-flip", "in"],
        ["data-list-settle", "in"],
      ].map(([name = "", value = ""]) => {
        grid.setAttribute(name, value);
        const style = getComputedStyle(action);
        const read = `${name}: ${style.animationName} / ${style.translate}`;
        grid.removeAttribute(name);
        return read;
      });
    });
    expect(arms).toStrictEqual(["data-list-flip: none / none", "data-context-flip: none / none", "data-list-settle: none / none"]);
  });

  test("every section swap and every selection crossfades one named region on each side, the list when the list is the screen", async ({
    corpus,
    mount,
    page,
  }) => {
    await page.addInitScript(() => {
      interface Capture {
        step: string;
        before: number;
        after: number;
        pseudos: string[];
        refused: string | null;
      }
      const seen: Capture[] = [];
      Reflect.set(globalThis, "__swapCaptures", seen);
      Reflect.set(globalThis, "__swapStep", "mount");
      // How many rendered boxes carry the content's capture name: the old side is read as the swap starts, the new side
      // once it is ready. The shell's sheets carry names of their own during a swap, so they are not counted.
      const named = (): number =>
        [...document.body.querySelectorAll("*")].filter(
          (el) => getComputedStyle(el).viewTransitionName === "orb-section-content" && el.getClientRects().length > 0,
        ).length;
      const start = document.startViewTransition.bind(document);
      document.startViewTransition = (update?: StartViewTransitionOptions | ViewTransitionUpdateCallback): ViewTransition => {
        const record: Capture = { step: String(Reflect.get(globalThis, "__swapStep")), before: named(), after: -1, pseudos: [], refused: null };
        seen.push(record);
        const transition = start(update);
        transition.ready.then(
          () => {
            record.after = named();
            record.pseudos = document
              .getAnimations()
              .map((animation) => (animation.effect instanceof KeyframeEffect ? animation.effect.pseudoElement : null))
              .filter((pseudo): pseudo is string => pseudo?.startsWith("::view-transition") === true);
          },
          // A duplicate name refuses the transition, and the user sees a hard cut.
          (error: unknown) => {
            record.refused = error instanceof Error ? error.name : String(error);
          },
        );
        return transition;
      };
    });
    const [character] = (await (await root.internalCallerFor(root.ownerId)).character.list({})).items;
    if (character === undefined) {
      throw new Error("The corpus has no character");
    }
    const characterName = character.name;
    await seedShellState(page, { activeSection: "chats" });
    await routeMotion(page, corpus);
    await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: roomId });
    await expect(page.locator(DOOR_BOXES.composer)).toBeVisible();
    const grid = page.locator(".shell-grid");
    const settle = (): Promise<unknown> => page.waitForFunction(() => !document.documentElement.matches(":active-view-transition"));
    const step = async (name: string, act: () => Promise<void>, landed: () => Promise<void>): Promise<void> => {
      await page.evaluate((label) => Reflect.set(globalThis, "__swapStep", label), name);
      await act();
      await landed();
      await settle();
    };
    const tab = (label: string): Promise<void> => page.locator(".shell-rail").getByRole("button", { name: label, exact: true }).tap();
    const inSection =
      (id: string): (() => Promise<void>) =>
      (): Promise<void> =>
        expect(grid).toHaveAttribute("data-section", id);

    await settle();
    await step(
      "room closes to the list",
      () => page.getByRole("button", { name: sectionBackName(SECTION_LABELS.chats), exact: true }).tap(),
      () => expect(grid).toHaveAttribute("data-list-mode", "docked"),
    );
    await step("list to list", () => tab(SECTION_LABELS.characters), inSection("characters"));
    await step("list to content", () => tab(SECTION_LABELS.home), inSection("home"));
    await step("content to list", () => tab(SECTION_LABELS.characters), inSection("characters"));
    await step(
      "list opens a character",
      () => page.locator(LIST).getByText(characterName, { exact: true }).first().tap(),
      () => expect(grid).not.toHaveAttribute("data-list-mode", "docked"),
    );
    // A room screen has no tab bar, so a selection's content leaves for another section from Characters.
    await step("selection to another section", () => tab(SECTION_LABELS.chats), inSection("chats"));
    await step(
      "list opens a room",
      () => page.locator(LIST).getByText(roomTitle, { exact: true }).first().tap(),
      () => expect(page.locator(DOOR_BOXES.composer)).toBeVisible(),
    );

    const captures = z
      .array(z.object({ step: z.string(), before: z.number(), after: z.number(), pseudos: z.array(z.string()), refused: z.string().nullable() }))
      .parse(await page.evaluate((): unknown => Reflect.get(globalThis, "__swapCaptures")));
    const crossfade = { before: 1, after: 1, refused: null, old: true, new: true };
    const judged = captures.map(({ step: name, before, after, pseudos, refused }) => ({
      step: name,
      before,
      after,
      refused,
      old: pseudos.includes("::view-transition-old(orb-section-content)"),
      new: pseudos.includes("::view-transition-new(orb-section-content)"),
    }));
    // Every section swap raises a transition; a selection may join one, but whatever it raises must crossfade too.
    expect(judged.map(({ step: name }) => name)).toEqual(
      expect.arrayContaining(["list to list", "list to content", "content to list", "selection to another section"]),
    );
    expect(judged).toStrictEqual(judged.map(({ step: name }) => ({ step: name, ...crossfade })));
  });
});

const HELD_SWAPS = z.array(z.object({ groups: z.array(z.string()), refused: z.string().nullable() }));

/**
 * Wrap the swap driver so each transition records its capture groups as it becomes ready: every name a box carries on
 * the incoming side, and every name a snapshot animation runs under, which is how an outgoing-only group shows. It then
 * holds the first frame, every float's own motion with it, until the spec has photographed what covers what. Call it
 * before `mount()`, which navigates.
 */
async function holdSwapFirstFrame(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: { groups: string[]; refused: string | null }[] = [];
    Reflect.set(globalThis, "__heldSwaps", seen);
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = (update?: StartViewTransitionOptions | ViewTransitionUpdateCallback): ViewTransition => {
      const record: { groups: string[]; refused: string | null } = { groups: [], refused: null };
      seen.push(record);
      const transition = start(update);
      transition.ready.then(
        () => {
          // Paused before anything is read, so the frame the spec photographs is the first one.
          const held = document.getAnimations();
          for (const animation of held) {
            animation.pause();
          }
          const incoming = [...document.querySelectorAll("*")].map((element) => getComputedStyle(element).viewTransitionName);
          const animated = held
            .map((animation) => (animation.effect instanceof KeyframeEffect ? animation.effect.pseudoElement : null))
            .map((pseudo) => /^::view-transition-[a-z-]+\((.+)\)$/u.exec(pseudo ?? "")?.[1] ?? "none");
          record.groups = [...new Set([...incoming, ...animated])].filter((name) => name !== "none").sort();
          Reflect.set(globalThis, "__swapHeld", true);
          const release = (): void => {
            if (Reflect.get(globalThis, "__swapRelease") !== true) {
              requestAnimationFrame(release);
              return;
            }
            for (const animation of held) {
              animation.play();
            }
          };
          requestAnimationFrame(release);
        },
        (error: unknown) => {
          record.refused = error instanceof Error ? error.name : String(error);
        },
      );
      return transition;
    };
  });
}

interface Clip {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A region of the viewport, cut from a whole-viewport shot. A clipped shot taken while a swap holds its frame lands
 *  offset from the clip in Chromium, so every frame a held one is compared with is cut the same way. */
async function clipShot(page: Page, clip: Clip): Promise<Buffer> {
  const whole = await page.screenshot();
  const viewport = page.viewportSize();
  const { width } = await sharp(whole).metadata();
  if (viewport === null) {
    throw new Error("The page has no viewport to cut a clip from");
  }
  const scale = width / viewport.width;
  return await sharp(whole)
    .extract({
      left: Math.round(clip.x * scale),
      top: Math.round(clip.y * scale),
      width: Math.round(clip.width * scale),
      height: Math.round(clip.height * scale),
    })
    .png()
    .toBuffer();
}

/** Photograph `clip` on the held first frame of the swap `act` starts, release it, and return the frame with every swap's
 *  record. A float that moves with the swap names its clip as a read of where it is on that frame. A case that judges one
 *  layer under another names the groups above it in `setAside`, which the photograph leaves out. */
async function heldSwapFrame(
  page: Page,
  clip: Clip | (() => Promise<Clip>),
  act: () => Promise<void>,
  setAside: readonly string[] = [],
): Promise<{ readonly frame: Buffer; readonly swaps: z.infer<typeof HELD_SWAPS> }> {
  await act();
  await page.waitForFunction(() => Reflect.get(globalThis, "__swapHeld") === true);
  const aside =
    setAside.length === 0
      ? null
      : await page.addStyleTag({ content: setAside.map((group) => `::view-transition-group(${group}) { visibility: hidden; }`).join("\n") });
  const frame = await clipShot(page, typeof clip === "function" ? await clip() : clip);
  await aside?.evaluate((style): void => {
    style.parentNode?.removeChild(style);
  });
  await page.evaluate(() => Reflect.set(globalThis, "__swapRelease", true));
  await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition"));
  return { frame, swaps: HELD_SWAPS.parse(await page.evaluate((): unknown => Reflect.get(globalThis, "__heldSwaps"))) };
}

/** The mean absolute difference per channel between two shots of one clip, 0 to 255. A float captured for a swap loses
 *  the backdrop it blurs, so its snapshot is near its live paint but not byte-equal to it. */
async function frameDistance(a: Buffer, b: Buffer): Promise<number> {
  const [left, right] = await Promise.all([sharp(a).raw().toBuffer(), sharp(b).raw().toBuffer()]);
  if (left.length !== right.length || left.length === 0) {
    throw new Error("The two shots are not of one clip");
  }
  let total = 0;
  for (const [index, value] of left.entries()) {
    total += Math.abs(value - (right[index] ?? value));
  }
  return total / left.length;
}

/** The held frame is the float's own frame, not the frame the float was missing from. */
async function expectFloatHeld(held: Buffer, withFloat: Buffer, withoutFloat: Buffer): Promise<void> {
  // The control: the two reference frames tell the float apart.
  expect(await frameDistance(withFloat, withoutFloat)).toBeGreaterThan(0);
  expect(await frameDistance(held, withFloat)).toBeLessThan(await frameDistance(held, withoutFloat));
}

// A band of the phone screen the open Context sheet paints as its bare body, below its empty-state copy, where the
// list behind it paints rows.
const SHEET_BODY = { x: 0, y: 320, width: PHONE.width, height: 420 } as const;

test.describe("a section swap under the phone Context sheet", () => {
  test.use({ hasTouch: true, viewport: PHONE });

  test("keeps the sheet above the list's snapshot through the transition", async ({ corpus, mount, page }) => {
    await holdSwapFirstFrame(page);
    await seedShellState(page, { activeSection: "chats" });
    await routeMotion(page, corpus);
    await mount<typeof AppShellStory>(STORY, {});
    const grid = page.locator(".shell-grid");
    await expect(grid).toHaveAttribute("data-list-mode", "docked");
    await waitForShellIdle(page);
    const listAlone = await clipShot(page, SHEET_BODY);

    await page.getByRole("button", { name: contextToggleLabel(true), exact: true }).tap();
    await expect(page.locator(CONTEXT)).toHaveAttribute("data-panel-mode", "overlay");
    await waitForShellIdle(page);
    const sheetOpen = await clipShot(page, SHEET_BODY);
    // The control: the band tells the two apart, so a held frame equal to the sheet's is not the list's.
    expect(sheetOpen.equals(listAlone)).toBe(false);

    // The frame under the sheet is inert, so the swap comes from a door that is live over it: the palette's Go to row. The
    // palette leaves with the outgoing side on its own layer, which the case after this one judges, so it is set aside here.
    await page.keyboard.press("Meta+KeyK");
    const palette = page.getByRole("dialog", { name: COMMAND_MODAL_TITLE, exact: true });
    const { frame, swaps } = await heldSwapFrame(
      page,
      SHEET_BODY,
      () => palette.getByRole("option", { name: SECTION_LABELS.characters, exact: true }).click(),
      ["orb-shell-floats"],
    );
    await expect(grid).toHaveAttribute("data-section", "characters");

    // Before the fix the held frame was the old list's snapshot painted over the sheet.
    expect(frame.equals(sheetOpen)).toBe(true);
    expect(swaps).toStrictEqual([{ groups: expect.arrayContaining(["orb-shell-context-sheet", "orb-shell-floats", "orb-section-content"]), refused: null }]);
  });
});

const TOAST = '[data-slot="toast-root"]';

test.describe("a section swap under a portalled float", () => {
  test.describe("on a phone", () => {
    test.use({ hasTouch: true, viewport: PHONE });

    test("keeps a notice above the content's snapshot through the transition", async ({ corpus, mount, page }) => {
      await holdSwapFirstFrame(page);
      // The chat list is the phone's screen and paints its rows under the notice, so its snapshot would cover the notice.
      await seedShellState(page, { activeSection: "chats" });
      await routeMotion(page, corpus);
      await mount<typeof AppShellStory>(STORY, {});
      await expect(page.locator(".shell-grid")).toHaveAttribute("data-list-mode", "docked");
      const list = page.locator(LIST);
      await waitForShellIdle(page);
      // A stray file drop is the production way to raise a notice over the content.
      const raise = async (): Promise<void> => {
        expect(await dropOn(list, { file: "card.png", type: "image/png" })).toBe(true);
      };
      await raise();
      const notice = await settledBox(page.locator(TOAST));
      await page.getByRole("button", { name: TOAST_CLOSE_NAME, exact: true }).click();
      await expect(page.locator(TOAST)).toHaveCount(0);
      await waitForShellIdle(page);
      const contentAlone = await clipShot(page, notice);
      await raise();
      expect(await settledBox(page.locator(TOAST))).toEqual(notice);
      await waitForShellIdle(page);
      const noticeOpen = await clipShot(page, notice);
      // The notice keeps clear of the incoming screen's chrome, so on the held frame it already sits where that screen puts it.
      const noticeNow = async (): Promise<Clip> => {
        const box = await page.locator(TOAST).boundingBox();
        if (box === null) {
          throw new Error("The notice has no box on the held frame");
        }
        return box;
      };
      const { frame, swaps } = await heldSwapFrame(page, noticeNow, () =>
        page.locator(".shell-rail").getByRole("button", { name: SECTION_LABELS.characters, exact: true }).tap(),
      );
      await expect(page.locator(".shell-grid")).toHaveAttribute("data-section", "characters");
      // The notice is still up once the swap lands: it is a float the swap keeps.
      await expect(page.locator(TOAST)).toHaveCount(1);
      // Before the fix the held frame was the outgoing content's snapshot painted over the notice.
      await expectFloatHeld(frame, noticeOpen, contentAlone);
      expect(swaps).toStrictEqual([{ groups: expect.arrayContaining(["orb-shell-toasts"]), refused: null }]);
    });
  });

  test("keeps the palette above the content's snapshot as its Go to row leaves for another section", async ({ corpus, mount, page }) => {
    await page.setViewportSize(WIDE);
    await holdSwapFirstFrame(page);
    await seedShellState(page, { activeSection: "chats" });
    await routeMotion(page, corpus);
    await mount<typeof AppShellStory>(STORY, {});
    await waitForShellIdle(page);
    const palette = page.getByRole("dialog", { name: COMMAND_MODAL_TITLE, exact: true });
    await page.keyboard.press("Meta+KeyK");
    const box = await settledBox(palette);
    await page.keyboard.press("Escape");
    await expect(palette).toBeHidden();
    await waitForShellIdle(page);
    const contentAlone = await clipShot(page, box);
    await page.keyboard.press("Meta+KeyK");
    expect(await settledBox(palette)).toEqual(box);
    await waitForShellIdle(page);
    const paletteOpen = await clipShot(page, box);
    const { frame, swaps } = await heldSwapFrame(page, box, () => palette.getByRole("option", { name: SECTION_LABELS.characters, exact: true }).click());
    await expect(page.locator(".shell-grid")).toHaveAttribute("data-section", "characters");
    await expect(palette).toBeHidden();
    // Before the fix the palette closed before the old frame was taken, and the held frame was the content alone.
    await expectFloatHeld(frame, paletteOpen, contentAlone);
    expect(swaps).toStrictEqual([{ groups: expect.arrayContaining(["orb-shell-floats"]), refused: null }]);
  });
});

test("at an overlay width a closing details sheet keeps its box below the topbar for its whole exit", async ({ corpus, mount, page }) => {
  await page.setViewportSize(OVERLAY_WIDTH);
  await seedShellState(page, { activeSection: "chats" });
  await routeMotion(page, corpus);
  await mount<typeof AppShellStory>(STORY, {});
  const pane = page.locator(CONTEXT);
  await page.getByRole("button", { name: contextToggleLabel(true), exact: true }).click();
  await expect(pane).toHaveAttribute("data-panel-mode", "overlay");
  await waitForShellIdle(page);
  const openTop = Math.round((await pane.boundingBox())?.y ?? Number.NaN);
  expect(openTop).toBeGreaterThan(0);
  await page.evaluate((limit) => {
    const panel = document.querySelector('.shell-panel[data-panel-side="context"]');
    const tops: number[] = [];
    Reflect.set(globalThis, "__sheetTops", tops);
    let frames = 0;
    const tick = (): void => {
      const box = panel?.getBoundingClientRect();
      if (box !== undefined && box.left < window.innerWidth) {
        tops.push(Math.round(box.top));
      }
      frames += 1;
      if (frames < limit) {
        requestAnimationFrame(tick);
      }
    };
    requestAnimationFrame(tick);
  }, SAMPLE_FRAMES);
  await page.getByRole("button", { name: contextToggleLabel(false), exact: true }).click();
  await expect(pane).toHaveAttribute("data-panel-mode", "collapsed");
  await waitForShellIdle(page);
  const tops = z.array(z.number()).parse(await page.evaluate((): unknown => Reflect.get(globalThis, "__sheetTops")));
  expect(tops.length).toBeGreaterThan(3);
  expect(nonEmpty(tops).filter((top) => top !== openTop)).toStrictEqual([]);
});

/** Per frame once the context pane is collapsing and still on screen: the shadow it casts. Read back by {@link exitShadows}. */
function sampleExitShadows(page: Page): Promise<void> {
  return page.evaluate((limit) => {
    const panel = document.querySelector('.shell-panel[data-panel-side="context"]');
    const shadows: string[] = [];
    Reflect.set(globalThis, "__sheetShadows", shadows);
    let frames = 0;
    const tick = (): void => {
      const box = panel?.getBoundingClientRect();
      if (panel?.getAttribute("data-panel-mode") === "collapsed" && box !== undefined && box.left < window.innerWidth) {
        shadows.push(getComputedStyle(panel).boxShadow);
      }
      frames += 1;
      if (frames < limit) {
        requestAnimationFrame(tick);
      }
    };
    requestAnimationFrame(tick);
  }, SAMPLE_FRAMES);
}

async function exitShadows(page: Page): Promise<string[]> {
  return z.array(z.string()).parse(await page.evaluate((): unknown => Reflect.get(globalThis, "__sheetShadows")));
}

// A held transition serializes its start colour in its interpolation space (`oklab`), the resting value in the
// authored one (`oklch`), so two reads of one shadow compare on their layers' offsets, blurs, spreads and insets.
const SHADOW_COLOR = /okl(?:ab|ch)\([^)]*\)/gu;
const shadowLayers = (shadow: string): string => shadow.replace(SHADOW_COLOR, "colour");

// A pane sliding over content is a float (ui-surface-and-interaction-rules §2.4): it casts until it is off screen.
for (const [regime, viewport] of [
  ["an overlay-width desktop", OVERLAY_WIDTH],
  ["a phone", PHONE],
] as const) {
  test(`on ${regime} a closing context sheet casts its open float shadow on every frame it is on screen`, async ({ corpus, mount, page }) => {
    await page.setViewportSize(viewport);
    await seedShellState(page, { activeSection: "chats" });
    await routeMotion(page, corpus);
    await mount<typeof AppShellStory>(STORY, {});
    const pane = page.locator(CONTEXT);
    await page.getByRole("button", { name: contextToggleLabel(true), exact: true }).click();
    await expect(pane).toHaveAttribute("data-panel-mode", "overlay");
    await waitForShellIdle(page);
    const openShadow = await pane.evaluate((el) => getComputedStyle(el).boxShadow);
    expect(openShadow).not.toBe("none");
    await sampleExitShadows(page);
    // The phone sheet's own dismiss stands in for the topbar toggle while it is open.
    const close =
      viewport === PHONE
        ? pane.getByRole("button", { name: panelCloseName(contextPaneLabel(SECTION_LABELS.chats)), exact: true })
        : page.getByRole("button", { name: contextToggleLabel(false), exact: true });
    await close.click();
    await expect(pane).toHaveAttribute("data-panel-mode", "collapsed");
    await waitForShellIdle(page);
    const shadows = await exitShadows(page);
    expect(shadows.length).toBeGreaterThan(3);
    expect(shadows.map(shadowLayers)).toStrictEqual(shadows.map(() => shadowLayers(openShadow)));
    // Parked off screen it casts nothing, so no shadow spills past the edge it left by.
    await expect(pane).toHaveCSS("box-shadow", "none");
  });
}

test("under reduced motion a closing context sheet leaves with its shadow in one frame", async ({ corpus, mount, page }) => {
  await emulateMedia(page, { motion: "reduce" });
  await page.setViewportSize(OVERLAY_WIDTH);
  await seedShellState(page, { activeSection: "chats" });
  await routeMotion(page, corpus);
  await mount<typeof AppShellStory>(STORY, {});
  const pane = page.locator(CONTEXT);
  await page.getByRole("button", { name: contextToggleLabel(true), exact: true }).click();
  await expect(pane).toHaveAttribute("data-panel-mode", "overlay");
  await expect(pane).toHaveCSS("transition-property", "none");
  await sampleExitShadows(page);
  await page.getByRole("button", { name: contextToggleLabel(false), exact: true }).click();
  await expect(pane).toHaveAttribute("data-panel-mode", "collapsed");
  await expect(pane).toHaveCSS("box-shadow", "none");
  // The floor removes the slide, so no frame finds the pane on screen once it is parked.
  expect(await exitShadows(page)).toStrictEqual([]);
});

// The thread's rows and the composer sit on one axis whether the plugin column is in the row, parked or absent, and the
// composer glides with the rows when the column joins or leaves.
const ROOM_TRACKS = {
  chat: '[data-slot="chat-room-flank-row"] [data-slot="message-row"]',
  composer: '[data-slot="chat-room-composer-region"] [data-track="composer"]',
} as const;
const FLANK_ROOM = { activeSection: "chats", panelOverrides: { chats: { list: "collapsed", context: "collapsed" } } } as const;

// What each resting state of the column asks of the room: whether it is registered, and whether its edge control hid it.
const COLUMN_STATE_NAMES = ["absent", "inline", "parked"] as const;
type ColumnState = (typeof COLUMN_STATE_NAMES)[number];
const COLUMN_STATES = {
  absent: { flank: false, hidden: false },
  inline: { flank: true, hidden: false },
  parked: { flank: true, hidden: true },
} as const satisfies Record<ColumnState, { readonly flank: boolean; readonly hidden: boolean }>;

interface TrackBox {
  readonly left: number;
  readonly width: number;
}

function readTracks(page: Page): Promise<Record<keyof typeof ROOM_TRACKS, TrackBox>> {
  return page.evaluate((selectors) => {
    const box = (selector: string): TrackBox => {
      const element = Array.from(document.querySelectorAll(selector)).at(-1);
      if (element === undefined) {
        throw new Error(`The track ${selector} is absent`);
      }
      const { left, width } = element.getBoundingClientRect();
      return { left, width };
    };
    return { chat: box(selectors.chat), composer: box(selectors.composer) };
  }, ROOM_TRACKS);
}

const centreOf = (track: TrackBox): number => track.left + track.width / 2;

/** Mount the named group room in the shell. */
function mountRoom(mount: PlaywrightTestArgs["mount"]): Promise<unknown> {
  return mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: roomId });
}

/** Serve the room at `width` with the column in `state`; the caller mounts it. */
async function routeRoom(page: Page, corpus: CorpusPlayback, width: number, state: ColumnState): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await seedShellState(page, FLANK_ROOM);
  await routeMotion(page, corpus, {}, COLUMN_STATES[state].flank);
}

/** Where the mounted room's two tracks stand once the column is in `state` and the room is still. */
async function restingTracks(page: Page, state: ColumnState): Promise<Record<keyof typeof ROOM_TRACKS, TrackBox>> {
  await page.locator(ROOM_TRACKS.chat).last().waitFor();
  if (COLUMN_STATES[state].hidden) {
    await page.getByRole("button", { name: `Hide ${SIDECAR_PANELS_NOUN}`, exact: true }).click();
    await page.getByRole("button", { name: `Show ${SIDECAR_PANELS_NOUN}`, exact: true }).waitFor();
  }
  await waitForShellIdle(page);
  return readTracks(page);
}

const AxisFrames = z.array(z.object({ chat: z.number(), composer: z.number(), flipping: z.boolean() }));

/** Press `leg` and read both tracks' centres on every frame after it, with the resting boxes either side. */
async function toggleRecorded(
  page: Page,
  leg: string,
): Promise<{
  readonly before: Record<keyof typeof ROOM_TRACKS, TrackBox>;
  readonly after: Record<keyof typeof ROOM_TRACKS, TrackBox>;
  readonly frames: z.infer<typeof AxisFrames>;
}> {
  const before = await readTracks(page);
  await page.evaluate(
    ({ selectors, limit }) => {
      const frames: { chat: number; composer: number; flipping: boolean }[] = [];
      Reflect.set(globalThis, "__axisFrames", frames);
      const centre = (selector: string): number => {
        const box = Array.from(document.querySelectorAll(selector)).at(-1)?.getBoundingClientRect();
        return box === undefined ? Number.NaN : box.left + box.width / 2;
      };
      const tick = (): void => {
        frames.push({
          chat: centre(selectors.chat),
          composer: centre(selectors.composer),
          flipping: document.querySelector('[data-slot="chat-room-flank-row"]')?.hasAttribute("data-flank-flip") === true,
        });
        if (frames.length < limit) {
          requestAnimationFrame(tick);
        }
      };
      requestAnimationFrame(tick);
    },
    { selectors: ROOM_TRACKS, limit: SAMPLE_FRAMES },
  );
  await page.getByRole("button", { name: leg, exact: true }).click();
  await page.waitForFunction((limit) => {
    const frames: unknown = Reflect.get(globalThis, "__axisFrames");
    return Array.isArray(frames) && frames.length >= limit;
  }, SAMPLE_FRAMES);
  const frames = AxisFrames.parse(await page.evaluate((): unknown => Reflect.get(globalThis, "__axisFrames")));
  await waitForShellIdle(page);
  return { before, after: await readTracks(page), frames };
}

// The keyframes the room's glide runs on the rows and on the composer; the CSS owns the names.
const GLIDE_ANIMATIONS = ["room-flank-centre-flip", "room-flank-composer-flip"] as const;
const GLIDE_HELD_DURATION = "20s";
const GLIDE_POLL_MS = 50;
// Where in the glide the tracks are read: its first instant, its middle and its last.
const GLIDE_POINTS = [0, 0.5, 1] as const;
const GlideCentres = z.array(z.object({ chat: z.number(), composer: z.number() }));

/**
 * Press `leg` and freeze both glides the instant they start, then read both tracks' centres at the start, middle and end
 * of the glide. The glide is read where it stands, never by painted frames, so a slow frame cannot hide a snap or invent one.
 */
async function toggleGlideSampled(
  page: Page,
  leg: string,
): Promise<{
  readonly before: Record<keyof typeof ROOM_TRACKS, TrackBox>;
  readonly after: Record<keyof typeof ROOM_TRACKS, TrackBox>;
  readonly centres: z.infer<typeof GlideCentres>;
}> {
  const before = await readTracks(page);
  // A glide this long outlasts any stalled first frame, so it is still running when it is frozen and read.
  await page.addStyleTag({ content: `.shell-grid { --shell-motion: ${GLIDE_HELD_DURATION}; }` });
  await page.evaluate((glideNames) => {
    const names: readonly string[] = glideNames;
    const onStart = (event: Event): void => {
      if (!(event instanceof AnimationEvent && names.includes(event.animationName))) {
        return;
      }
      for (const animation of document.getAnimations()) {
        if (animation instanceof CSSAnimation && names.includes(animation.animationName)) {
          animation.pause();
        }
      }
      Reflect.set(globalThis, "__glideFrozen", true);
    };
    Reflect.set(globalThis, "__glideFrozen", false);
    document.addEventListener("animationstart", onStart, { capture: true, once: true });
    // An animation starts on a rendered frame, so keep frames coming until the glide is frozen.
    const pump = (): void => {
      if (Reflect.get(globalThis, "__glideFrozen") !== true) {
        requestAnimationFrame(pump);
      }
    };
    requestAnimationFrame(pump);
  }, GLIDE_ANIMATIONS);
  await page.getByRole("button", { name: leg, exact: true }).click();
  await page.waitForFunction(() => Reflect.get(globalThis, "__glideFrozen") === true, undefined, { polling: GLIDE_POLL_MS });
  const centres = GlideCentres.parse(
    await page.evaluate(
      ({ selectors, glideNames, points }) => {
        const names: readonly string[] = glideNames;
        const glides = document
          .getAnimations()
          .filter((animation): animation is CSSAnimation => animation instanceof CSSAnimation && names.includes(animation.animationName));
        const centre = (selector: string): number => {
          const box = Array.from(document.querySelectorAll(selector)).at(-1)?.getBoundingClientRect();
          return box === undefined ? Number.NaN : box.left + box.width / 2;
        };
        const read = (point: number): { chat: number; composer: number } => {
          for (const glide of glides) {
            const duration = Number(glide.effect?.getComputedTiming().duration);
            glide.currentTime = duration * point;
          }
          return { chat: centre(selectors.chat), composer: centre(selectors.composer) };
        };
        const sampled = points.map(read);
        // The stretched duration reaches every shell animation the toggle started, so all of them end here.
        for (const animation of document.getAnimations()) {
          if (animation.timeline instanceof DocumentTimeline && animation.playState !== "finished") {
            animation.finish();
          }
        }
        return sampled;
      },
      { selectors: ROOM_TRACKS, glideNames: GLIDE_ANIMATIONS, points: GLIDE_POINTS },
    ),
  );
  await waitForShellIdle(page);
  return { before, after: await readTracks(page), centres };
}

/** Serve the room with the column in the row at 1440 under `motion`; the caller mounts it. */
async function routeFlankRoom(page: Page, corpus: CorpusPlayback, motion: "no-preference" | "reduce"): Promise<void> {
  await emulateMedia(page, { motion });
  await routeRoom(page, corpus, 1440, "inline");
}

async function settleFlankRoom(page: Page): Promise<void> {
  await page.getByText(FLANK_PANEL, { exact: true }).waitFor();
  await waitForShellIdle(page);
}

/** How far the two tracks' middles stand apart. Their caps differ by design (the dial and the reading measure), so their edges meet only where both caps give way to the room. */
function axisGap(tracks: Record<keyof typeof ROOM_TRACKS, TrackBox>): number {
  return Math.abs(centreOf(tracks.chat) - centreOf(tracks.composer));
}

/** A viewport height at WIDE_REM20's width whose port the short room's thread outgrows. */
const SHORT_PORT_HEIGHT = 400;
/** Frames a thread state must hold before the next step, so a step's settle is sampled, not only its first frame. */
const THREAD_SETTLE_FRAMES = 10;
/** A bound on the thread sampler, so it cannot outlive its case. */
const THREAD_SAMPLE_LIMIT = 1200;
const THREAD_SCROLLER = '[data-slot="message-list-scroll"]';
const GUTTER_PROPERTY = "--orb-message-list-gutter";

const ThreadFrame = z.object({ chat: z.number(), composer: z.number(), gutter: z.number(), property: z.string(), overflows: z.boolean() });
type ThreadFrame = z.infer<typeof ThreadFrame>;

/** Record the tracks' middles and the thread's scroller (the width it gives up, the property it publishes, whether its rows overflow) on every animation frame from now on, up to the bound. */
function startThreadSampler(page: Page): Promise<void> {
  return page.evaluate(
    ({ selectors, scroller, property, limit }) => {
      const frames: Record<string, number | string | boolean>[] = [];
      Reflect.set(globalThis, "__threadFrames", frames);
      const centre = (selector: string): number => {
        const box = Array.from(document.querySelectorAll(selector)).at(-1)?.getBoundingClientRect();
        return box === undefined ? Number.NaN : box.left + box.width / 2;
      };
      const tick = (): void => {
        const el = document.querySelector<HTMLElement>(scroller);
        if (el !== null) {
          frames.push({
            chat: centre(selectors.chat),
            composer: centre(selectors.composer),
            gutter: el.offsetWidth - el.clientWidth,
            property: el.style.getPropertyValue(property),
            overflows: el.scrollHeight > el.clientHeight,
          });
        }
        if (frames.length < limit) {
          requestAnimationFrame(tick);
        }
      };
      requestAnimationFrame(tick);
    },
    { selectors: ROOM_TRACKS, scroller: THREAD_SCROLLER, property: GUTTER_PROPERTY, limit: THREAD_SAMPLE_LIMIT },
  );
}

/** Wait until the sampled thread has held `overflows` for {@link THREAD_SETTLE_FRAMES} frames. */
function waitForThreadOverflow(page: Page, overflows: boolean): Promise<unknown> {
  return page.waitForFunction(
    ({ want, settle }) => {
      const frames: unknown = Reflect.get(globalThis, "__threadFrames");
      if (!Array.isArray(frames) || frames.length < settle) {
        return false;
      }
      return frames.slice(-settle).every((frame: unknown) => typeof frame === "object" && frame !== null && Reflect.get(frame, "overflows") === want);
    },
    { want: overflows, settle: THREAD_SETTLE_FRAMES },
  );
}

async function readThreadFrames(page: Page): Promise<ThreadFrame[]> {
  return z.array(ThreadFrame).parse(await page.evaluate((): unknown => Reflect.get(globalThis, "__threadFrames")));
}

/** The room's door and axis cases, under one scrollbar regime. */
function roomMotionCases(it: typeof test, scrollbars: ScrollbarRegime): void {
  it.describe(`${scrollbars.title}the doors in an open room`, () => {
    it.beforeEach(async ({ page }) => {
      await page.setViewportSize(WIDE);
      await seedShellState(page, { activeSection: "chats" });
    });

    it("the LIST door holds every box it moves on the first painted frame and in its corridor, both ways, and releases its flip", async ({
      corpus,
      mount,
      page,
    }) => {
      await routeMotion(page, corpus);
      await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: roomId });
      await expect(page.locator(DOOR_BOXES.composer)).toBeVisible();
      await expect(page.locator(DOOR_BOXES.row).first()).toBeVisible();
      await expect(page.locator(LIST)).toHaveAttribute("data-panel-mode", "docked");
      // The composer's track is capped at the reading measure and the row's at the dial, so the two share a centre, not an edge.
      const [rowCentre = Number.NaN, composerCentre = Number.NaN] = await page.evaluate(
        (selectors) =>
          selectors.map((selector) => {
            const box = document.querySelector(selector)?.getBoundingClientRect();
            return box === undefined ? Number.NaN : box.x + box.width / 2;
          }),
        [DOOR_BOXES.row, DOOR_BOXES.composer],
      );
      expect(Math.abs(rowCentre - composerCentre)).toBeLessThanOrEqual(1);
      for (const leg of ["Hide list panel", "Show list panel"]) {
        const census = await driveDoor(page, leg, ROOM_BOXES);
        expect(flipFrame(census)).toBeGreaterThan(-1);
        const verdict = doorVerdict(census, LIST_DOOR);
        expect(verdict.travelled).toBeGreaterThan(0);
        expect(verdict.cuts).toStrictEqual([]);
        expect(verdict.strays).toStrictEqual([]);
        // The END-pinned trail's honest distance is zero: its corridor is a point.
        expect(Math.abs((census.end["trail"] ?? 0) - (census.rest["trail"] ?? 0))).toBeLessThanOrEqual(1);
        await expect(page.locator(".shell-grid")).not.toHaveAttribute("data-list-flip", /.*/u);
      }
    });

    it("the CONTEXT door holds every box it moves, the list band's action included, both ways, and releases its flip", async ({ corpus, mount, page }) => {
      await routeMotion(page, corpus);
      await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: roomId });
      await expect(page.locator(DOOR_BOXES.composer)).toBeVisible();
      await expect(page.locator(DOOR_BOXES.row).first()).toBeVisible();
      await expect(page.locator(CONTEXT)).toHaveAttribute("data-panel-mode", "collapsed");
      for (const leg of [contextToggleLabel(true), contextToggleLabel(false)]) {
        const census = await driveDoor(page, leg, ROOM_BOXES);
        expect(flipFrame(census)).toBeGreaterThan(-1);
        const verdict = doorVerdict(census, CONTEXT_DOOR);
        expect(verdict.travelled).toBeGreaterThan(0);
        expect(verdict.cuts).toStrictEqual([]);
        expect(verdict.strays).toStrictEqual([]);
        await expect(page.locator(".shell-grid")).not.toHaveAttribute("data-context-flip", /.*/u);
      }
    });

    it("the centred carriers' counter is half of .shell-main's FLIP, the other way", async ({ corpus, mount, page }) => {
      await routeMotion(page, corpus);
      await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: roomId });
      await expect(page.locator(DOOR_BOXES.composer)).toBeVisible();
      await expect(page.locator(DOOR_BOXES.row).first()).toBeVisible();
      await waitForShellIdle(page);
      for (const leg of ["Hide list panel", "Show list panel"]) {
        await recordFlipKeyframes(page);
        await page.getByRole("button", { name: leg, exact: true }).click();
        await expect.poll(async () => Object.keys(await flipKeyframes(page))).toEqual(expect.arrayContaining(["shell-main-flip", "shell-centre-flip"]));
        const { "shell-main-flip": main = Number.NaN, "shell-centre-flip": centre = Number.NaN } = await flipKeyframes(page);
        expect(Math.abs(main)).toBeGreaterThan(REAL_TRACK);
        expect(Math.abs(centre * -2 - main)).toBeLessThan(1);
        await waitForShellIdle(page);
      }
    });

    it("with motion off both doors arm no animation, hold the trail and the carriers in their corridors, and release the settle", async ({
      corpus,
      mount,
      page,
    }) => {
      await emulateMedia(page, { motion: "reduce" });
      await routeMotion(page, corpus);
      await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: roomId });
      await expect(page.locator(DOOR_BOXES.composer)).toBeVisible();
      await expect(page.locator(DOOR_BOXES.row).first()).toBeVisible();
      await waitForShellIdle(page);
      await recordAnimationStarts(page);
      const grid = page.locator(".shell-grid");
      for (const [leg, boxes] of [
        ["Hide list panel", LIST_DOOR],
        [contextToggleLabel(true), CONTEXT_DOOR],
      ] as const) {
        const census = await driveDoor(page, leg, ROOM_BOXES);
        const verdict = doorVerdict(
          census,
          boxes.filter((box) => box !== "listPanel" && box !== "contextPanel"),
        );
        expect(verdict.strays).toStrictEqual([]);
        await expect(grid).not.toHaveAttribute("data-list-settle", /.*/u);
        await expect(grid).not.toHaveAttribute("data-context-settle", /.*/u);
      }
      expect(await animationStarts(page)).toStrictEqual([]);
    });

    it("a collapsing LIST pane keeps its squeezed width for the whole exit and re-enters at it", async ({ corpus, mount, page }) => {
      await seedShellState(page, BOTH_DOCKED);
      await routeMotion(page, corpus);
      await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: roomId });
      await expect(page.locator(CONTEXT)).toHaveAttribute("data-panel-mode", "docked");
      await waitForShellIdle(page);
      expect((await readBoxes(page, SECTION_BOXES))["listPanelWidth"]).toBeLessThan((await resolvedLength(page, "var(--panel-w)")) - HOLD_SLACK);
      for (const leg of ["Hide list panel", "Show list panel"]) {
        const census = await driveDoor(page, leg, ROOM_BOXES);
        const verdict = doorVerdict(census, ["listPanelWidth", ...LIST_DOOR]);
        expect(verdict.cuts).toStrictEqual([]);
        expect(verdict.strays).toStrictEqual([]);
      }
    });
  });

  it.describe(`${scrollbars.title}the doors at rem 20`, () => {
    it("docking the list at 1280, where the reading cap binds while docked, holds the shell's boxes", async ({ corpus, mount, page }) => {
      await page.setViewportSize(WIDE);
      await seedShellState(page, { activeSection: "chats" });
      await routeMotion(page, corpus, { fontScale: REM20 });
      await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: roomId });
      await expect(page.locator(DOOR_BOXES.composer)).toBeVisible();
      await expect(page.locator(DOOR_BOXES.row).first()).toBeVisible();
      await expect.poll(() => rootFontPx(page)).toBeCloseTo(UA_ROOT_PX * REM20, 0);
      const dockedWidth = await page.locator(DOOR_BOXES.composer).evaluate((element) => Math.round(element.getBoundingClientRect().width));
      await driveDoor(page, "Hide list panel", ROOM_BOXES);
      // The cap binds while docked, so the carrier grows once the track goes: the clamped regime this case is for.
      expect(await page.locator(DOOR_BOXES.composer).evaluate((element) => Math.round(element.getBoundingClientRect().width))).toBeGreaterThan(
        dockedWidth + HOLD_SLACK,
      );
      const verdict = doorVerdict(await driveDoor(page, "Show list panel", ROOM_BOXES), ["main", "trail", "listPanel", ...CARRIERS]);
      expect(verdict.travelled).toBeGreaterThan(0);
      expect(verdict.cuts).toStrictEqual([]);
      expect(verdict.strays).toStrictEqual([]);
    });

    it("at 1680 the context door holds its boxes and a collapsing list keeps its exit width", async ({ corpus, mount, page }) => {
      await page.setViewportSize(WIDE_REM20);
      await seedShellState(page, { activeSection: "chats" });
      await routeMotion(page, corpus, { fontScale: REM20 });
      await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: roomId });
      await expect(page.locator(DOOR_BOXES.composer)).toBeVisible();
      await expect(page.locator(DOOR_BOXES.row).first()).toBeVisible();
      await expect.poll(() => rootFontPx(page)).toBeCloseTo(UA_ROOT_PX * REM20, 0);
      for (const leg of [contextToggleLabel(true), contextToggleLabel(false), contextToggleLabel(true)]) {
        const verdict = doorVerdict(await driveDoor(page, leg, ROOM_BOXES), CONTEXT_DOOR);
        expect(verdict.cuts).toStrictEqual([]);
        expect(verdict.strays).toStrictEqual([]);
      }
      await expect(page.locator(CONTEXT)).toHaveAttribute("data-panel-mode", "docked");
      expect((await readBoxes(page, SECTION_BOXES))["listPanelWidth"]).toBeLessThan((await resolvedLength(page, "var(--panel-w)")) - HOLD_SLACK);
      for (const leg of ["Hide list panel", "Show list panel"]) {
        const verdict = doorVerdict(await driveDoor(page, leg, ROOM_BOXES), ["listPanelWidth"]);
        expect(verdict.cuts).toStrictEqual([]);
        expect(verdict.strays).toStrictEqual([]);
      }
    });
  });

  it.describe(`${scrollbars.title}the room's one axis`, () => {
    it(`the thread's port ${scrollbars.scrollbarTakesSpace ? "gives up the scrollbar's width on both edges" : "keeps the scroller's whole width"}`, async ({
      corpus,
      mount,
      page,
    }) => {
      await routeRoom(page, corpus, WIDE.width, "absent");
      await mountRoom(mount);
      await restingTracks(page, "absent");
      const port = await page.locator('[data-slot="message-list-scroll"]').evaluate((scroller) => {
        const box = scroller.getBoundingClientRect();
        const rows = scroller.querySelector('[data-slot="message-list-viewport"]')?.getBoundingClientRect();
        return {
          gutter: box.width - scroller.clientWidth,
          start: (rows?.left ?? Number.NaN) - box.left,
          end: box.right - (rows?.right ?? Number.NaN),
        };
      });
      expect(port.gutter > 0, "whether the thread's scrollbar takes space").toBe(scrollbars.scrollbarTakesSpace);
      // The port gives up what the scrollbar takes, and in equal halves, so the rows centre where the composer does.
      expect(port.start + port.end).toBeCloseTo(port.gutter, 0);
      expect(Math.abs(port.start - port.end)).toBeLessThanOrEqual(LAYOUT_SUBPIXEL_PX);
    });

    it("a short thread that outgrows its port and shrinks back keeps the rows on the composer's axis on every frame and publishes the gutter it gives up", async ({
      corpus,
      mount,
      page,
    }) => {
      await routeRoom(page, corpus, WIDE_REM20.width, "absent");
      await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: shortRoomId });
      await restingTracks(page, "absent");
      await startThreadSampler(page);
      await waitForThreadOverflow(page, false);
      const [short] = await readThreadFrames(page);
      expect(short?.overflows, "the thread starts inside its port, so the growth below is its first overflow").toBe(false);
      expect.soft((short?.gutter ?? 0) > 0, "the gutter is reserved before the thread first overflows").toBe(scrollbars.scrollbarTakesSpace);
      {
        // Twice the engine's text size grows the rows past the port and keeps the desktop shell at this width.
        await using _text = await setPlatformTextSize(page, 2);
        await waitForThreadOverflow(page, true);
      }
      await waitForThreadOverflow(page, false);
      // The port shrinking under the rows is the other way into overflow, and a zoom's way of changing the scrollbar.
      await page.setViewportSize({ width: WIDE_REM20.width, height: SHORT_PORT_HEIGHT });
      await waitForThreadOverflow(page, true);
      await page.setViewportSize(WIDE_REM20);
      await waitForThreadOverflow(page, false);
      const frames = await readThreadFrames(page);
      expect(new Set(frames.map((frame) => frame.overflows)), "the frames cover the thread in and out of overflow").toStrictEqual(new Set([true, false]));
      expect(
        nonEmpty(frames).filter((frame) => Math.abs(frame.chat - frame.composer) > LAYOUT_SUBPIXEL_PX),
        "frames off the composer's axis",
      ).toStrictEqual([]);
      expect(
        nonEmpty(frames).filter((frame) => frame.property !== (frame.gutter > 0 ? `${String(frame.gutter)}px` : "")),
        "frames whose published gutter is not the one the port gives up",
      ).toStrictEqual([]);
    });

    for (const width of [1280, 1440]) {
      for (const state of COLUMN_STATE_NAMES) {
        it(`at ${String(width)} the rows and the composer share a middle with the column ${state}`, async ({ corpus, mount, page }) => {
          await routeRoom(page, corpus, width, state);
          await mountRoom(mount);
          expect(axisGap(await restingTracks(page, state))).toBeLessThanOrEqual(LAYOUT_SUBPIXEL_PX);
        });
      }
    }

    it("the composer glides with the rows when the column leaves and joins, with no snap at either toggle", async ({ corpus, mount, page }) => {
      await routeFlankRoom(page, corpus, "no-preference");
      await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: roomId });
      await settleFlankRoom(page);
      for (const leg of [`Hide ${SIDECAR_PANELS_NOUN}`, `Show ${SIDECAR_PANELS_NOUN}`]) {
        const { before, after, centres } = await toggleGlideSampled(page, leg);
        expect(axisGap(before), "before").toBeLessThanOrEqual(LAYOUT_SUBPIXEL_PX);
        expect(axisGap(after), "after").toBeLessThanOrEqual(LAYOUT_SUBPIXEL_PX);
        // Every point of the glide has the two tracks on one axis.
        expect(nonEmpty(centres).filter((point) => Math.abs(point.chat - point.composer) > LAYOUT_SUBPIXEL_PX)).toStrictEqual([]);
        const travel = centreOf(after.composer) - centreOf(before.composer);
        expect(Math.abs(travel), "the toggle moved nothing, so the read proves nothing").toBeGreaterThan(REAL_TRACK / 2);
        const [first, middle, last] = centres;
        // The composer starts where it stood, is still on its way at the middle of the glide, and ends where the room puts it.
        const travelled = (centre: number | undefined): number => Math.abs((centre ?? Number.NaN) - centreOf(before.composer));
        expect(travelled(first?.composer), "the glide's first instant").toBeLessThanOrEqual(LAYOUT_SUBPIXEL_PX);
        expect(travelled(middle?.composer), "the glide's middle moved").toBeGreaterThan(LAYOUT_SUBPIXEL_PX);
        expect(travelled(middle?.composer), "the glide's middle has not arrived").toBeLessThan(Math.abs(travel) - LAYOUT_SUBPIXEL_PX);
        expect(Math.abs((last?.composer ?? Number.NaN) - centreOf(after.composer)), "the glide's last instant").toBeLessThanOrEqual(LAYOUT_SUBPIXEL_PX);
      }
    });

    it("with motion off the composer and the rows still move together, and no flip runs", async ({ corpus, mount, page }) => {
      await routeFlankRoom(page, corpus, "reduce");
      await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: roomId });
      await settleFlankRoom(page);
      for (const leg of [`Hide ${SIDECAR_PANELS_NOUN}`, `Show ${SIDECAR_PANELS_NOUN}`]) {
        const { before, after, frames } = await toggleRecorded(page, leg);
        expect(axisGap(before), "before").toBeLessThanOrEqual(LAYOUT_SUBPIXEL_PX);
        expect(axisGap(after), "after").toBeLessThanOrEqual(LAYOUT_SUBPIXEL_PX);
        expect(nonEmpty(frames).filter((frame) => Math.abs(frame.chat - frame.composer) > LAYOUT_SUBPIXEL_PX)).toStrictEqual([]);
        expect(Math.abs(centreOf(after.composer) - centreOf(before.composer)), "the toggle moved nothing, so the read proves nothing").toBeGreaterThan(
          REAL_TRACK / 2,
        );
        expect(nonEmpty(frames).some((frame) => frame.flipping)).toBe(false);
      }
    });
  });
}

roomMotionCases(test, SCROLLBAR_REGIMES.default);
roomMotionCases(classicScrollbarTest, SCROLLBAR_REGIMES.classic);
