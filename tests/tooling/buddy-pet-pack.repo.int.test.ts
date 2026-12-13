// The committed pet pack data is what the converter makes of the shipped `animals.json` and sheets, each animal's headroom
// is the empty rows its sheet leaves above its idle art, and the converter refuses a pack document whose own tables
// disagree instead of converting it.
// @subject scripts/buddy-pet-pack.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { z } from "zod";
import type { CozyPackData } from "../../scripts/buddy-pet-pack.ts";
import { COZY_ANIMALS_PATH, COZY_OUTPUT_PATH, convertCozyAnimals, readCozySheet } from "../../scripts/buddy-pet-pack.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const readJson = (path: string): unknown => JSON.parse(readFileSync(join(ROOT, path), "utf8"));
const convert = (raw: unknown): Promise<CozyPackData> => convertCozyAnimals(raw, (sheet) => readCozySheet(ROOT, sheet));

// The two tables the cases below break; every other key rides along untouched for the converter's own parse to judge.
const packDocumentSchema = z.looseObject({
  animals: z.array(z.looseObject({ name: z.string(), category: z.string(), sheet: z.string() })),
  ["sheet_rows"]: z.array(z.looseObject({ frames: z.number() })),
});

// A fresh copy of the shipped document each case may break.
const shipped = (): z.output<typeof packDocumentSchema> => structuredClone(packDocumentSchema.parse(readJson(COZY_ANIMALS_PATH)));

const generatedHeadroomSchema = z.object({ animals: z.array(z.object({ id: z.string(), headroom: z.number().optional() })) });

function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) {
    throw new Error(`the shipped document has no entry ${String(index)}`);
  }
  return item;
}

test("the committed pet pack data is a fresh conversion of the shipped animals.json and sheets", async () => {
  expect(readJson(COZY_OUTPUT_PATH)).toEqual(await convert(readJson(COZY_ANIMALS_PATH)));
});

// Known answers, counted from the sheets' pixels by hand: the turkey's art all but fills its frame, the newt's sits low.
const HEADROOM_EXTREMES = { turkey: 2, newt: 39, fox: 12 } as const;

test("an animal's headroom is the empty rows above its idle art, from the turkey that fills its frame to the low newt", () => {
  const { animals } = generatedHeadroomSchema.parse(readJson(COZY_OUTPUT_PATH));
  const measured = Object.fromEntries(animals.filter((animal) => animal.id in HEADROOM_EXTREMES).map((animal) => [animal.id, animal.headroom]));
  expect(measured).toEqual(HEADROOM_EXTREMES);
});

test("a document whose row table, categories, names or paths disagree is refused, and the shipped one is not", async () => {
  await expect(convert(shipped())).resolves.toBeDefined();

  const wrongFrames = shipped();
  at(wrongFrames["sheet_rows"], 0).frames = 5;
  await expect(convert(wrongFrames)).rejects.toThrow(/sheet_rows entry 0 disagrees/u);

  const unknownCategory = shipped();
  at(unknownCategory.animals, 0).category = "Moon";
  await expect(convert(unknownCategory)).rejects.toThrow(/category "Moon"/u);

  const twin = shipped();
  twin.animals[1] = structuredClone(at(twin.animals, 0));
  await expect(convert(twin)).rejects.toThrow(/share a slug/u);

  const wrongSheet = shipped();
  at(wrongSheet.animals, 0).sheet = "Animals/Farm/Cow/horse_sheet.png";
  await expect(convert(wrongSheet)).rejects.toThrow(/sheet is/u);
});
