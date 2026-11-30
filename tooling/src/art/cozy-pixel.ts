// Cuts the Cozy Pixel UI kit (CC0) into what `@orb/ui` ships under `packages/ui/src/art/cozy-pixel/`.
//
// The kit's framed pieces arrive as colored art in a dozen fixed palettes. The app themes every color, so a framed piece
// ships as SHAPE only: one PNG per nine-slice cell whose alpha is the art's coverage and whose gray is how far each pixel
// sits from the piece's ground (its most common color). The frame utilities paint the ground band from the alpha and the
// ink band from the gray, each in a theme token, so any palette or owner CSS recolors them. Illustrations (emotes,
// critters, decor, loaders, cozy meters) are content and ship as the kit drew them.
//
// Run: pnpm art:cozy-pixel <kit dir>. The kit dir is the extracted `CozyPixelUI` folder; treat it as untrusted input.

import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { z } from "zod";

const OUT = fileURLToPath(new URL("../../../packages/ui/src/art/cozy-pixel/", import.meta.url));
const FONTS_OUT = fileURLToPath(new URL("../../../packages/ui/src/fonts/", import.meta.url));

const itemSchema = z
  .object({
    file: z.string().regex(/^Sprites\/[\w/.-]+\.png$/u),
    w: z.int().positive(),
    h: z.int().positive(),
    frames: z.int().positive(),
    fps: z.number().positive(),
    slice: z.tuple([z.int().nonnegative(), z.int().nonnegative(), z.int().nonnegative(), z.int().nonnegative()]).optional(),
  })
  .strip();
const dataSchema = z.object({ items: z.record(z.string(), itemSchema) }).strip();
type Item = z.infer<typeof itemSchema>;

/** A framed piece: the kit item its shape is cut from, under the name the utilities read. */
const FRAMES = {
  panel: "Panel_Classic_Cream",
  soft: "Panel_Soft_Cream",
  plate: "NamePlate_Cream",
  bubble: "SpeechBubble_BL_Cream",
  tab: "Tab_Top_Cream_Active",
  barFrame: "Bar_Frame_Cream",
  barFill: "Bar_Fill_Leaf",
} as const;

/** Unsliced shapes: one mask each, tinted whole. */
const SHAPES = {
  portraitRound: { source: "PortraitFrame_Round_Cream", ink: "darker", ground: "lightest" },
  dividerStitch: { source: "Divider_Stitch_Cream", ink: "darker", ground: "lightest" },
  patternClouds: { source: "Pattern_Clouds_Cream", ink: "either", ground: "common" },
  patternStars: { source: "Pattern_Stars_Night", ink: "either", ground: "common" },
  patternGingham: { source: "Pattern_Gingham_Cream", ink: "either", ground: "common" },
  patternPolka: { source: "Pattern_Polka_Cream", ink: "either", ground: "common" },
  patternStripes: { source: "Pattern_Stripes_Cream", ink: "either", ground: "common" },
  patternCheck: { source: "Pattern_Check_Cream", ink: "either", ground: "common" },
  patternLeaves: { source: "Pattern_Leaves_Cream", ink: "either", ground: "common" },
  patternFlowers: { source: "Pattern_Flowers_Cream", ink: "either", ground: "common" },
  patternPaws: { source: "Pattern_Paws_Cream", ink: "either", ground: "common" },
  patternWaves: { source: "Pattern_Waves_Cream", ink: "either", ground: "common" },
  patternQuilt: { source: "Pattern_Quilt_Cream", ink: "either", ground: "common" },
} as const;

/** Illustrations, shipped as drawn under the app's own names: each file keeps the kit's strip layout (frames side by side). */
const ILLUSTRATIONS = {
  emoteHappy: "Emote_Happy",
  emoteDots: "Emote_Dots",
  emoteQuestion: "Emote_Question",
  emoteStar: "Emote_Star",
  emoteMusic: "Emote_Music",
  emoteLove: "Emote_Love",
  emoteSweat: "Emote_Sweat",
  emoteAngry: "Emote_Angry",
  emoteExclaim: "Emote_Exclaim",
  emoteSleepy: "Emote_Sleepy",
  loaderLeaf: "Loader_LeafSpinner",
  loaderHourglass: "Loader_Hourglass",
  catSleeping: "Cat_Sleeping_Orange",
  plantSwaying: "PlantSwaying",
  mugSteaming: "Topper_SteamingMug",
  bird: "Bird_Blue",
  stringLights: "StringLights",
  bunting: "Bunting_Pastel",
  meterTeaMug: "Meter_TeaMug",
  meterCandle: "Meter_Candle",
  bookStack: "BookStack",
  bookOpen: "BookIcon",
  booksRow: "Topper_Books",
  candle: "Candle",
  lantern: "Lantern",
  wallClock: "WallClock",
  pictureFrame: "PictureFrame",
  armchair: "Armchair",
  tableLamp: "TableLamp",
  teapot: "Teapot",
  hourglass: "Hourglass",
  palette: "Palette",
  paintBrush: "PaintBrush",
  scissors: "Scissors",
  threadSpool: "ThreadSpool",
  knitting: "Knitting",
  compass: "Compass",
  chest: "Chest",
  pottedPlant: "PottedPlant",
  sunflower: "Sunflower",
  wateringCan: "WateringCan",
  sprout: "Sprout",
  cactus: "Cactus",
  basket: "Basket",
  vineHanging: "VineHanging",
  mushrooms: "Topper_Mushrooms",
  snail: "Snail",
  butterfly: "Butterfly_Pink",
  yarn: "Yarn",
  giftBox: "GiftBox",
  cupcake: "Cupcake",
  pillow: "Pillow",
  teddy: "Sticker_Head_Bear",
  frogFriend: "Sticker_Head_Frog",
  rainbow: "Sticker_Rainbow",
  buntingWarm: "Bunting_Warm",
  buntingForest: "Bunting_Forest",
  guitar: "Guitar",
  musicNote: "MusicNote",
  radio: "RadioIcon",
  crown: "Crown",
  trophy: "TrophyIcon",
  fxFloatNote: "FX_FloatNote",
  fxFallingLeaf: "FX_FallingLeaf",
  fxFloatHeart: "FX_FloatHeart",
  fxStarPop: "FX_StarPop",
} as const;

const FONT = { from: "Fonts/TTF/CozyPixelTitle.ttf", to: "cozy-pixel-title.ttf" } as const;

// The app's camelCase name as a file name.
const kebab = (name: string): string => name.replaceAll(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`);

const CELLS = ["tl", "t", "tr", "l", "c", "r", "bl", "b", "br"] as const;
const GRID = 3;
const SPREAD_NUMBERS = /\[\s+([\d,\s]+?)\s+\]/gu;

// RGBA, one byte a channel.
const CHANNELS = 4;
const GREEN = 1;
const BLUE = 2;
const ALPHA = 3;
const BYTE_MAX = 255;
// Rec. 709 luma weights: the distance between two colors as an eye ranks their lightness.
const LUMA = { red: 0.2126, green: 0.7152, blue: 0.0722 } as const;

interface Raw {
  readonly data: Buffer;
  readonly width: number;
  readonly height: number;
}

async function readRaw(path: string): Promise<Raw> {
  const { data, info } = await sharp(path).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

const luminance = (data: Buffer, at: number): number => LUMA.red * (data[at] ?? 0) + LUMA.green * (data[at + GREEN] ?? 0) + LUMA.blue * (data[at + BLUE] ?? 0);

// Alpha keeps coverage. Gray is how far each pixel stands from the ground color, scaled so the farthest is white. A frame's
// ground is its center pixel, its paper (a bar's outline can outnumber its trough). A ring or a rule has no paper at its
// center, so its ground is its lightest color; a pattern's is its field, the most common color. A frame's ink is its outline and bevel, darker than its paper, so a frame counts only the darker side:
// a lighter pixel, and faint grain within a few steps of the ground, take no ink, so a strong theme ink never turns paper
// grain into specks. A pattern is figures on an opaque field (clouds lighter than their sky, stars too), so it counts both.
const INK_FLOOR = 0.12;
const INK_SIDES = ["darker", "either"] as const;
type InkSide = (typeof INK_SIDES)[number];

function centerLuminance(raw: Raw): number {
  return Math.round(luminance(raw.data, (Math.floor(raw.height / 2) * raw.width + Math.floor(raw.width / 2)) * CHANNELS));
}

const GROUNDS_AT = ["center", "lightest", "common"] as const;
type GroundAt = (typeof GROUNDS_AT)[number];

function encodeShape(raw: Raw, side: InkSide, groundAt: GroundAt): Buffer {
  const counts = new Map<number, number>();
  for (let at = 0; at < raw.data.length; at += CHANNELS) {
    if ((raw.data[at + ALPHA] ?? 0) > 0) {
      const key = Math.round(luminance(raw.data, at));
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const grounds = {
    center: (): number => centerLuminance(raw),
    lightest: (): number => Math.max(...counts.keys()),
    common: (): number => [...counts.entries()].toSorted((a, b) => b[1] - a[1])[0]?.[0] ?? 0,
  } as const satisfies Record<GroundAt, () => number>;
  const ground = grounds[groundAt]();
  const distance = (value: number): number => (side === "darker" ? Math.max(0, ground - value) : Math.abs(ground - value));
  const depth = Math.max(1, ...[...counts.keys()].map(distance));
  const out = Buffer.alloc(raw.data.length);
  for (let at = 0; at < raw.data.length; at += CHANNELS) {
    const ink = Math.min(1, distance(luminance(raw.data, at)) / depth);
    const shade = ink < INK_FLOOR ? 0 : Math.round(ink * BYTE_MAX);
    out[at] = shade;
    out[at + GREEN] = shade;
    out[at + BLUE] = shade;
    out[at + ALPHA] = raw.data[at + ALPHA] ?? 0;
  }
  return out;
}

async function writeRegion(encoded: Buffer, raw: Raw, region: { left: number; top: number; width: number; height: number }, to: string): Promise<void> {
  await sharp(encoded, { raw: { width: raw.width, height: raw.height, channels: CHANNELS } })
    .extract(region)
    .png({ compressionLevel: 9, palette: false })
    .toFile(to);
}

async function cutFrame(kit: string, name: string, item: Item): Promise<void> {
  const raw = await readRaw(join(kit, item.file));
  const encoded = encodeShape(raw, "darker", "center");
  const [left, top, right, bottom] = item.slice ?? [0, 0, 0, 0];
  const cols = [
    [0, left],
    [left, raw.width - left - right],
    [raw.width - right, right],
  ] as const;
  const rows = [
    [0, top],
    [top, raw.height - top - bottom],
    [raw.height - bottom, bottom],
  ] as const;
  const dir = join(OUT, "frames", kebab(name));
  await mkdir(dir, { recursive: true });
  for (const [index, cell] of CELLS.entries()) {
    const [x, w] = cols[index % GRID] ?? [0, 0];
    const [y, h] = rows[Math.floor(index / GRID)] ?? [0, 0];
    if (w > 0 && h > 0) {
      await writeRegion(encoded, raw, { left: x, top: y, width: w, height: h }, join(dir, `${cell}.png`));
    }
  }
}

async function cutShape(kit: string, name: string, item: Item, { ink, ground }: { readonly ink: InkSide; readonly ground: GroundAt }): Promise<void> {
  const raw = await readRaw(join(kit, item.file));
  await mkdir(join(OUT, "shapes"), { recursive: true });
  await writeRegion(encodeShape(raw, ink, ground), raw, { left: 0, top: 0, width: raw.width, height: raw.height }, join(OUT, "shapes", `${kebab(name)}.png`));
}

async function main(kit: string): Promise<void> {
  const data = dataSchema.parse(JSON.parse(await readFile(join(kit, "data.json"), "utf8")));
  const item = (name: string): Item => {
    const found = data.items[name];
    if (found === undefined) {
      throw new Error(`the kit has no item "${name}"`);
    }
    return found;
  };
  // Only the cut's own directories are replaced; the module and its license beside them stay.
  for (const dir of ["frames", "shapes", "sprites"]) {
    await rm(join(OUT, dir), { recursive: true, force: true });
  }
  await mkdir(join(OUT, "sprites"), { recursive: true });
  const catalog: Record<string, { w: number; h: number; frames: number; fps: number; slice?: readonly number[] }> = {};
  for (const [name, source] of Object.entries(FRAMES)) {
    const found = item(source);
    await cutFrame(kit, name, found);
    catalog[name] = { w: found.w, h: found.h, frames: 1, fps: found.fps, ...(found.slice === undefined ? {} : { slice: found.slice }) };
  }
  for (const [name, shape] of Object.entries(SHAPES)) {
    const found = item(shape.source);
    await cutShape(kit, name, found, shape);
    catalog[name] = { w: found.w, h: found.h, frames: 1, fps: found.fps };
  }
  for (const [name, source] of Object.entries(ILLUSTRATIONS)) {
    const found = item(source);
    await copyFile(join(kit, found.file), join(OUT, "sprites", `${kebab(name)}.png`));
    catalog[name] = { w: found.w, h: found.h, frames: found.frames, fps: found.fps };
  }
  // Biome's JSON style keeps a short number list on one line.
  const json = JSON.stringify(catalog, null, 2).replaceAll(SPREAD_NUMBERS, (_list, numbers: string) => `[${numbers.split(/,\s*/u).join(", ")}]`);
  await writeFile(join(OUT, "catalog.json"), `${json}\n`);
  await copyFile(join(kit, "LICENSE.txt"), join(OUT, "LICENSE.txt"));
  await copyFile(join(kit, FONT.from), join(FONTS_OUT, FONT.to));
  await copyFile(join(kit, "LICENSE.txt"), join(FONTS_OUT, "CC0-cozy-pixel.txt"));
  process.stdout.write(`cozy-pixel: wrote ${String(Object.keys(catalog).length)} entries to ${OUT}\n`);
}

const [kitDir] = process.argv.slice(2);
if (kitDir === undefined) {
  process.stderr.write("usage: pnpm art:cozy-pixel <CozyPixelUI dir>\n");
  process.exitCode = 2;
} else {
  await main(kitDir);
}
