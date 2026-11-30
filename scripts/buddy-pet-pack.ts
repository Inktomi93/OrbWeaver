// Converts the shipped Cozy Pixel Animals `animals.json` into the data `@orb/contracts/buddy` builds its pet pack from:
// one `codex-pet-v1`-style atlas document per frame size (the sheets differ only by frame size) and the creature table.
// The document is untrusted pack data, so every field the conversion reads is checked, and a pack whose own tables
// disagree is refused instead of converted. `scripts/generate-buddy-pet-pack.ts` writes and checks the committed output.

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

function animalOf(animal: z.output<typeof animalSchema>, categories: ReadonlySet<string>): CozyAnimal {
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

/** Convert a parsed `animals.json`. Throws on any field or table that does not hold. */
export function convertCozyAnimals(raw: unknown): CozyPackData {
  const document = documentSchema.parse(raw);
  checkRowTable(document);
  const categories = new Set(document.categories);
  const animals = document.animals.map((animal) => animalOf(animal, categories));
  if (new Set(animals.map((animal) => animal.id)).size !== animals.length) {
    throw new Error("two animals share a slug");
  }
  return {
    categories: document.categories,
    atlases: Object.fromEntries(FRAME_SIZES.map((frame) => [String(frame), atlasFor(frame, document)])),
    animals,
  };
}
