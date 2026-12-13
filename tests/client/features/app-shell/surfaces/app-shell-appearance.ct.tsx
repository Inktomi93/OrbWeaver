// The shell's appearance effects as the browser renders them: the glass, elevation and contrast cascade on the production
// panes, the dials it stamps on the root, the remembered boot hint, and what survives a handover to the pending mark.

import { crc32, deflateSync } from "node:zlib";
import { contextToggleLabel, screenOverviewDoorName } from "@orb/client/lib";
import { BLOB_ROUTE, storedAssetSchema } from "@orb/contracts/assets";
import { CSRF_HEADER } from "@orb/contracts/identity";
import type { AppearanceSettings, OsPreferenceMode } from "@orb/contracts/settings/appearance";
import { appearanceSettingsSchema, BLUR_SURFACES, ELEVATIONS } from "@orb/contracts/settings/appearance";
import { THEME_CHAT_STYLES } from "@orb/contracts/theme";
import { UPLOAD_FILE_FIELD } from "@orb/contracts/uploads";
import type { CharacterId, ChatId, ThemeId } from "@orb/kit/ids";
import type { SurfacePolarity } from "@orb/kit/theme-derivation";
import { AA_NON_TEXT_RATIO, AA_NORMAL_RATIO, readingPlateAlpha, wcagContrastRatio } from "@orb/kit/theme-derivation";
import {
  emulateMedia,
  landedMutedContrast,
  paintedArt,
  pixel,
  pixelContrast,
  releaseEmulatedMedia,
  resolvedLength,
  seedShellState,
} from "@orb/testkit/browser/spec";
import { channelName, createShellAmbientReads, ROOM_PROCEDURES, routeTrpc, SECTION_LABELS, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { CorpusPlayback } from "@orb/testkit/iso";
import { nameShape, nonEmpty } from "@orb/testkit/iso";
import { captureCookieAuth, createCorpusHarness } from "@orb/testkit/node/composed";
import { SEED_THEME_VALUE_SETS, TOKENS } from "@orb/ui/tokens";
import type { Locator, Page } from "@playwright/test";
import { BAND_NEW_LABEL } from "#client/lib/list-band-names.ts";
import { ROUTE_PENDING_NAME } from "#client/routes/route-pending-names.ts";
import type { AppShellModalStory, AppShellRoomStory, AppShellStory } from "./_app-shell-stories.tsx";
import type { ShellToPendingStory } from "./_shell-handover-stories.tsx";
import { PHONE, SHELL_STORIES, wallpaper } from "./app-shell-ct.ts";

const STORY = `${SHELL_STORIES}/AppShellStory`;
const MODAL_STORY = `${SHELL_STORIES}/AppShellModalStory`;
const ROOM_STORY = `${SHELL_STORIES}/AppShellRoomStory`;
const COMPOSER = '[data-slot="composer"]';
// A light room background carried by the room's only character.
const LIGHT_CARRIED_ROOM = { background: "oklch(0.96 0.01 90)" } as const;
// The roles a corpus room speaks in; no corpus room holds a system message.
const ROOM_ROLES = ["user", "assistant"] as const;
// Few enough of a room's last messages that all of them are on screen at the case viewport.
const TAIL_MESSAGES = 4;
const HANDOVER = "tests/client/features/app-shell/surfaces/_shell-handover-stories/ShellToPendingStory";
const LIST = '.shell-panel[data-panel-side="list"]';
const CONTEXT = '.shell-panel[data-panel-side="context"]';
const DIALOG = '[data-slot="dialog-popup"]';
const ART_LAYER = '[data-slot="theme-background-layer"]';
const WIDE = { width: 1280, height: 800 } as const;
// Wide enough for the desktop shell, too narrow to dock the list beside the content, so the list opens as an overlay.
const NARROW_DESKTOP = { width: 900, height: 900 } as const;
const BOTH_DOCKED = { activeSection: "chats", panelOverrides: { chats: { list: "docked", context: "docked" } } } as const;
// Every axis the cascade cases read, pinned so the corpus viewer's own appearance never decides a case.
const BASE_APPEARANCE: Partial<AppearanceSettings> = {
  backgroundImageKind: "none",
  chatStyle: "bubble",
  blurSurfaces: ["panels", "composer", "modals"],
  elevation: "flat",
  reducedMotion: "system",
  surfaceTexture: "none",
};
// The root attributes the appearance channel writes, read from the manifest.
const REDUCED_MOTION_ATTR = channelName("reducedMotion");
const BLUR_SURFACES_ATTR = channelName("blurSurfaces");
const SURFACE_TEXTURE_ATTR = channelName("surfaceTexture");
const SERVED = [...SECTION_PROCEDURES, ...ROOM_PROCEDURES].filter((path) => path !== "settings.getUserSettings");
// The reduced-motion floor writes `animation-duration: 0.01ms`, a literal with no token; anything under a
// millisecond is floored, and the unfloored glyph runs at the resolved `--motion-breathe`.
const FLOORED_MS = 1;
// The glass fill dials the contrast and reduced-transparency arms set, from their tokens.
const CONTRAST_FILL = TOKENS["blur.fill-contrast"].value;
const SOLID_FILL = TOKENS["blur.fill-solid"].value;
const CONTRAST_FILL_ALPHA = Number.parseFloat(CONTRAST_FILL) / 100;
// The UA root font size the `:root { font-size }` scale multiplies; no token names a browser default.
const UA_ROOT_PX = 16;
const LARGE_FONT_SCALE = 1.25;
const TRACK_WIDTHS = [1280, 1440, 1920] as const;
const DIAL_PCT = 50;
const READING_LINE_HEIGHT = 2;
const READING_LETTER_SPACING = 0.05;
const READING_BODY_SCALE = 1.6;
const BLACK_ART_PASSWORD = "synthetic-corpus-ct-black-art-password";
// Large enough that a cover fit paints it as a field, not a tile.
const BLACK_ART_SIDE = 64;
// Eight cells across the art, so a cover fit puts several black and white edges behind every line of a message.
const CHECKER_CELL = 8;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SHIMMER_CLASS = "orb-weave-shimmer";

type Root = Awaited<ReturnType<typeof createCorpusHarness>>;

let root: Root;
let lightThemeId: ThemeId;
test.beforeAll(async () => {
  root = await createCorpusHarness();
  const themes = await (await root.internalCallerFor(root.ownerId)).settings.listThemes();
  const light = themes.find((theme) => theme.isSeed && theme.name === "Light");
  if (light === undefined) {
    throw new Error("The corpus root has no seeded Light theme");
  }
  lightThemeId = light.id;
});

test.beforeEach(async ({ page }) => {
  await emulateMedia(page, { contrast: "no-preference", transparency: "no-preference" });
});

// The media session is per page and the page outlives the test; detach it so no later spec inherits the overrides.
test.afterEach(async ({ page }) => {
  await releaseEmulatedMedia(page);
});

test.afterAll(async () => {
  await root[Symbol.asyncDispose]();
});

/** The corpus viewer's settings with the cases' pinned appearance, `appearance` over it, and a selected theme when named. */
function appearanceSettings(
  corpus: CorpusPlayback,
  appearance: Partial<AppearanceSettings>,
  selectedThemeId?: ThemeId,
): CorpusPlayback["reads"]["settings.getUserSettings"][number]["output"] {
  const [captured] = corpus.reads["settings.getUserSettings"];
  if (captured === undefined) {
    throw new Error("The corpus has no settings capture");
  }
  const settings = captured.output;
  const theme = selectedThemeId === undefined ? settings.config.theme : { ...settings.config.theme, selectedThemeId };
  return { ...settings, config: { ...settings.config, theme, appearance: { ...settings.config.appearance, ...BASE_APPEARANCE, ...appearance } } };
}

/** Serve the shell and its sections, with the corpus viewer's settings carrying `appearance` and, when named, a selected theme. */
async function routeAppearance(page: Page, corpus: CorpusPlayback, appearance: Partial<AppearanceSettings>, selectedThemeId?: ThemeId): Promise<void> {
  await routeLiveAppearance(page, corpus, () => ({ appearance, selectedThemeId }));
}

async function routeStoredAppearance(page: Page, corpus: CorpusPlayback, appearance: Partial<AppearanceSettings>): Promise<void> {
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.settings.updateUserSettingsSection({ section: "appearance", patch: appearanceSettingsSchema.parse({ ...BASE_APPEARANCE, ...appearance }) });
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, root.ownerId),
    ...serveCorpusProcedures(caller, [...SERVED, "settings.getUserSettings"]),
  });
}

/** {@link routeAppearance} with the settings read each time the shell asks, so a case can remount on a different answer. */
async function routeLiveAppearance(
  page: Page,
  corpus: CorpusPlayback,
  read: () => { readonly appearance: Partial<AppearanceSettings>; readonly selectedThemeId?: ThemeId | undefined },
): Promise<void> {
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, root.ownerId),
    ...serveCorpusProcedures(await root.internalCallerFor(root.ownerId), SERVED),
    "settings.getUserSettings": () => {
      const { appearance, selectedThemeId } = read();
      return appearanceSettings(corpus, appearance, selectedThemeId);
    },
  });
}

/** A corpus room whose last messages hold both roles, so a bubble of each is on screen. */
async function groupRoomId(): Promise<ChatId> {
  const caller = await root.internalCallerFor(root.ownerId);
  for (const row of (await caller.chat.listChats({ limit: 100 })).items) {
    const { messages } = await caller.chat.listMessages({ chatId: row.id, limit: TAIL_MESSAGES });
    const spoken = new Set(messages.map((message) => message.role));
    if (ROOM_ROLES.every((role) => spoken.has(role))) {
      return row.id;
    }
  }
  throw new Error("No corpus room ends on both roles");
}

/** The room's composer and a bubble of each role are on screen. */
async function roomReady(page: Page): Promise<void> {
  await expect(page.locator(COMPOSER)).toBeVisible();
  for (const role of ROOM_ROLES) {
    await expect(bubble(page, role)).toBeVisible();
  }
}

function bubble(page: Page, role: (typeof ROOM_ROLES)[number]): Locator {
  return page.locator(`[data-role="${role}"] [data-slot="message-bubble"]`).first();
}

/** The luminance spread of a page region, decoded in the page: grain is paint, so only the pixels say how many films landed. */
async function noiseSpread(page: Page, box: { x: number; y: number; width: number; height: number }): Promise<number> {
  const shot = await page.screenshot({ clip: box });
  return page.evaluate(
    async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      context?.drawImage(image, 0, 0);
      const data = context?.getImageData(0, 0, image.width, image.height).data ?? new Uint8ClampedArray();
      const values: number[] = [];
      for (let index = 0; index < data.length; index += 4) {
        values.push(0.2126 * (data[index] ?? 0) + 0.7152 * (data[index + 1] ?? 0) + 0.0722 * (data[index + 2] ?? 0));
      }
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
      return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
    },
    `data:image/png;base64,${shot.toString("base64")}`,
  );
}

/** A one-grey PNG: pure black or white is the worst flat art a glass surface can sit over. */
function greyPng(side: number, grey: number): Buffer {
  return shadedPng(side, () => grey);
}

/** A black and white checkerboard: the busiest art there is, so text over it meets both extremes at once. */
function checkerPng(side: number, cell: number): Buffer {
  return shadedPng(side, (x, y) => ((Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0 ? 0 : 255));
}

/** A greyscale PNG whose every pixel is `shade(x, y)`, built byte for byte so no image library is needed. */
function shadedPng(side: number, shade: (x: number, y: number) => number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  // Bit depth 8, colour type 2 (truecolour); compression, filter and interlace stay 0.
  header.writeUInt8(8, 8);
  header.writeUInt8(2, 9);
  // Each row is a zero filter byte followed by its RGB triples.
  const stride = side * 3 + 1;
  const rows = Buffer.alloc(stride * side, 0);
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      rows.fill(shade(x, y), y * stride + 1 + x * 3, y * stride + 4 + x * 3);
    }
  }
  return Buffer.concat([PNG_SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

/**
 * A fresh corpus root whose owner uploaded `png` as a wallpaper through the production upload route and chose it, in
 * the given theme with every glass surface on and `appearance` over the pinned base. Its blob is served to the page
 * from the same root under the owner's own cookie.
 */
async function artRoot(page: Page, png: Buffer, selectedThemeId: ThemeId | null, appearance: Partial<AppearanceSettings> = {}): Promise<Root> {
  await using construction = new AsyncDisposableStack();
  const art = construction.use(await createCorpusHarness());
  const owner = await art.principalFor(art.ownerId);
  const { cookie } = await captureCookieAuth(art, owner, BLACK_ART_PASSWORD);
  const form = new FormData();
  form.set("kind", "background");
  form.set(UPLOAD_FILE_FIELD, new Blob([new Uint8Array(png)], { type: "image/png" }), "art.png");
  const uploaded = await art.http.request("/api/assets/upload", { method: "POST", headers: { cookie, [CSRF_HEADER]: "1", forwarded: "" }, body: form });
  if (!uploaded.ok) {
    throw new Error(`the wallpaper upload failed (${String(uploaded.status)})`);
  }
  const stored = storedAssetSchema.parse(await uploaded.json());
  const caller = await art.internalCallerFor(art.ownerId);
  await caller.settings.updateUserSettingsSection({
    section: "appearance",
    patch: {
      ...BASE_APPEARANCE,
      blurSurfaces: [...BLUR_SURFACES],
      ...appearance,
      backgroundImageKind: "asset",
      backgroundAssetId: stored.assetId,
      backgroundAssetHash: stored.hash,
      backgroundAssetMime: "image/png",
    },
  });
  await caller.settings.updateUserSettingsSection({ section: "theme", patch: { selectedThemeId } });
  await page.route(`**${BLOB_ROUTE}/**`, async (route) => {
    const url = new URL(route.request().url());
    const response = await art.http.request(`${url.pathname}${url.search}`, { headers: { cookie, forwarded: "" } });
    const headers = Object.fromEntries([...response.headers].filter(([name]) => name !== "set-cookie"));
    await route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) });
  });
  construction.move();
  return art;
}

/** The reading plate's alpha as the theme derivation sets it for the seeded Light palette's own background. */
function lightPlateFloor(): number {
  const [l = Number.NaN, c = Number.NaN, h = Number.NaN] = (
    /oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/u.exec(SEED_THEME_VALUE_SETS.light.vars[TOKENS["color.background"].cssVar]) ?? []
  )
    .slice(1)
    .map(Number);
  return readingPlateAlpha({ l, c, h });
}

/** The shell's reads for a room on `art`, opening on Chats. */
async function serveArtRoom(page: Page, corpus: Parameters<typeof createShellAmbientReads>[0], art: Root): Promise<void> {
  await seedShellState(page, { activeSection: "chats" });
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, root.ownerId),
    ...serveCorpusProcedures(await art.internalCallerFor(art.ownerId), [...SECTION_PROCEDURES, ...ROOM_PROCEDURES]),
  });
}

/** The seeded theme by name, or null for the corpus default. */
async function seedThemeId(name: string | null): Promise<ThemeId | null> {
  if (name === null) {
    return null;
  }
  const themes = await (await root.internalCallerFor(root.ownerId)).settings.listThemes();
  const seed = themes.find((theme) => theme.isSeed && theme.name === name);
  if (seed === undefined) {
    throw new Error(`The corpus root has no seeded ${name} theme`);
  }
  return seed.id;
}

/** The selected theme for a case: the corpus default for dark, the seeded Light theme for light. */
function themeIdFor(theme: SurfacePolarity): ThemeId | undefined {
  return theme === "light" ? lightThemeId : undefined;
}

function computed(locator: Locator, property: string, pseudo: string | null = null): Promise<string> {
  return locator.evaluate((element, [name, at]) => getComputedStyle(element, at).getPropertyValue(name), [property, pseudo] as const);
}

/** The alpha of the first colour in a computed `text-shadow`; the browser serialises a transparent colour with a zero alpha and an opaque one without. */
function haloAlpha(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const color = /^(?:rgba?|color|oklch|oklab)\([^)]*\)/u.exec(getComputedStyle(element).textShadow)?.[0] ?? "";
    const alpha = /\/\s*([\d.]+%?)\s*\)$|,\s*([\d.]+)\)$/u.exec(color);
    const raw = alpha?.[1] ?? alpha?.[2];
    if (raw === undefined) {
      return 1;
    }
    return Number.parseFloat(raw) / (raw.endsWith("%") ? 100 : 1);
  });
}

function rootValue(page: Page, property: string): Promise<string> {
  return page.evaluate((name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim(), property);
}

// A `color-mix()` fill serializes with a trailing `/ alpha)`, a legacy colour with a comma alpha, an opaque one with none.
function alphaOf(color: string): number {
  const slash = /\/\s*([\d.]+)\s*\)$/u.exec(color)?.[1];
  const comma = /^(?:rgba|hsla)\(.*,\s*([\d.]+)\s*\)$/u.exec(color)?.[1];
  return Number(slash ?? comma ?? 1);
}

async function fillAlpha(locator: Locator, pseudo: string | null = null): Promise<number> {
  return alphaOf(await computed(locator, "background-color", pseudo));
}

/** The pane's glass is painted on its `::before` carrier, so a blur or a glass fill is read there. */
function carrierBlur(pane: Locator): Promise<string> {
  return computed(pane, "backdrop-filter", "::before");
}

async function borderWidths(locator: Locator): Promise<string> {
  const sides = ["block-start", "inline-end", "block-end", "inline-start"];
  const widths = await Promise.all(sides.map((side) => computed(locator, `border-${side}-width`)));
  return widths.join(" ");
}

/** The shadow token resolved inside `host`, so it reads that box's theme ingredients. */
function resolvedShadow(host: Locator, token: string): Promise<string> {
  return host.evaluate((element, name) => {
    const probe = element.ownerDocument.createElement("div");
    probe.style.boxShadow = `var(${name})`;
    element.append(probe);
    const shadow = getComputedStyle(probe).boxShadow;
    probe.remove();
    return shadow;
  }, token);
}

/** `color-mix(in oklab, var(token) pct, partner)` resolved inside `host`, so it inherits that box's theme and colour scheme. */
function mixedFill(host: Locator, token: string, pct: string, partner: string): Promise<string> {
  return host.evaluate(
    (element, [name, amount, over]) => {
      const probe = element.ownerDocument.createElement("div");
      probe.style.backgroundColor = `color-mix(in oklab, var(${name}) ${amount}, ${over})`;
      element.append(probe);
      const fill = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return fill;
    },
    [token, pct, partner] as const,
  );
}

/** The list pane's inline-end seam against the pane a few pixels inside it, off the framebuffer. */
async function seamRatio(page: Page): Promise<number> {
  const box = await page.locator(LIST).boundingBox();
  if (box === null) {
    throw new Error("The list pane has no box to sample");
  }
  const y = Math.floor(box.y + box.height / 2);
  const edgeX = Math.floor(box.x + box.width) - 1;
  const [edge, inside] = await Promise.all([pixel(page, edgeX, y), pixel(page, edgeX - 8, y)]);
  const ratio = wcagContrastRatio(edge, inside);
  test.info().annotations.push({ type: "seam-contrast", description: `${ratio.toFixed(2)}:1 edge ${JSON.stringify(edge)} inside ${JSON.stringify(inside)}` });
  return ratio;
}

function animationMs(raw: string): number {
  return Number.parseFloat(raw) * (raw.endsWith("ms") ? 1 : 1000);
}

function glyphDurationMs(splash: Locator): Promise<number> {
  return splash
    .locator("svg")
    .evaluate((glyph) => getComputedStyle(glyph).animationDuration)
    .then(animationMs);
}

/** A weave shimmer appended at `selector`'s position, read for its animation duration. */
function shimmerMs(page: Page, selector: string): Promise<number> {
  return page
    .evaluate(
      ([at, shimmer]) => {
        const probe = document.createElement("div");
        probe.className = shimmer;
        document.querySelector(at)?.append(probe);
        const duration = getComputedStyle(probe).animationDuration;
        probe.remove();
        return duration;
      },
      [selector, SHIMMER_CLASS] as const,
    )
    .then(animationMs);
}

function breatheTokenMs(page: Page): Promise<number> {
  return page
    .evaluate((motionBreathe) => {
      const probe = document.createElement("div");
      probe.style.animationDuration = `var(${motionBreathe})`;
      document.body.append(probe);
      const duration = getComputedStyle(probe).animationDuration;
      probe.remove();
      return duration;
    }, TOKENS["motion.breathe"].cssVar)
    .then(animationMs);
}

/** Once the shell has stamped the setting, replace it with the router's pending mark. */
async function handOver(page: Page, reducedMotion: AppearanceSettings["reducedMotion"]): Promise<Locator> {
  await expect(page.locator("html")).toHaveAttribute(REDUCED_MOTION_ATTR, reducedMotion);
  await page.getByRole("button", { name: "Hand over", exact: true }).click();
  const splash = page.getByRole("status", { name: ROUTE_PENDING_NAME, exact: true });
  await expect(splash).toBeVisible();
  return splash;
}

test.describe("glass and elevation", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(WIDE);
  });

  for (const elevation of ["flat", "ramp"] as const) {
    test(`with the glass off, ${elevation} elevation leaves the panes, the reading surface and the topbar opaque`, async ({ corpus, mount, page }) => {
      await seedShellState(page, BOTH_DOCKED);
      await routeAppearance(page, corpus, { blurSurfaces: [], elevation });
      await mount<typeof AppShellStory>(STORY, {});
      await expect(page.locator(".shell-grid")).toHaveAttribute("data-elevation", elevation);
      await expect(page.locator(CONTEXT)).toHaveAttribute("data-panel-mode", "docked");
      for (const surface of [LIST, CONTEXT, ".shell-main", ".shell-topbar"]) {
        await expect.poll(() => fillAlpha(page.locator(surface))).toBe(1);
      }
      await expect.poll(() => carrierBlur(page.locator(LIST))).toBe("none");
    });
  }

  test("the panel glass beats ramp elevation: the pane paints no fill and its carrier is translucent glass", async ({ corpus, mount, page }) => {
    await routeAppearance(page, corpus, { blurSurfaces: ["panels"], elevation: "ramp" });
    await seedShellState(page, { activeSection: "chats" });
    await mount<typeof AppShellStory>(STORY, {});
    const pane = page.locator(LIST);
    await expect(page.locator(".shell-grid")).toHaveAttribute("data-elevation", "ramp");
    await expect.poll(() => fillAlpha(pane)).toBeLessThan(1);
    await expect.poll(() => fillAlpha(pane, "::before")).toBeLessThan(1);
    await expect.poll(() => carrierBlur(pane)).toContain("blur(");
    await expect.poll(() => carrierBlur(pane)).toContain("saturate(");
  });

  // Docked chrome never casts, at any elevation, and a pane sliding over content casts the float shadow at every one
  // (ui-surface-and-interaction-rules §2.2 and §2.4).
  for (const elevation of ELEVATIONS) {
    test(`${elevation} elevation: a docked pane casts nothing at a desktop or a phone, and the same pane floating casts the float shadow`, async ({
      corpus,
      mount,
      page,
    }) => {
      await routeAppearance(page, corpus, { elevation });
      await seedShellState(page, BOTH_DOCKED);
      await mount<typeof AppShellStory>(STORY, {});
      const grid = page.locator(".shell-grid");
      const pane = page.locator(LIST);
      await expect(grid).toHaveAttribute("data-elevation", elevation);
      await expect(pane).toHaveAttribute("data-panel-mode", "docked");
      for (const docked of [LIST, CONTEXT]) {
        await expect.poll(() => computed(page.locator(docked), "box-shadow"), `${docked} docked at a desktop`).toBe("none");
      }

      await page.setViewportSize(PHONE);
      await expect(grid).toHaveAttribute("data-list-mode", "docked");
      await expect(pane).toHaveAttribute("data-panel-mode", "docked");
      await expect.poll(() => computed(pane, "box-shadow")).toBe("none");

      await page.setViewportSize(NARROW_DESKTOP);
      await page.getByRole("button", { name: "Show list panel", exact: true }).click();
      await expect(pane).toHaveAttribute("data-panel-mode", "overlay");
      const floatShadow = await resolvedShadow(pane, TOKENS["shadow.overlay"].cssVar);
      expect(floatShadow).not.toBe("none");
      await expect.poll(() => computed(pane, "box-shadow")).toBe(floatShadow);
    });

    test(`${elevation} elevation: Home's surface root stays a box-less contents wrapper and neither it nor its first child casts`, async ({
      corpus,
      mount,
      page,
    }) => {
      await routeAppearance(page, corpus, { elevation });
      await mount<typeof AppShellStory>(STORY, {});
      await expect(page.locator(".shell-grid")).toHaveAttribute("data-elevation", elevation);
      const surface = page.getByRole("main").locator('[data-slot="surface-root"]').first();
      await expect(surface).toHaveCSS("display", "contents");
      await expect(surface).toHaveCSS("border-top-width", "0px");
      await expect(surface).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(surface).toHaveCSS("border-top-left-radius", "0px");
      const carrier = surface.locator("> :first-child");
      await expect(carrier).toBeVisible();
      expect([await computed(carrier, "filter"), await computed(carrier, "box-shadow")]).toStrictEqual(["none", "none"]);
    });
  }

  test("an open pane's carrier blurs and a collapsed pane's carrier pays for no backdrop filter", async ({ corpus, mount, page }) => {
    await seedShellState(page, BOTH_DOCKED);
    await routeAppearance(page, corpus, { blurSurfaces: ["panels"] });
    await mount<typeof AppShellStory>(STORY, {});
    await expect(page.locator(CONTEXT)).toHaveAttribute("data-panel-mode", "docked");
    await expect.poll(() => carrierBlur(page.locator(LIST))).toContain("blur(");
    await expect.poll(() => carrierBlur(page.locator(CONTEXT))).toContain("saturate(");

    await page.getByRole("button", { name: contextToggleLabel(false), exact: true }).click();
    await page.getByRole("button", { name: "Hide list panel", exact: true }).click();
    await expect(page.locator(LIST)).toHaveAttribute("data-panel-mode", "collapsed");
    await expect(page.locator(CONTEXT)).toHaveAttribute("data-panel-mode", "collapsed");
    await expect.poll(() => carrierBlur(page.locator(LIST))).toBe("none");
    await expect.poll(() => carrierBlur(page.locator(CONTEXT))).toBe("none");
  });

  test("the glass blurs by the glass radius token", async ({ corpus, mount, page }) => {
    await seedShellState(page, { activeSection: "chats" });
    await routeAppearance(page, corpus, { blurSurfaces: ["panels"] });
    await mount<typeof AppShellStory>(STORY, {});
    await expect(page.locator(LIST)).toHaveAttribute("data-panel-mode", "docked");
    await expect.poll(() => carrierBlur(page.locator(LIST))).toContain(`blur(${TOKENS["blur.glass"].value})`);
  });

  test("the docked pane carries no layer promotion of its own while its carrier blurs", async ({ corpus, mount, page }) => {
    await seedShellState(page, { activeSection: "chats" });
    await routeAppearance(page, corpus, { blurSurfaces: ["panels"] });
    await mount<typeof AppShellStory>(STORY, {});
    const pane = page.locator(LIST);
    await expect(pane).toHaveAttribute("data-panel-mode", "docked");
    await expect.poll(() => carrierBlur(pane)).toContain("blur(");
    const promotion = await pane.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        backdrop: style.backdropFilter,
        threeD: style.transformStyle === "preserve-3d" || style.transform.startsWith("matrix3d"),
        willChange: style.willChange,
      };
    });
    expect(promotion).toStrictEqual({ backdrop: "none", threeD: false, willChange: "auto" });
  });

  test("the glass is emitted above the shell breakpoint and withheld on a phone, where the pane keeps its own opaque fill", async ({ corpus, mount, page }) => {
    await seedShellState(page, { activeSection: "chats" });
    await routeAppearance(page, corpus, { blurSurfaces: ["panels"] });
    await mount<typeof AppShellStory>(STORY, {});
    const pane = page.locator(LIST);
    await expect.poll(() => carrierBlur(pane)).toContain("blur(");
    await expect.poll(() => fillAlpha(pane, "::before")).toBeLessThan(1);

    await page.setViewportSize(PHONE);
    await expect.poll(() => carrierBlur(pane)).toBe("none");
    await expect.poll(() => fillAlpha(pane)).toBe(1);
  });
});

test("the panel tracks resolve to whole CSS pixels where the raw panel token does not", async ({ corpus, mount, page }) => {
  await routeAppearance(page, corpus, {});
  await mount<typeof AppShellStory>(STORY, {});
  const tracks: number[] = [];
  const raw: number[] = [];
  for (const width of TRACK_WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    tracks.push(await resolvedLength(page, "var(--panel-w)"), await resolvedLength(page, "var(--panel-context-w)"));
    raw.push(await resolvedLength(page, `var(${TOKENS["dimension.panel"].cssVar})`));
  }
  expect(raw.some((length) => !Number.isInteger(length))).toBe(true);
  expect(nonEmpty(tracks).filter((length) => !Number.isInteger(length))).toStrictEqual([]);
});

test.describe("reduced transparency", () => {
  test("turns the pane carrier and the dialog solid and stops their blur, where no preference keeps the glass", async ({ corpus, mount, page }) => {
    await page.setViewportSize(WIDE);
    await seedShellState(page, { activeSection: "chats" });
    await routeAppearance(page, corpus, { blurSurfaces: ["panels", "modals"] });
    await mount<typeof AppShellModalStory>(MODAL_STORY, { modalId: "newChat" });
    const pane = page.locator(LIST);
    const dialog = page.locator(DIALOG);
    await expect(dialog).toBeVisible();
    await expect.poll(() => fillAlpha(pane, "::before")).toBeLessThan(1);
    await expect.poll(() => carrierBlur(pane)).toContain("blur(");
    await expect.poll(() => fillAlpha(dialog)).toBeLessThan(1);
    await expect.poll(() => computed(dialog, "backdrop-filter", "::before")).toContain("blur(");

    await emulateMedia(page, { contrast: "no-preference", transparency: "reduce" });
    await expect.poll(() => fillAlpha(pane, "::before")).toBe(1);
    await expect.poll(() => carrierBlur(pane)).toBe("none");
    await expect.poll(() => fillAlpha(dialog)).toBe(1);
    await expect.poll(() => computed(dialog, "backdrop-filter", "::before")).toBe("none");
  });

  test("keeps the chosen glass when the reader turned off following the device", async ({ corpus, mount, page }) => {
    await page.setViewportSize(WIDE);
    await emulateMedia(page, { contrast: "no-preference", transparency: "reduce" });
    await seedShellState(page, { activeSection: "chats" });
    await routeAppearance(page, corpus, { blurSurfaces: ["panels", "modals"], followSystemTransparency: false });
    await mount<typeof AppShellModalStory>(MODAL_STORY, { modalId: "newChat" });
    const pane = page.locator(LIST);
    const dialog = page.locator(DIALOG);
    await expect(dialog).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute(channelName("followSystemTransparency"), "false");
    await expect.poll(() => fillAlpha(pane, "::before")).toBeLessThan(1);
    await expect.poll(() => carrierBlur(pane)).toContain("blur(");
    await expect.poll(() => fillAlpha(dialog)).toBeLessThan(1);
    await expect.poll(() => computed(dialog, "backdrop-filter", "::before")).toContain("blur(");
  });

  test("leaves the phone's own pane and reading-surface fills standing", async ({ corpus, mount, page }) => {
    await page.setViewportSize(PHONE);
    await emulateMedia(page, { contrast: "no-preference", transparency: "reduce" });
    await seedShellState(page, { activeSection: "chats" });
    await routeAppearance(page, corpus, { blurSurfaces: ["panels"] });
    await mount<typeof AppShellStory>(STORY, {});
    await expect(page.locator("html")).toHaveAttribute(BLUR_SURFACES_ATTR, "panels");
    await expect.poll(() => fillAlpha(page.locator(LIST))).toBe(1);
    await expect.poll(() => fillAlpha(page.locator(".shell-main"))).toBe(1);
  });
});

test.describe("contrast more", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(WIDE);
  });

  test("thickens only the side each pane authors, and not below the shell breakpoint", async ({ corpus, mount, page }) => {
    await seedShellState(page, BOTH_DOCKED);
    await routeAppearance(page, corpus, {});
    await mount<typeof AppShellStory>(STORY, {});
    await expect(page.locator(CONTEXT)).toHaveAttribute("data-panel-mode", "docked");
    await expect.poll(() => borderWidths(page.locator(LIST))).toBe("0px 1px 0px 0px");

    await emulateMedia(page, { contrast: "more", transparency: "no-preference" });
    await expect.poll(() => borderWidths(page.locator(LIST))).toBe("0px 2px 0px 0px");
    await expect.poll(() => borderWidths(page.locator(CONTEXT))).toBe("0px 0px 0px 2px");

    await page.setViewportSize(PHONE);
    await expect.poll(() => computed(page.locator(LIST), "border-inline-end-width")).not.toBe("2px");
  });

  for (const theme of ["dark", "light"] as const) {
    test(`raises the glass fill to the contrast dial with the dialog keeping its own popover tint (${theme})`, async ({ corpus, mount, page }) => {
      await seedShellState(page, { activeSection: "chats" });
      await routeAppearance(page, corpus, { blurSurfaces: ["panels", "modals"] }, themeIdFor(theme));
      await mount<typeof AppShellModalStory>(MODAL_STORY, { modalId: "newChat" });
      const pane = page.locator(LIST);
      const dialog = page.locator(DIALOG);
      await expect(dialog).toBeVisible();
      await expect.poll(() => fillAlpha(pane, "::before")).toBeLessThan(CONTRAST_FILL_ALPHA);

      await emulateMedia(page, { contrast: "more", transparency: "no-preference" });
      await expect.poll(() => fillAlpha(pane, "::before")).toBeCloseTo(CONTRAST_FILL_ALPHA, 2);
      const partner = theme === "light" ? `var(${TOKENS["color.reading-plate"].cssVar})` : "transparent";
      const popover = await mixedFill(dialog, TOKENS["color.popover"].cssVar, CONTRAST_FILL, partner);
      expect(popover).not.toBe(await mixedFill(dialog, TOKENS["color.sidebar"].cssVar, CONTRAST_FILL, partner));
      await expect.poll(() => computed(dialog, "background-color")).toBe(popover);
    });

    test(`lifts the list seam past the non-text floor from a hairline below it (${theme})`, async ({ corpus, mount, page }) => {
      await seedShellState(page, { activeSection: "chats" });
      await routeAppearance(page, corpus, {}, themeIdFor(theme));
      await mount<typeof AppShellStory>(STORY, {});
      await expect(page.locator(LIST)).toHaveAttribute("data-panel-mode", "docked");
      await expect.poll(() => fillAlpha(page.locator(LIST), "::before")).toBeLessThan(1);
      const hairline = await seamRatio(page);
      expect(hairline).toBeGreaterThan(1);
      expect(hairline).toBeLessThan(AA_NON_TEXT_RATIO);

      await emulateMedia(page, { contrast: "more", transparency: "no-preference" });
      await expect.poll(() => computed(page.locator(LIST), "border-inline-end-width")).toBe("2px");
      await expect.poll(() => seamRatio(page)).toBeGreaterThanOrEqual(AA_NON_TEXT_RATIO);
    });
  }

  test("keeps the raised seam with the glass off", async ({ corpus, mount, page }) => {
    await emulateMedia(page, { contrast: "more", transparency: "no-preference" });
    await seedShellState(page, { activeSection: "chats" });
    await routeAppearance(page, corpus, { blurSurfaces: [] });
    await mount<typeof AppShellStory>(STORY, {});
    await expect(page.locator(LIST)).toHaveAttribute("data-panel-mode", "docked");
    await expect(page.locator("html")).toHaveAttribute(BLUR_SURFACES_ATTR, "");
    await expect.poll(() => borderWidths(page.locator(LIST))).toBe("0px 2px 0px 0px");
    await expect.poll(() => seamRatio(page)).toBeGreaterThanOrEqual(AA_NON_TEXT_RATIO);
  });

  test("yields the alpha to reduced transparency and keeps its border", async ({ corpus, mount, page }) => {
    await emulateMedia(page, { contrast: "more", transparency: "reduce" });
    await seedShellState(page, { activeSection: "chats" });
    await routeAppearance(page, corpus, { blurSurfaces: ["panels", "modals"] });
    await mount<typeof AppShellModalStory>(MODAL_STORY, { modalId: "newChat" });
    const pane = page.locator(LIST);
    const dialog = page.locator(DIALOG);
    await expect(dialog).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute(BLUR_SURFACES_ATTR, "panels modals");
    await expect.poll(() => fillAlpha(pane, "::before")).toBe(1);
    await expect.poll(() => carrierBlur(pane)).toBe("none");
    await expect.poll(() => fillAlpha(dialog)).toBe(1);
    await expect.poll(() => computed(pane, "border-inline-end-width")).toBe("2px");
  });
});

test.describe("the OS preferences", () => {
  // [app mode, the OS asks for the preference, the preference's arm applies]
  const ModeCases = [
    ["system", false, false],
    ["system", true, true],
    ["on", false, true],
    ["off", true, false],
  ] as const satisfies readonly (readonly [OsPreferenceMode, boolean, boolean])[];

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(WIDE);
    await seedShellState(page, { activeSection: "chats" });
  });

  // The device's reduced-transparency setting always wins over the glass; no app setting overrides it.
  for (const osReduce of [false, true]) {
    test(`with OS reduce transparency=${String(osReduce)} the glass is solid: ${String(osReduce)}`, async ({ corpus, mount, page }) => {
      const solid = osReduce;
      await emulateMedia(page, { contrast: "no-preference", transparency: osReduce ? "reduce" : "no-preference" });
      await routeAppearance(page, corpus, { blurSurfaces: ["panels"] });
      await mount<typeof AppShellStory>(STORY, {});
      const pane = page.locator(LIST);
      await expect(pane).toHaveAttribute("data-panel-mode", "docked");
      await expect.poll(async () => (await rootValue(page, TOKENS["blur.fill-chrome"].cssVar)) === SOLID_FILL).toBe(solid);
      await expect.poll(async () => (await carrierBlur(pane)) === "none").toBe(solid);
    });
  }

  for (const [mode, osMore, applied] of ModeCases) {
    test(`increased contrast ${mode} with OS more=${String(osMore)} densifies the glass and drops the grain: ${String(applied)}`, async ({
      corpus,
      mount,
      page,
    }) => {
      await emulateMedia(page, { contrast: osMore ? "more" : "no-preference", transparency: "no-preference" });
      await routeAppearance(page, corpus, { increasedContrast: mode, surfaceTexture: "grain" });
      await mount<typeof AppShellStory>(STORY, {});
      const grid = page.locator(".shell-grid");
      await expect(grid).toBeVisible();
      await expect.poll(async () => (await rootValue(page, TOKENS["blur.fill-chrome"].cssVar)) === CONTRAST_FILL).toBe(applied);
      await expect.poll(() => computed(grid, "display", "::after")).toBe(applied ? "none" : "block");
    });
  }

  test("with increased contrast on and the OS asking for reduced transparency, the solid fill wins the glass knob", async ({ corpus, mount, page }) => {
    await emulateMedia(page, { contrast: "no-preference", transparency: "reduce" });
    await routeAppearance(page, corpus, { increasedContrast: "on" });
    await mount<typeof AppShellStory>(STORY, {});
    await expect(page.locator(".shell-grid")).toBeVisible();
    await expect.poll(() => rootValue(page, TOKENS["blur.fill-chrome"].cssVar)).toBe(SOLID_FILL);
  });
});

test.describe("in an open room", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(WIDE);
    await seedShellState(page, { activeSection: "chats" });
  });

  test("the glass beats ramp elevation on the composer, each role's bubble and a dialog opened over the room", async ({ corpus, mount, page }) => {
    await routeAppearance(page, corpus, { blurSurfaces: ["composer", "messages", "modals"], elevation: "ramp" });
    await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: await groupRoomId() });
    await roomReady(page);
    await expect(page.locator(".shell-grid")).toHaveAttribute("data-elevation", "ramp");
    await expect.poll(() => fillAlpha(page.locator(COMPOSER))).toBeLessThan(1);
    await expect.poll(() => computed(page.locator(COMPOSER), "backdrop-filter")).toContain("blur(");
    for (const role of ROOM_ROLES) {
      await expect.poll(() => fillAlpha(bubble(page, role))).toBeLessThan(1);
      await expect.poll(() => computed(bubble(page, role), "backdrop-filter")).toContain("blur(");
    }
    await page.locator(`${LIST} .shell-panel-header`).getByRole("button", { name: BAND_NEW_LABEL, exact: true }).click();
    const dialog = page.locator(DIALOG);
    await expect(dialog).toBeVisible();
    await expect.poll(() => fillAlpha(dialog)).toBeLessThan(1);
    await expect.poll(() => computed(dialog, "backdrop-filter", "::before")).toContain("blur(");
  });

  test("a written reading line-height reaches each bubble as a multiple of its own font size", async ({ corpus, mount, page }) => {
    await routeAppearance(page, corpus, { readingLineHeight: READING_LINE_HEIGHT });
    await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: await groupRoomId() });
    await roomReady(page);
    for (const role of ROOM_ROLES) {
      const [lineHeight, fontSize] = await Promise.all([computed(bubble(page, role), "line-height"), computed(bubble(page, role), "font-size")]);
      expect(Number.parseFloat(lineHeight)).toBeCloseTo(READING_LINE_HEIGHT * Number.parseFloat(fontSize), 3);
    }
  });

  test("a written letter-spacing resolves against each bubble's own font size, not the root's", async ({ corpus, mount, page }) => {
    await routeAppearance(page, corpus, { readingLetterSpacing: READING_LETTER_SPACING, readingBodyScale: READING_BODY_SCALE });
    await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: await groupRoomId() });
    await roomReady(page);
    const rootSize = Number.parseFloat(await computed(page.locator("html"), "font-size"));
    for (const role of ROOM_ROLES) {
      const [spacing, fontSize] = await Promise.all([computed(bubble(page, role), "letter-spacing"), computed(bubble(page, role), "font-size")]);
      expect(Number.parseFloat(fontSize)).not.toBeCloseTo(rootSize, 1);
      expect(Number.parseFloat(spacing)).toBeCloseTo(READING_LETTER_SPACING * Number.parseFloat(fontSize), 2);
    }
  });

  test("text on the wallpaper takes the over-art halo with no setting, and a bubble's text, backed by its own fill, takes none", async ({
    corpus,
    mount,
    page,
  }) => {
    let state: { readonly appearance: Partial<AppearanceSettings> } = { appearance: {} };
    await routeLiveAppearance(page, corpus, () => state);
    const chatId = await groupRoomId();
    const plain = await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId });
    await roomReady(page);
    await expect(page.locator(".shell-grid")).not.toHaveAttribute("data-has-bg-image");
    await expect.poll(() => computed(page.locator(".shell-main"), "text-shadow")).toBe("none");
    await plain.unmount();

    state = { appearance: wallpaper(corpus) };
    await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId });
    await roomReady(page);
    await expect(page.locator(".shell-grid")).toHaveAttribute("data-has-bg-image");
    // The halo paints on the dark branch only, so the case needs the corpus viewer's dark polarity.
    expect(await computed(page.locator(".shell-main"), "color-scheme")).toBe("dark");
    await expect.poll(() => haloAlpha(page.locator(".shell-main"))).toBeGreaterThan(0);
    await expect.poll(() => computed(bubble(page, "assistant"), "text-shadow")).toBe("none");
  });

  test("reduced transparency turns the composer and each role's bubble solid and stops their blur", async ({ corpus, mount, page }) => {
    await routeAppearance(page, corpus, { blurSurfaces: ["composer", "messages"] });
    await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: await groupRoomId() });
    await roomReady(page);
    await expect.poll(() => fillAlpha(page.locator(COMPOSER))).toBeLessThan(1);
    await emulateMedia(page, { contrast: "no-preference", transparency: "reduce" });
    for (const surface of [page.locator(COMPOSER), ...ROOM_ROLES.map((role) => bubble(page, role))]) {
      await expect.poll(() => fillAlpha(surface)).toBe(1);
      await expect.poll(() => computed(surface, "backdrop-filter")).toBe("none");
    }
  });

  test("contrast more thickens the composer's own four sides, mints no border on a bubble, and raises the bubble fill to the dial", async ({
    corpus,
    mount,
    page,
  }) => {
    await routeAppearance(page, corpus, { blurSurfaces: ["composer", "messages"] });
    await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: await groupRoomId() });
    await roomReady(page);
    await expect.poll(() => borderWidths(page.locator(COMPOSER))).toBe("1px 1px 1px 1px");
    await expect.poll(() => fillAlpha(bubble(page, "assistant"))).toBeLessThan(CONTRAST_FILL_ALPHA);
    await emulateMedia(page, { contrast: "more", transparency: "no-preference" });
    await expect.poll(() => borderWidths(page.locator(COMPOSER))).toBe("2px 2px 2px 2px");
    for (const role of ROOM_ROLES) {
      await expect.poll(() => borderWidths(bubble(page, role))).toBe("0px 0px 0px 0px");
      await expect.poll(() => fillAlpha(bubble(page, role))).toBeCloseTo(CONTRAST_FILL_ALPHA, 2);
    }
  });
});

test.describe("grain", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(WIDE);
  });

  test("the shell's grain film paints with no contrast preference and drops for contrast more", async ({ corpus, mount, page }) => {
    await routeAppearance(page, corpus, { surfaceTexture: "grain" });
    await mount<typeof AppShellStory>(STORY, {});
    const grid = page.locator(".shell-grid");
    await expect(page.locator("html")).toHaveAttribute(SURFACE_TEXTURE_ATTR, "grain");
    await expect.poll(() => computed(grid, "content", "::after")).not.toBe("none");
    await expect.poll(() => computed(grid, "display", "::after")).not.toBe("none");
    await emulateMedia(page, { contrast: "more" });
    await expect.poll(() => computed(grid, "display", "::after")).toBe("none");
  });

  test("a card inside the shell wears the shell's one film, never a second of its own", async ({ corpus, mount, page }) => {
    await routeAppearance(page, corpus, { surfaceTexture: "grain" });
    await mount<typeof AppShellStory>(STORY, {});
    const card = page.locator('.shell-grid [data-slot="card-root"]').first();
    await expect(card).toBeVisible();
    await expect.poll(() => computed(card, "content", "::after")).toBe("none");
    await expect.poll(() => computed(page.locator(".shell-grid"), "content", "::after")).not.toBe("none");
    // The shell's film lands on the card: a flat patch of it is grained with the texture on and flat with it off.
    const box = await card.boundingBox();
    const patches = Array.from({ length: Math.floor(((box?.height ?? 0) - 16) / 10) }, (_, step) => ({
      x: Math.round(box?.x ?? 0) + 3,
      y: Math.round(box?.y ?? 0) + 4 + step * 10,
      width: 16,
      height: 8,
    }));
    const filmed = await Promise.all(patches.map((patch) => noiseSpread(page, patch)));
    await page.locator("html").evaluate((element, name) => element.setAttribute(name, "none"), SURFACE_TEXTURE_ATTR);
    const bare = await Promise.all(patches.map((patch) => noiseSpread(page, patch)));
    const flattest = bare.indexOf(Math.min(...bare));
    expect(bare[flattest]).toBeLessThan(filmed[flattest] ?? 0);
  });

  test("with the texture off neither the shell nor a card paints a film", async ({ corpus, mount, page }) => {
    await routeAppearance(page, corpus, { surfaceTexture: "none" });
    await mount<typeof AppShellStory>(STORY, {});
    await expect(page.locator('.shell-grid [data-slot="card-root"]').first()).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute(SURFACE_TEXTURE_ATTR, "none");
    await expect.poll(() => computed(page.locator(".shell-grid"), "content", "::after")).toBe("none");
    await expect.poll(() => computed(page.locator('.shell-grid [data-slot="card-root"]').first(), "content", "::after")).toBe("none");
  });
});

test.describe("over a wallpaper", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(WIDE);
  });

  for (const art of [true, false]) {
    test(`on Chats with ramp elevation ${art ? "the wallpaper takes .shell-main's fill and the topbar keeps its own" : "and no wallpaper .shell-main keeps its fill"}`, async ({
      corpus,
      mount,
      page,
    }) => {
      await seedShellState(page, { activeSection: "chats" });
      await routeAppearance(page, corpus, { elevation: "ramp", blurSurfaces: [], ...(art ? wallpaper(corpus) : {}) });
      await mount<typeof AppShellStory>(STORY, {});
      const grid = page.locator(".shell-grid");
      await expect(grid).toHaveAttribute("data-elevation", "ramp");
      await expect(grid).toHaveAttribute("data-section", "chats");
      await expect.poll(() => grid.getAttribute("data-has-bg-image")).toBe(art ? "true" : null);
      await expect.poll(() => fillAlpha(page.locator(".shell-main"))).toBe(art ? 0 : 1);
      await expect.poll(() => fillAlpha(page.locator(".shell-topbar"))).toBe(1);
    });
  }

  test("Chats stays immersive and its landing copy sits in a frosted chip, which another section and a bare Chats do not get", async ({
    corpus,
    mount,
    page,
  }) => {
    await seedShellState(page, { activeSection: "chats" });
    await routeAppearance(page, corpus, wallpaper(corpus));
    await mount<typeof AppShellStory>(STORY, {});
    const hero = page.locator('.shell-content [data-slot="empty-state-root"]').first();
    await expect(page.locator(".shell-grid")).toHaveAttribute("data-has-bg-image", "true");
    await expect(hero).toBeVisible();
    await expect.poll(() => fillAlpha(page.locator(".shell-main"))).toBe(0);
    await expect.poll(() => fillAlpha(hero)).toBeGreaterThan(0);
    await expect.poll(() => fillAlpha(hero)).toBeLessThan(1);
    await expect.poll(() => computed(hero, "backdrop-filter")).toContain("blur(");
    await page.locator(".shell-rail").getByRole("button", { name: SECTION_LABELS.presets, exact: true }).click();
    await expect(page.locator(".shell-grid")).toHaveAttribute("data-section", "presets");
    await expect(hero).toBeVisible();
    await expect.poll(() => fillAlpha(hero)).toBe(0);
  });

  test("with no wallpaper the Chats landing copy is not chipped", async ({ corpus, mount, page }) => {
    await seedShellState(page, { activeSection: "chats" });
    await routeAppearance(page, corpus, {});
    await mount<typeof AppShellStory>(STORY, {});
    const hero = page.locator('.shell-content [data-slot="empty-state-root"]').first();
    await expect(hero).toBeVisible();
    await expect.poll(() => fillAlpha(hero)).toBe(0);
  });

  test("with the glass off another section backs its reading surface solid", async ({ corpus, mount, page }) => {
    await seedShellState(page, { activeSection: "characters" });
    await routeAppearance(page, corpus, { ...wallpaper(corpus), blurSurfaces: [] });
    await mount<typeof AppShellStory>(STORY, {});
    const main = page.locator(".shell-main");
    await expect(page.locator(".shell-grid")).toHaveAttribute("data-has-bg-image", "true");
    await expect.poll(() => fillAlpha(main)).toBe(1);
  });

  test("with the panel glass on, another section's reading surface is glass on its carrier and the surface itself is never promoted", async ({
    corpus,
    mount,
    page,
  }) => {
    await seedShellState(page, { activeSection: "characters" });
    await routeAppearance(page, corpus, { ...wallpaper(corpus), blurSurfaces: ["panels"] });
    await mount<typeof AppShellStory>(STORY, {});
    const main = page.locator(".shell-main");
    await expect(page.locator(".shell-grid")).toHaveAttribute("data-has-bg-image", "true");
    await expect.poll(() => fillAlpha(main, "::before")).toBeLessThan(1);
    await expect.poll(() => fillAlpha(main, "::before")).toBeGreaterThan(0);
    await expect.poll(() => computed(main, "backdrop-filter", "::before")).toContain("blur(");
    await expect.poll(() => fillAlpha(main)).toBe(0);
    const promotion = await main.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        backdrop: style.backdropFilter,
        threeD: style.transformStyle === "preserve-3d" || style.transform.startsWith("matrix3d"),
        willChange: style.willChange,
      };
    });
    expect(promotion).toStrictEqual({ backdrop: "none", threeD: false, willChange: "auto" });
    await emulateMedia(page, { transparency: "reduce" });
    await expect.poll(() => fillAlpha(main, "::before")).toBe(1);
    await expect.poll(() => computed(main, "backdrop-filter", "::before")).toBe("none");
  });

  test("a solo room's own wallpaper paints while its room is on screen and is gone in another section", async ({ corpus, mount, page }) => {
    await using carried = await createCorpusHarness();
    const caller = await carried.internalCallerFor(carried.ownerId);
    const entry = wallpaper(corpus);
    let soloId: ChatId | undefined;
    for (const row of (await caller.chat.listChats({ limit: 100 })).items) {
      const detail = await caller.chat.getChat({ chatId: row.id });
      const humans = detail.participants.filter((participant) => participant.kind === "human").length;
      const characters = detail.participants.filter((participant) => participant.kind === "character").length;
      soloId ??= humans === 1 && characters === 1 ? row.id : undefined;
    }
    if (soloId === undefined) {
      throw new Error("The corpus has no solo room");
    }
    await caller.chat.setChatBackground({
      chatId: soloId,
      background: {
        kind: "asset",
        externalUrl: "",
        provenanceUrl: "",
        assetId: entry.backgroundAssetId ?? "",
        assetHash: entry.backgroundAssetHash ?? "",
        mime: entry.backgroundAssetMime ?? "",
      },
    });
    await seedShellState(page, { activeSection: "chats" });
    await routeTrpc(page, {
      ...createShellAmbientReads(corpus, root.ownerId),
      ...serveCorpusProcedures(caller, SERVED),
      "settings.getUserSettings": () => appearanceSettings(corpus, {}),
    });
    await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: soloId });
    const layer = page.locator('[data-slot="theme-background-layer"]');
    await expect(page.locator(COMPOSER)).toBeVisible();
    await expect(layer).toBeVisible();
    await page.locator(".shell-rail").getByRole("button", { name: SECTION_LABELS.home, exact: true }).click();
    await expect(page.locator(".shell-grid")).toHaveAttribute("data-section", "home");
    await expect(layer).toHaveCount(0);
    await page.locator(".shell-rail").getByRole("button", { name: SECTION_LABELS.chats, exact: true }).click();
    await expect(layer).toBeVisible();
  });

  test("a light carried room under a dark viewer over a wallpaper paints the light halo, not the viewer's dark smoke", async ({ corpus, mount, page }) => {
    await using carried = await createCorpusHarness();
    const caller = await carried.internalCallerFor(carried.ownerId);
    let soloId: ChatId | undefined;
    let soloCharacterId: CharacterId | null = null;
    for (const row of (await caller.chat.listChats({ limit: 100 })).items) {
      const detail = await caller.chat.getChat({ chatId: row.id });
      const humans = detail.participants.filter((participant) => participant.kind === "human").length;
      const characters = detail.participants.filter((participant) => participant.kind === "character");
      if (soloId === undefined && humans === 1 && characters.length === 1) {
        soloId = row.id;
        soloCharacterId = characters[0]?.characterId ?? null;
      }
    }
    if (soloId === undefined || soloCharacterId === null) {
      throw new Error("The corpus has no solo room");
    }
    await caller.character.update({ characterId: soloCharacterId, input: { themeOverride: LIGHT_CARRIED_ROOM } });
    await seedShellState(page, { activeSection: "chats" });
    await routeTrpc(page, {
      ...createShellAmbientReads(corpus, root.ownerId),
      ...serveCorpusProcedures(caller, SERVED),
      "settings.getUserSettings": () => appearanceSettings(corpus, wallpaper(corpus)),
    });
    await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: soloId });
    const scope = page.locator('.shell-main [data-slot="theme-scope"]').first();
    const room = scope.locator("> *").first();
    await expect(room).toBeVisible();
    await expect(page.locator(".shell-grid")).toHaveAttribute("data-has-bg-image", "true");
    await expect.poll(() => computed(scope, "color-scheme")).toBe("light");
    // The viewer is dark, so `.shell-main` resolves its halo dark; the room is light and its text must not inherit that smoke.
    expect(await computed(page.locator(".shell-main"), "color-scheme")).toBe("dark");
    await expect.poll(() => haloAlpha(room)).toBe(0);
    // A scope nested in a bubble (a speaker span, a themed name) stays as clear as the bubble's own text.
    const bubbleText = page.locator('[data-slot="message-bubble"]').first();
    await expect(bubbleText).toBeVisible();
    expect(await bubbleText.evaluate((element) => getComputedStyle(element).textShadow)).toBe("none");
    const nested = await bubbleText.evaluate((element) => {
      const host = document.createElement("div");
      host.dataset["slot"] = "theme-scope";
      host.textContent = "nested scope";
      element.append(host);
      return getComputedStyle(host).textShadow;
    });
    expect(nested).toBe("none");
  });
});

test.describe("the light arm's plate over a wallpaper", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(WIDE);
  });

  test("a light pane's glass takes the reading plate's floor over a wallpaper, while a dark pane's glass is the same with or without one", async ({
    corpus,
    mount,
    page,
  }) => {
    let state: { readonly appearance: Partial<AppearanceSettings>; readonly selectedThemeId?: ThemeId | undefined } = {
      appearance: { ...wallpaper(corpus), blurSurfaces: ["panels"] },
      selectedThemeId: lightThemeId,
    };
    await seedShellState(page, { activeSection: "chats" });
    await routeLiveAppearance(page, corpus, () => state);
    const pane = page.locator(LIST);
    const light = await mount<typeof AppShellStory>(STORY, {});
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.locator(".shell-grid")).toHaveAttribute("data-has-bg-image", "true");
    await expect.poll(async () => fillAlpha(pane, "::before")).toBeGreaterThanOrEqual(lightPlateFloor());
    const painted = await paintedArt(page.locator(ART_LAYER), { dark: false });
    expect(await landedMutedContrast(pane, painted, "light pane")).toBeGreaterThanOrEqual(AA_NORMAL_RATIO);
    await light.unmount();

    state = { appearance: { ...wallpaper(corpus), blurSurfaces: ["panels"] } };
    const overArt = await mount<typeof AppShellStory>(STORY, {});
    await expect(page.locator(".shell-grid")).toHaveAttribute("data-has-bg-image", "true");
    await expect.poll(() => fillAlpha(pane, "::before")).toBeLessThan(1);
    const darkOverArt = await computed(pane, "background-color", "::before");
    await overArt.unmount();

    state = { appearance: { blurSurfaces: ["panels"] } };
    await mount<typeof AppShellStory>(STORY, {});
    await expect(page.locator(".shell-grid")).toBeVisible();
    await expect.poll(() => page.locator(".shell-grid").getAttribute("data-has-bg-image")).toBeNull();
    await expect.poll(() => computed(pane, "background-color", "::before")).toBe(darkOverArt);
  });

  test("another section's light reading surface takes the plate's floor and clears AA on its weakest ink over a wallpaper", async ({ corpus, mount, page }) => {
    await seedShellState(page, { activeSection: "characters" });
    await routeAppearance(page, corpus, { ...wallpaper(corpus), blurSurfaces: ["panels"] }, lightThemeId);
    await mount<typeof AppShellStory>(STORY, {});
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.locator(".shell-grid")).toHaveAttribute("data-has-bg-image", "true");
    await expect.poll(() => fillAlpha(page.locator(".shell-main"), "::before")).toBeGreaterThanOrEqual(lightPlateFloor());
    const painted = await paintedArt(page.locator(ART_LAYER), { dark: false });
    expect(await landedMutedContrast(page.locator(".shell-main"), painted, "light reading surface")).toBeGreaterThanOrEqual(AA_NORMAL_RATIO);
  });

  test("a light dialog takes the plated fill with or without a wallpaper and clears AA over one, while a dark dialog stays glass and does not move", async ({
    corpus,
    mount,
    page,
  }) => {
    let state: { readonly appearance: Partial<AppearanceSettings>; readonly selectedThemeId?: ThemeId | undefined } = {
      appearance: { ...wallpaper(corpus), blurSurfaces: ["modals"] },
      selectedThemeId: lightThemeId,
    };
    await seedShellState(page, { activeSection: "chats" });
    await routeLiveAppearance(page, corpus, () => state);
    const dialog = page.locator(DIALOG);
    const reads: Record<string, string> = {};
    for (const arm of [
      { name: "lightArt", appearance: { ...wallpaper(corpus), blurSurfaces: ["modals"] }, selectedThemeId: lightThemeId },
      { name: "lightPlain", appearance: { blurSurfaces: ["modals"] }, selectedThemeId: lightThemeId },
      { name: "darkArt", appearance: { ...wallpaper(corpus), blurSurfaces: ["modals"] }, selectedThemeId: undefined },
      { name: "darkPlain", appearance: { blurSurfaces: ["modals"] }, selectedThemeId: undefined },
    ] satisfies readonly { name: string; appearance: Partial<AppearanceSettings>; selectedThemeId: ThemeId | undefined }[]) {
      state = arm;
      const mounted = await mount<typeof AppShellModalStory>(MODAL_STORY, { modalId: "newChat" });
      await expect(dialog).toBeVisible();
      await expect.poll(() => page.locator("html").getAttribute("data-theme")).toBe(arm.selectedThemeId === undefined ? null : "light");
      await expect.poll(() => fillAlpha(dialog)).toBeGreaterThan(0);
      reads[arm.name] = await computed(dialog, "background-color");
      const painted = arm.name === "lightArt" ? await paintedArt(page.locator(ART_LAYER), { dark: false }) : null;
      reads[`${arm.name}Contrast`] = String(painted === null ? 0 : await landedMutedContrast(dialog, painted, "light dialog"));
      await mounted.unmount();
    }
    test.info().annotations.push({ type: "dialog-fills", description: JSON.stringify(reads) });
    expect(Number(reads["lightArtContrast"])).toBeGreaterThanOrEqual(AA_NORMAL_RATIO);
    expect(reads["lightPlain"]).toBe(reads["lightArt"]);
    expect(alphaOf(reads["lightPlain"] ?? "")).toBeGreaterThanOrEqual(lightPlateFloor());
    expect(reads["darkArt"]).toBe(reads["darkPlain"]);
    expect(alphaOf(reads["darkPlain"] ?? "")).toBeLessThan(1);
  });

  test("in a room over a wallpaper the light composer and bubbles clear AA on their weakest ink, and the dark ones are the same as with no wallpaper", async ({
    corpus,
    mount,
    page,
  }) => {
    let state: { readonly appearance: Partial<AppearanceSettings>; readonly selectedThemeId?: ThemeId | undefined } = {
      appearance: {},
    };
    await seedShellState(page, { activeSection: "chats" });
    await routeLiveAppearance(page, corpus, () => state);
    const chatId = await groupRoomId();
    const surfaces = [page.locator(COMPOSER), ...ROOM_ROLES.map((role) => bubble(page, role))];
    const fills: Record<string, string[]> = {};
    for (const arm of [
      { name: "light", appearance: { ...wallpaper(corpus), blurSurfaces: ["composer", "messages"] }, selectedThemeId: lightThemeId },
      { name: "darkArt", appearance: { ...wallpaper(corpus), blurSurfaces: ["composer", "messages"] }, selectedThemeId: undefined },
      { name: "darkPlain", appearance: { blurSurfaces: ["composer", "messages"] }, selectedThemeId: undefined },
    ] satisfies readonly { name: string; appearance: Partial<AppearanceSettings>; selectedThemeId: ThemeId | undefined }[]) {
      state = arm;
      const mounted = await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId });
      await roomReady(page);
      await expect.poll(() => page.locator("html").getAttribute("data-theme")).toBe(arm.selectedThemeId === undefined ? null : "light");
      await expect.poll(() => fillAlpha(page.locator(COMPOSER))).toBeLessThan(1);
      fills[arm.name] = await Promise.all(surfaces.map((surface) => computed(surface, "background-color")));
      const painted = arm.name === "light" ? await paintedArt(page.locator(ART_LAYER), { dark: false }) : null;
      const ratios =
        painted === null ? [] : await Promise.all(surfaces.map((surface, index) => landedMutedContrast(surface, painted, `light ${String(index)}`)));
      // Only the light arm reads contrast over the art, so a dark arm holds no ratio by design.
      expect(ratios).toHaveLength(painted === null ? 0 : surfaces.length);
      expect(Math.min(...ratios), `light ratios ${ratios.join(", ")}`).toBeGreaterThanOrEqual(AA_NORMAL_RATIO);
      await mounted.unmount();
    }
    expect(fills["darkArt"]).toStrictEqual(fills["darkPlain"]);
    // The light arm's glass mixes over the derived plate, so no light surface is thinner than the plate itself.
    expect(nonEmpty((fills["light"] ?? []).map(alphaOf)).filter((alpha) => alpha < lightPlateFloor())).toStrictEqual([]);
  });
});

test.describe("message text over the busiest wallpaper", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(WIDE);
  });

  // No text halo paints on a message: its legibility over art is its own fill, so every chat style must clear the
  // text floor on that fill alone, over black and white at once, on the light and the dark polarity.
  for (const theme of ["light", "dark"] as const) {
    for (const chatStyle of THEME_CHAT_STYLES) {
      test(`${chatStyle} on the ${theme} theme reads at the text floor over a black and white checkerboard`, async ({ corpus, mount, page }) => {
        await using art = await artRoot(page, checkerPng(BLACK_ART_SIDE, CHECKER_CELL), themeIdFor(theme) ?? null, { chatStyle });
        await serveArtRoom(page, corpus, art);
        await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: await groupRoomId() });
        await roomReady(page);
        await expect(page.locator(".shell-grid")).toHaveAttribute("data-has-bg-image", "true");
        await expect.poll(() => computed(page.locator(".shell-main"), "color-scheme")).toBe(theme);
        const ratios: string[] = [];
        for (const role of ROOM_ROLES) {
          const text = bubble(page, role).locator("p").first();
          await text.scrollIntoViewIfNeeded();
          const { ratio, describe } = await pixelContrast(page, text);
          if (ratio < AA_NORMAL_RATIO) {
            ratios.push(`${role}: ${ratio.toFixed(2)} (${describe})`);
          }
        }
        expect(ratios).toStrictEqual([]);
      });
    }
  }
});

test.describe("the dark arm over the brightest wallpaper a viewer can save", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(WIDE);
  });

  for (const seed of [null, "Mocha"] as const) {
    test(`${seed ?? "the default"} theme's composer reads against pure white at the least dim by its fill, not by its edge`, async ({
      corpus,
      mount,
      page,
    }) => {
      await using art = await artRoot(page, greyPng(BLACK_ART_SIDE, 255), await seedThemeId(seed));
      await serveArtRoom(page, corpus, art);
      await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: await groupRoomId() });
      await roomReady(page);
      await expect(page.locator('[data-slot="theme-background-layer"]')).toBeVisible();
      await expect.poll(() => fillAlpha(page.locator(COMPOSER))).toBeLessThan(1);
      const box = await page.locator(COMPOSER).boundingBox();
      if (box === null) {
        throw new Error("The composer is not laid out");
      }
      const y = Math.floor(box.y + box.height / 2);
      const field = page.locator(COMPOSER).getByRole("textbox").first();
      for (const state of ["rest", "lifted"] as const) {
        await (state === "rest" ? field.blur() : field.focus());
        await page.locator(COMPOSER).evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)));
        const outside = await pixel(page, Math.floor(box.x - 8), y);
        const edge = await pixel(page, Math.floor(box.x), y);
        const fill = await pixel(page, Math.floor(box.x + 3), y);
        const ratios = {
          edgeOutside: wcagContrastRatio(edge, outside),
          edgeFill: wcagContrastRatio(edge, fill),
          fillOutside: wcagContrastRatio(fill, outside),
        };
        test.info().annotations.push({ type: "composer-boundary", description: JSON.stringify({ state, outside, edge, fill, ...ratios }) });
        await page.screenshot({ path: test.info().outputPath(`composer-over-white-${state}.png`) });
        // The fill against the art is the boundary a reader sees, in either state; the edge, at rest or as the focus ring, reads on the fill.
        expect(ratios.fillOutside).toBeGreaterThanOrEqual(AA_NON_TEXT_RATIO);
        expect(ratios.edgeFill).toBeGreaterThanOrEqual(AA_NON_TEXT_RATIO);
      }
    });
  }

  test("the composer's glass takes the lift on hover and focus, and drops it at rest", async ({ corpus, mount, page }) => {
    await using art = await artRoot(page, greyPng(BLACK_ART_SIDE, 255), null);
    await serveArtRoom(page, corpus, art);
    await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: await groupRoomId() });
    await roomReady(page);
    const composer = page.locator(COMPOSER);
    await expect.poll(() => fillAlpha(composer)).toBeLessThan(1);
    await page.mouse.move(0, 0);
    await composer.getByRole("textbox").first().blur();
    const rest = await computed(composer, "background-color");
    await composer.hover();
    await expect.poll(() => computed(composer, "background-color")).not.toBe(rest);
    const lifted = await computed(composer, "background-color");
    expect(alphaOf(lifted)).toBeLessThan(1);
    await page.mouse.move(0, 0);
    await expect.poll(() => computed(composer, "background-color")).toBe(rest);
    await composer.getByRole("textbox").first().focus();
    await expect.poll(() => computed(composer, "background-color")).toBe(lifted);
  });
});

test.describe("the light arm over the darkest wallpaper a viewer can save", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(WIDE);
  });

  test("the pane and another section's reading surface clear AA on their weakest ink over pure black at the least dim", async ({ corpus, mount, page }) => {
    await using art = await artRoot(page, greyPng(BLACK_ART_SIDE, 0), lightThemeId);
    await seedShellState(page, { activeSection: "chats" });
    await routeTrpc(page, {
      ...createShellAmbientReads(corpus, root.ownerId),
      ...serveCorpusProcedures(await art.internalCallerFor(art.ownerId), [...SECTION_PROCEDURES, ...ROOM_PROCEDURES]),
    });
    await mount<typeof AppShellStory>(STORY, {});
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.locator(".shell-grid")).toHaveAttribute("data-has-bg-image", "true");
    await expect(page.locator(ART_LAYER)).toBeVisible();
    const painted = await paintedArt(page.locator(ART_LAYER), { dark: true });
    const plateFloor = lightPlateFloor();
    // The rendered plate is the derived one, and the pane's glass sits over it rather than over the art.
    expect(alphaOf((await computed(page.locator(LIST), TOKENS["color.reading-plate"].cssVar)).trim())).toBeGreaterThanOrEqual(plateFloor);
    await expect.poll(() => fillAlpha(page.locator(LIST), "::before")).toBeGreaterThanOrEqual(plateFloor);
    // The pane's right gutter, beside its rows, where only the glass lands.
    expect(
      await landedMutedContrast(page.locator(LIST), painted, "pane over black", (box) => ({ x: box.x + box.width - 6, y: box.y + box.height / 2 })),
    ).toBeGreaterThanOrEqual(AA_NORMAL_RATIO);
    await page.locator(".shell-rail").getByRole("button", { name: SECTION_LABELS.characters, exact: true }).click();
    await expect(page.locator(".shell-grid")).toHaveAttribute("data-section", "characters");
    await expect.poll(() => fillAlpha(page.locator(".shell-main"), "::before")).toBeGreaterThanOrEqual(plateFloor);
    // The reading surface's far corner, past the landing's content.
    expect(
      await landedMutedContrast(page.locator(".shell-main"), painted, "reading surface over black", (box) => ({
        x: box.x + box.width - 10,
        y: box.y + box.height - 10,
      })),
    ).toBeGreaterThanOrEqual(AA_NORMAL_RATIO);
  });

  test("in a room the composer and each role's bubble clear AA on their weakest ink over pure black at the least dim", async ({ corpus, mount, page }) => {
    await using art = await artRoot(page, greyPng(BLACK_ART_SIDE, 0), lightThemeId);
    await seedShellState(page, { activeSection: "chats" });
    await routeTrpc(page, {
      ...createShellAmbientReads(corpus, root.ownerId),
      ...serveCorpusProcedures(await art.internalCallerFor(art.ownerId), [...SECTION_PROCEDURES, ...ROOM_PROCEDURES]),
    });
    await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: await groupRoomId() });
    await roomReady(page);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.locator(ART_LAYER)).toBeVisible();
    const painted = await paintedArt(page.locator(ART_LAYER), { dark: true });
    const plateFloor = lightPlateFloor();
    expect(alphaOf((await computed(page.locator(COMPOSER), TOKENS["color.reading-plate"].cssVar)).trim())).toBeGreaterThanOrEqual(plateFloor);
    for (const surface of [page.locator(COMPOSER), ...ROOM_ROLES.map((role) => bubble(page, role))]) {
      await expect.poll(() => fillAlpha(surface)).toBeGreaterThanOrEqual(plateFloor);
    }
    // Each surface's own padding, clear of its text and controls.
    const ratios = [
      await landedMutedContrast(page.locator(COMPOSER), painted, "composer over black", (box) => ({ x: box.x + box.width / 2, y: box.y + 3 })),
      ...(await Promise.all(
        ROOM_ROLES.map((role) =>
          landedMutedContrast(bubble(page, role), painted, `${role} bubble over black`, (box) => ({ x: box.x + 4, y: box.y + box.height / 2 })),
        ),
      )),
    ];
    expect(nonEmpty(ratios).filter((ratio) => ratio < AA_NORMAL_RATIO)).toStrictEqual([]);
  });
});

test.describe("root dials", () => {
  test("the chat-width dial sets the shell's content width to its share of the viewport", async ({ corpus, mount, page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await routeAppearance(page, corpus, { chatWidthPct: 90 });
    await mount<typeof AppShellStory>(STORY, {});
    await expect.poll(() => resolvedLength(page, "var(--width-shell-content)")).toBeCloseTo(1440, 0);
  });

  test("the chat-width dial is held at its floor below the crossover, meets it there, and yields above it", async ({ corpus, mount, page }) => {
    await routeAppearance(page, corpus, { chatWidthPct: DIAL_PCT });
    await mount<typeof AppShellStory>(STORY, {});
    const floor = await resolvedLength(page, `var(${TOKENS["dimension.shell-content-floor"].cssVar})`);
    const crossover = Math.round((floor * 100) / DIAL_PCT);
    const width = (): Promise<number> => resolvedLength(page, "var(--width-shell-content)");

    await page.setViewportSize({ width: crossover - 200, height: 900 });
    await expect.poll(width).toBeCloseTo(floor, 0);
    await page.setViewportSize({ width: crossover, height: 900 });
    await expect.poll(width).toBeCloseTo((crossover * DIAL_PCT) / 100, 0);
    await page.setViewportSize({ width: crossover + 400, height: 900 });
    await expect.poll(width).toBeCloseTo(((crossover + 400) * DIAL_PCT) / 100, 0);
  });

  test("the colorization variant on the root redeclares the root's border token", async ({ corpus, mount, page }) => {
    let state: { readonly appearance: Partial<AppearanceSettings> } = { appearance: { enableThemeColorization: false } };
    await routeLiveAppearance(page, corpus, () => state);
    const plain = await mount<typeof AppShellStory>(STORY, {});
    await expect(page.locator(".shell-grid")).toBeVisible();
    const uncolored = await rootValue(page, TOKENS["color.border"].cssVar);
    await plain.unmount();

    state = { appearance: { enableThemeColorization: true } };
    await mount<typeof AppShellStory>(STORY, {});
    await expect(page.locator(".shell-grid")).toBeVisible();
    await expect.poll(() => rootValue(page, TOKENS["color.border"].cssVar)).not.toBe(uncolored);
  });

  test("the font-scale dial sets the document's root font size", async ({ corpus, mount, page }) => {
    await routeAppearance(page, corpus, { fontScale: LARGE_FONT_SCALE });
    await mount<typeof AppShellStory>(STORY, {});
    await expect.poll(() => computed(page.locator("html"), "font-size")).toBe(`${UA_ROOT_PX * LARGE_FONT_SCALE}px`);
  });

  test("the app's reduced-motion setting floors an animation outside the shell grid as well as inside it", async ({ corpus, mount, page }) => {
    await routeAppearance(page, corpus, { reducedMotion: "on" });
    await mount<typeof AppShellStory>(STORY, {});
    await expect.poll(() => shimmerMs(page, ".shell-grid")).toBeLessThan(FLOORED_MS);
    await expect.poll(() => shimmerMs(page, "body")).toBeLessThan(FLOORED_MS);
    await expect(page.locator("html")).toHaveAttribute(REDUCED_MOTION_ATTR, "on");
  });
});

test.describe("handover to the pending mark", () => {
  test("the pending mark that replaces the shell keeps the app's reduced-motion flag, and its shimmer stops", async ({ corpus, mount, page }) => {
    await routeAppearance(page, corpus, { reducedMotion: "on" });
    await mount<typeof ShellToPendingStory>(HANDOVER, {});
    const splash = await handOver(page, "on");
    await expect(page.locator("html")).toHaveAttribute(REDUCED_MOTION_ATTR, "on");
    await expect.poll(() => glyphDurationMs(splash)).toBeLessThan(FLOORED_MS);
  });

  test("with the app's reduced motion off the pending mark keeps the off setting, and its shimmer runs", async ({ corpus, mount, page }) => {
    await routeAppearance(page, corpus, { reducedMotion: "off" });
    await mount<typeof ShellToPendingStory>(HANDOVER, {});
    const splash = await handOver(page, "off");
    await expect(page.locator("html")).toHaveAttribute(REDUCED_MOTION_ATTR, "off");
    await expect.poll(() => glyphDurationMs(splash)).toBe(await breatheTokenMs(page));
  });

  test("the pending mark that replaces the shell keeps the user's font scale on the root", async ({ corpus, mount, page }) => {
    await routeAppearance(page, corpus, { reducedMotion: "on", fontScale: LARGE_FONT_SCALE });
    await mount<typeof ShellToPendingStory>(HANDOVER, {});
    await expect.poll(() => computed(page.locator("html"), "font-size")).toBe(`${UA_ROOT_PX * LARGE_FONT_SCALE}px`);
    await handOver(page, "on");
    await expect(page.locator("html")).toHaveCSS("font-size", `${UA_ROOT_PX * LARGE_FONT_SCALE}px`);
  });
});

for (const mode of [
  { name: "desktop glass", width: 1280, blur: true, reduced: false, glass: true },
  { name: "desktop glass disabled", width: 1280, blur: false, reduced: false, glass: false },
  { name: "OS reduced transparency", width: 1280, blur: true, reduced: true, glass: false },
  { name: "phone", width: 390, blur: true, reduced: false, glass: false },
] as const) {
  test(`the wallpaper landing follows the surface policy in ${mode.name}`, async ({ corpus, mount, page }, testInfo) => {
    await page.setViewportSize({ width: mode.width, height: 844 });
    await seedShellState(page, { activeSection: "chats", panelOverrides: { chats: { list: "collapsed", context: "collapsed" } } });
    await emulateMedia(page, { contrast: "no-preference", transparency: mode.reduced ? "reduce" : "no-preference" });
    await routeStoredAppearance(page, corpus, { ...wallpaper(corpus), blurSurfaces: mode.blur ? ["panels"] : [] });
    await mount<typeof AppShellStory>(STORY, {});
    if (mode.width === PHONE.width) {
      await page
        .locator(".shell-topbar")
        .getByRole("button", { name: nameShape(screenOverviewDoorName) })
        .click();
    }
    const plate = page.locator('.shell-content [data-slot="empty-state-root"]').first();
    await expect(plate).toBeVisible();
    const titleGeometry = await plate.locator('[data-slot="empty-state-title"]').evaluate((node) => {
      const context = document.createElement("canvas").getContext("2d");
      if (context === null) {
        throw new Error("No text measurement context");
      }
      const style = getComputedStyle(node);
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      return {
        width: node.getBoundingClientRect().width,
        word: Math.max(
          ...node.textContent
            .trim()
            .split(/\s+/u)
            .map((word) => context.measureText(word).width),
        ),
      };
    });
    expect(titleGeometry.word).toBeGreaterThan(0);
    expect(titleGeometry.width).toBeGreaterThanOrEqual(titleGeometry.word - 1);
    await expect.poll(() => computed(plate, "backdrop-filter")).toMatch(mode.glass ? /blur\(/u : /^none$/u);
    const alpha = await fillAlpha(plate);
    expect({ opaque: alpha === 1, visible: alpha > 0 }).toEqual({ opaque: !mode.glass, visible: true });
    const screenshot = testInfo.outputPath("wallpaper.png");
    await expect.poll(() => page.locator('.shell-panel[data-panel-side="list"]').evaluate((node) => node.getAnimations().length)).toBe(0);
    await page.screenshot({ path: screenshot });
    await testInfo.attach(`wallpaper-${mode.name}`, { path: screenshot, contentType: "image/png" });
  });
}

for (const scale of [1, 1.5]) {
  test(`reading scale ${scale} preserves the column's character measure`, async ({ corpus, mount, page }) => {
    await page.setViewportSize({ width: 2200, height: 1000 });
    await seedShellState(page, { activeSection: "chats", panelOverrides: { chats: { list: "collapsed", context: "collapsed" } } });
    await routeStoredAppearance(page, corpus, { readingBodyScale: scale, chatWidthPct: 100 });
    await mount<typeof AppShellRoomStory>(ROOM_STORY, { chatId: await groupRoomId() });
    await roomReady(page);
    for (const selector of ['[data-track="composer"]', '[data-slot="message-content-column"]']) {
      const box = page.locator(selector).first();
      const measured = await box.evaluate((node, measure) => {
        const probe = document.createElement("span");
        probe.style.cssText = `position:absolute;display:block;width:var(${measure});height:0`;
        node.append(probe);
        const result = { maximum: Number.parseFloat(getComputedStyle(node).maxInlineSize), measure: probe.getBoundingClientRect().width };
        probe.remove();
        return result;
      }, TOKENS["reading.measure"].cssVar);
      expect(measured.maximum).toBeCloseTo(measured.measure, 0);
    }
  });
}

test("increased contrast restores native scrollbar width and colours", async ({ corpus, mount, page }) => {
  await routeStoredAppearance(page, corpus, { increasedContrast: "on" });
  await mount<typeof AppShellStory>(STORY, {});
  await expect(page.locator("html")).toHaveCSS("scrollbar-color", "auto");
  await expect(page.locator(LIST)).toHaveCSS("scrollbar-width", "auto");
});
