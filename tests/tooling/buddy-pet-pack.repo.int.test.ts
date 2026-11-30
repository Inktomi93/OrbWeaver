// The committed pet pack data is what the converter makes of the shipped `animals.json`, and the converter refuses a pack
// document whose own tables disagree instead of converting it.
// @subject scripts/buddy-pet-pack.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { COZY_ANIMALS_PATH, COZY_OUTPUT_PATH, convertCozyAnimals } from "../../scripts/buddy-pet-pack.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const readJson = (path: string): unknown => JSON.parse(readFileSync(join(ROOT, path), "utf8"));

interface PackDocument {
  animals: { name: string; category: string; sheet: string }[];
  ["sheet_rows"]: { frames: number }[];
}

// A fresh copy of the shipped document each case may break.
const shipped = (): PackDocument => structuredClone(readJson(COZY_ANIMALS_PATH) as PackDocument);

function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) {
    throw new Error(`the shipped document has no entry ${String(index)}`);
  }
  return item;
}

test("the committed pet pack data is a fresh conversion of the shipped animals.json", () => {
  expect(readJson(COZY_OUTPUT_PATH)).toEqual(convertCozyAnimals(readJson(COZY_ANIMALS_PATH)));
});

test("a document whose row table, categories, names or paths disagree is refused, and the shipped one is not", () => {
  expect(() => convertCozyAnimals(shipped())).not.toThrow();

  const wrongFrames = shipped();
  at(wrongFrames["sheet_rows"], 0).frames = 5;
  expect(() => convertCozyAnimals(wrongFrames)).toThrow(/sheet_rows entry 0 disagrees/u);

  const unknownCategory = shipped();
  at(unknownCategory.animals, 0).category = "Moon";
  expect(() => convertCozyAnimals(unknownCategory)).toThrow(/category "Moon"/u);

  const twin = shipped();
  twin.animals[1] = structuredClone(at(twin.animals, 0));
  expect(() => convertCozyAnimals(twin)).toThrow(/share a slug/u);

  const wrongSheet = shipped();
  at(wrongSheet.animals, 0).sheet = "Animals/Farm/Cow/horse_sheet.png";
  expect(() => convertCozyAnimals(wrongSheet)).toThrow(/sheet is/u);
});
