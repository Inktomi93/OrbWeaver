// Converts the shipped Cozy Pixel Animals `animals.json` into the data `@orb/contracts/buddy` builds its pet pack from:
// one `codex-pet-v1`-style atlas document per frame size (the sheets differ only by frame size) and the creature table.
// The document is untrusted pack data, so every field the conversion reads is checked, and a pack whose own tables
// disagree is refused instead of converted. Each animal also carries its headroom, the empty rows its sheet leaves above
// its idle art facing down, read from the sheet's own pixels: the Den stands the familiar's mood emote on its head by it.
// `scripts/generate-buddy-pet-pack.ts` writes and checks the committed output.

import { join } from "node:path";
import sharp from "sharp";
import { z } from "zod";

/** The pack's asset directory, served by the client at `/pets/cozy-pixel-animals/`. */
export const COZY_ASSET_DIR = "packages/client/public/pets/cozy-pixel-animals";
export const COZY_ANIMALS_PATH = `${COZY_ASSET_DIR}/animals.json`;
export const COZY_OUTPUT_PATH = "packages/contracts/src/buddy/cozy-pixel-animals.generated.json";

const SMALL_FRAME = 48;
const BIG_FRAME = 64;
const FRAME_SIZES = [SMALL_FRAME, BIG_FRAME] as const;
const SHEET_SUFFIX = "_sheet.png";
const ICON_SUFFIX = "_icon.png";
const ATLAS_CONTRACT = "cozy-pixel-animals-v1";
// The row the headroom is read from: the pose the Den's familiar rests in.
const HEADROOM_STATE = "idle-down";
const RGBA = 4;
const ALPHA = 3;
const DIRECTIONS_PER_ANIMATION = 4;

const animationSchema = z.strictObject({ name: z.string().min(1), frames: z.int().positive(), ms: z.int().positive(), loop: z.boolean() });
const sheetRowSchema = z.strictObject({
  row: z.int().nonnegative(),
  animation: z.string(),
  direction: z.string(),
  frames: z.int().positive(),
  ms: z.int().positive(),
  loop: z.boolean(),
});
const animalSchema = z.strictObject({
  name: z.string().min(1),
  category: z.string().min(1),
  frame: z.literal(FRAME_SIZES),
  pivot: z.tuple([z.int(), z.int()]),
  folder: z.string(),
  sheet: z.string(),
});
const documentSchema = z.strictObject({
  pack: z.literal("Cozy Pixel Animals"),
  version: z.string(),
  license: z.literal("CC0 1.0"),
  animations: z.array(animationSchema).min(1),
  directions: z.array(z.string().min(1)).length(DIRECTIONS_PER_ANIMATION),
  categories: z.array(z.string().min(1)).min(1),
  sheet_columns: z.int().positive(),
  sheet_rows: z.array(sheetRowSchema).min(1),
  animals: z.array(animalSchema).min(1),
});

interface AtlasState {
  readonly name: string;
  readonly row: number;
  readonly frames: number;
  readonly ["durations_ms"]: readonly number[];
}

interface AtlasDocument {
  readonly contract: string;
  readonly cell: { readonly width: number; readonly height: number };
  readonly columns: number;
  readonly rows: number;
  readonly width: number;
  readonly height: number;
  readonly states: readonly AtlasState[];
}

interface CozyAnimal {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly frame: number;
  /** The sheet and the icon, relative to the asset directory. */
  readonly sheet: string;
  readonly icon: string;
  /** The empty rows above the animal's idle art facing down, across all its frames, in the frame's own pixels. */
  readonly headroom: number;
}

/** A sheet's pixels: rows of `width` RGBA pixels. */
export interface SheetPixels {
  readonly data: Uint8Array;
  readonly width: number;
}

export interface CozyPackData {
  readonly categories: readonly string[];
  /** The atlas of each frame size, keyed by the size in pixels. */
  readonly atlases: Readonly<Record<string, AtlasDocument>>;
  readonly animals: readonly CozyAnimal[];
}

const SLUG = /^[a-z]+(?:-[a-z]+)*$/u;

const slugOf = (name: string): string => name.toLowerCase().replaceAll(" ", "-");

function stateName(animation: string, direction: string): string {
  return `${animation.toLowerCase()}-${direction.toLowerCase()}`;
}

function atlasFor(frame: number, document: z.output<typeof documentSchema>): AtlasDocument {
  const columns = document.sheet_columns;
  const rows = document.sheet_rows.length;
  return {
    contract: ATLAS_CONTRACT,
    cell: { width: frame, height: frame },
    columns,
    rows,
    width: columns * frame,
    height: rows * frame,
    states: document.sheet_rows.map((entry) => ({
      name: stateName(entry.animation, entry.direction),
      row: entry.row,
      frames: entry.frames,
      ["durations_ms"]: Array.from({ length: entry.frames }, () => entry.ms),
    })),
  };
}

// The row table says row = animation index * 4 + direction index; every entry must agree with the animation list, or
// a pose would play a row the pack's own prose does not name.
function checkRowTable(document: z.output<typeof documentSchema>): void {
  if (document.sheet_rows.length !== document.animations.length * DIRECTIONS_PER_ANIMATION) {
    throw new Error("sheet_rows is not one row per animation and direction");
  }
  for (const [index, entry] of document.sheet_rows.entries()) {
    const animation = document.animations[Math.floor(index / DIRECTIONS_PER_ANIMATION)];
    const direction = document.directions[index % DIRECTIONS_PER_ANIMATION];
    if (
      entry.row !== index ||
      entry.animation !== animation?.name ||
      entry.direction !== direction ||
      entry.frames !== animation.frames ||
      entry.ms !== animation.ms ||
      entry.frames > document.sheet_columns
    ) {
      throw new Error(`sheet_rows entry ${String(index)} disagrees with the animation and direction lists`);
    }
  }
}

/** The first row, down from the top of a frame, that holds an opaque pixel in any of the state's frames. */
export function headroomOf(sheet: SheetPixels, frame: number, state: Pick<AtlasState, "row" | "frames">): number {
  for (let y = 0; y < frame; y += 1) {
    const line = (state.row * frame + y) * sheet.width;
    for (let x = 0; x < state.frames * frame; x += 1) {
      if ((sheet.data[(line + x) * RGBA + ALPHA] ?? 0) > 0) {
        return y;
      }
    }
  }
  throw new Error(`the ${state.frames}-frame row ${String(state.row)} is empty`);
}

/** Read a sheet from the pack's asset directory under `root`. */
export async function readCozySheet(root: string, sheet: string): Promise<SheetPixels> {
  const { data, info } = await sharp(join(root, COZY_ASSET_DIR, sheet))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width };
}

function animalOf(animal: z.output<typeof animalSchema>, categories: ReadonlySet<string>): Omit<CozyAnimal, "headroom"> {
  const id = slugOf(animal.name);
  if (!SLUG.test(id)) {
    throw new Error(`"${animal.name}" has no plain slug`);
  }
  if (!categories.has(animal.category)) {
    throw new Error(`"${animal.name}" names the category "${animal.category}", which the pack does not list`);
  }
  const expectedFile = `${id.replaceAll("-", "_")}${SHEET_SUFFIX}`;
  if (animal.sheet !== `${animal.folder}/${expectedFile}` || !animal.folder.startsWith("Animals/")) {
    throw new Error(`"${animal.name}" sheet is "${animal.sheet}", expected "${animal.folder}/${expectedFile}"`);
  }
  return {
    id,
    name: animal.name,
    category: animal.category,
    frame: animal.frame,
    sheet: animal.sheet,
    icon: `${animal.sheet.slice(0, -SHEET_SUFFIX.length)}${ICON_SUFFIX}`,
  };
}

/** Convert a parsed `animals.json`, reading each animal's sheet through `readSheet`. Rejects on any field or table that
 *  does not hold, before it reads a sheet. */
export async function convertCozyAnimals(raw: unknown, readSheet: (sheet: string) => Promise<SheetPixels>): Promise<CozyPackData> {
  const document = documentSchema.parse(raw);
  checkRowTable(document);
  const categories = new Set(document.categories);
  const listed = document.animals.map((animal) => animalOf(animal, categories));
  if (new Set(listed.map((animal) => animal.id)).size !== listed.length) {
    throw new Error("two animals share a slug");
  }
  const atlases = Object.fromEntries(FRAME_SIZES.map((frame) => [String(frame), atlasFor(frame, document)]));
  const animals = await Promise.all(
    listed.map(async (animal) => {
      const state = atlases[String(animal.frame)]?.states.find((entry) => entry.name === HEADROOM_STATE);
      if (state === undefined) {
        throw new Error(`the pack has no ${HEADROOM_STATE} row`);
      }
      return { ...animal, headroom: headroomOf(await readSheet(animal.sheet), animal.frame, state) };
    }),
  );
  return { categories: document.categories, atlases, animals };
}
