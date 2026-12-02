// Every bundled pet plays rows its sheet really has: for each creature of the Cozy Pixel Animals pack, each pose's row and
// frame count fit the sheet file's real pixel size and match the animation the pack's own `animals.json` names for that
// row. The generated atlas JSON the registry is built from is read too, so the creature ids, the frame-size atlas
// variants and every pose's animation id are checked against the document actually on disk.
// @subject packages/contracts/src/buddy/index.ts

import { readFileSync } from "node:fs";
import type { BuddyPose } from "@orb/contracts/buddy";
import { BUDDY_PET_PACKS, BUDDY_POSES } from "@orb/contracts/buddy";
import { sniffMime } from "@orb/kit/image-sniff";
import type { SpritePack } from "@orb/kit/sprite-atlas";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";

// The client serves this directory at the site root, so a registry URL is a path under it.
const PUBLIC_DIR = new URL("../../../packages/client/public/", import.meta.url);
const COZY = BUDDY_PET_PACKS["cozy-pixel-animals"];
type Creature = (typeof COZY.creatures)[string];

// The pack's own file, read apart from the generated data the registry is built from.
const packDocument = z
  .object({
    ["sheet_columns"]: z.int(),
    ["sheet_rows"]: z.array(z.object({ row: z.int(), animation: z.string(), direction: z.string(), frames: z.int() })),
    animals: z.array(z.object({ name: z.string(), category: z.string(), frame: z.int(), sheet: z.string() })),
  })
  .parse(JSON.parse(readFileSync(new URL("pets/cozy-pixel-animals/animals.json", PUBLIC_DIR), "utf8")));
const ROW_TABLE = packDocument.sheet_rows;

// The generated atlas JSON `@orb/contracts/buddy` builds its registry from, read apart from the registry so the case
// proves the ids in the code match the document checked into the tree.
const ATLAS_DOCUMENT = new URL("../../../packages/contracts/src/buddy/cozy-pixel-animals.generated.json", import.meta.url);
const atlasDocument = z
  .object({
    atlases: z.record(
      z.string(),
      z.object({
        contract: z.string(),
        cell: z.object({ width: z.int(), height: z.int() }),
        states: z.array(z.object({ name: z.string() })),
      }),
    ),
    animals: z.array(z.object({ id: z.string(), frame: z.int() })),
  })
  .parse(JSON.parse(readFileSync(ATLAS_DOCUMENT, "utf8")));

// The owner's pose table: each pose plays one animation and facing. Death and Attack are never shown.
const POSE_ANIMATION = {
  idle: ["Idle", "Down"],
  working: ["Walk", "Down"],
  thinking: ["Sit", "Down"],
  cheering: ["Happy", "Down"],
  proud: ["Happy", "Down"],
  hurt: ["Hurt", "Down"],
  sulking: ["Angry", "Down"],
  sleeping: ["Sleep", "Down"],
  eating: ["Eat", "Down"],
  running: ["Run", "Down"],
  "walking-left": ["Walk", "Left"],
  "walking-right": ["Walk", "Right"],
  "running-left": ["Run", "Left"],
  "running-right": ["Run", "Right"],
  "sitting-left": ["Sit", "Left"],
  "sitting-right": ["Sit", "Right"],
} as const satisfies Record<BuddyPose, readonly [string, string]>;

/** The atlas state a pose plays: the pack names each row `<animation>-<direction>`, lower-cased. */
function animationOf(pose: BuddyPose): string {
  const [animation, direction] = POSE_ANIMATION[pose];
  return `${animation.toLowerCase()}-${direction.toLowerCase()}`;
}

/** The poses whose animation the atlas does not hold, each as `pose: state`. */
function missingAnimations(states: readonly { readonly name: string }[]): string[] {
  const names = new Set(states.map(({ name }) => name));
  return BUDDY_POSES.filter((pose) => !names.has(animationOf(pose))).map((pose) => `${pose}: ${animationOf(pose)}`);
}

const IHDR_WIDTH_OFFSET = 16;
const IHDR_HEIGHT_OFFSET = 20;

interface Size {
  readonly width: number;
  readonly height: number;
}

/** The pixel size a PNG file declares in its header; a file that is not a PNG fails the case. */
function pngSize(url: string): Size {
  const bytes = readFileSync(new URL(url.slice(1), PUBLIC_DIR));
  expect(sniffMime(bytes)).toBe("image/png");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(IHDR_WIDTH_OFFSET), height: view.getUint32(IHDR_HEIGHT_OFFSET) };
}

/** What is wrong with each pose's row against the sheet's real size, the frame size and the pack's row table. */
function poseProblems(sprite: SpritePack<BuddyPose>, sheet: Size, frame: number): string[] {
  const problems: string[] = [];
  for (const pose of BUDDY_POSES) {
    const { row, frames } = sprite.rows[pose];
    const entry = ROW_TABLE[row];
    if (entry === undefined) {
      problems.push(`${pose}: row ${String(row)} is not in the pack's row table`);
    } else if (entry.animation !== POSE_ANIMATION[pose][0] || entry.direction !== POSE_ANIMATION[pose][1]) {
      problems.push(`${pose}: row ${String(row)} is ${entry.animation} facing ${entry.direction}`);
    } else if (entry.frames !== frames) {
      problems.push(`${pose}: plays ${String(frames)} frames, the pack's row has ${String(entry.frames)}`);
    }
    if ((row + 1) * frame > sheet.height || frames * frame > sheet.width) {
      problems.push(`${pose}: row ${String(row)} with ${String(frames)} frames leaves the ${String(sheet.width)}x${String(sheet.height)} sheet`);
    }
  }
  return problems;
}

const creatures: readonly (readonly [string, Creature])[] = Object.entries(COZY.creatures);

test("the registry holds exactly the animals the shipped pack lists, with their category, frame size and sheet", () => {
  expect(packDocument.animals).toHaveLength(200);
  expect(creatures).toHaveLength(packDocument.animals.length);
  for (const animal of packDocument.animals) {
    const matches = creatures.filter(([, creature]) => creature.sprite.url.endsWith(`/${animal.sheet}`));
    expect(matches.map(([, creature]) => ({ name: creature.name, category: creature.category, frame: creature.frame }))).toEqual([
      { name: animal.name, category: animal.category, frame: animal.frame },
    ]);
  }
  expect(new Set(creatures.map(([, creature]) => creature.category))).toEqual(new Set(COZY.categories));
});

test("the registry's creature ids are the pack's own animals, each playing the atlas variant its frame names", () => {
  // The ids are the pack's animal names slugged, so a creature the code invents or a name it mis-spells shows here.
  const packIds = packDocument.animals.map(({ name }) => name.toLowerCase().replaceAll(" ", "-"));
  expect(creatures.map(([id]) => id).toSorted()).toEqual(packIds.toSorted());
  // The pack ships exactly the two frame-size atlases, and every animal's frame names one of them.
  expect(Object.keys(atlasDocument.atlases).toSorted()).toEqual(["48", "64"]);
  expect(atlasDocument.animals.filter(({ frame }) => atlasDocument.atlases[String(frame)] === undefined).map(({ id }) => id)).toEqual([]);
  for (const [id, creature] of creatures) {
    const atlas = atlasDocument.atlases[String(creature.frame)];
    if (atlas === undefined) {
      throw new Error(`the atlas JSON has no ${String(creature.frame)}px variant for ${id}`);
    }
    expect({ id, contract: creature.sprite.atlas.contract, cell: creature.sprite.atlas.cell }).toEqual({ id, contract: atlas.contract, cell: atlas.cell });
  }
});

test("every pose names an animation both bundled atlases really hold, the one the registry plays", () => {
  const gaps = Object.fromEntries(Object.entries(atlasDocument.atlases).map(([frame, atlas]) => [frame, missingAnimations(atlas.states)]));
  expect(gaps).toEqual({ "48": [], "64": [] });
  // The registry resolves each pose to that same animation on every creature, not just the first pack entry it saw.
  const wrong = creatures.flatMap(([id, creature]) =>
    BUDDY_POSES.filter((pose) => creature.sprite.rows[pose].name !== animationOf(pose)).map(
      (pose) => `${id}/${pose}: registry plays ${creature.sprite.rows[pose].name}, the pack names ${animationOf(pose)}`,
    ),
  );
  expect(wrong).toEqual([]);
});

test("the atlas check names a pose whose animation the atlas renamed", () => {
  const atlas = atlasDocument.atlases["48"];
  if (atlas === undefined) {
    throw new Error("the atlas JSON has no 48px variant");
  }
  const renamed = atlas.states.map((state) => (state.name === "idle-down" ? { ...state, name: "rest-down" } : state));
  expect(missingAnimations(renamed)).toEqual(["idle: idle-down"]);
});

// Known answers, counted from the sheets' pixels by hand, at both ends of the pack's range and the default between.
const HEADROOM = { turkey: 2, fox: 12, newt: 39 } as const;

test("a creature carries its headroom, the empty rows above its idle art, from the turkey that fills its frame to the low newt", () => {
  const carried = Object.fromEntries(Object.keys(HEADROOM).map((id) => [id, COZY.creatures[id]?.headroom]));
  expect(carried).toEqual(HEADROOM);
});

test("every animal's sheet and icon are PNG files of the size the pack's own tables give", () => {
  for (const [id, creature] of creatures) {
    const sheet = { width: packDocument.sheet_columns * creature.frame, height: ROW_TABLE.length * creature.frame };
    expect({ id, size: pngSize(creature.sprite.url) }).toEqual({ id, size: sheet });
    expect({ id, size: pngSize(creature.icon) }).toEqual({ id, size: { width: creature.frame, height: creature.frame } });
  }
});

test("every pose of every animal plays a row inside its real sheet, the stated animation facing down, at the pack's frame count", () => {
  // Grouped by problem, so a table that is wrong for every animal reads as one line.
  const animalsByProblem = new Map<string, string[]>();
  for (const [id, creature] of creatures) {
    for (const problem of poseProblems(creature.sprite, pngSize(creature.sprite.url), creature.frame)) {
      animalsByProblem.set(problem, [...(animalsByProblem.get(problem) ?? []), id]);
    }
  }
  expect(Object.fromEntries([...animalsByProblem].map(([problem, ids]) => [problem, `${String(ids.length)} animals, from ${ids[0] ?? ""}`]))).toEqual({});
});

// Plant a break in a copy of the fox's pose rows and read what the check says about it.
function plantedFox(change: (rows: SpritePack<BuddyPose>["rows"]) => SpritePack<BuddyPose>["rows"]): string[] {
  const fox = COZY.creatures["fox"];
  if (fox === undefined) {
    throw new Error("the registry has no fox");
  }
  return poseProblems({ ...fox.sprite, rows: change(fox.sprite.rows) }, pngSize(fox.sprite.url), fox.frame);
}

test("the check refuses a pose on the wrong row, a wrong frame count and a row past the sheet", () => {
  expect(plantedFox((rows) => rows)).toEqual([]);
  expect(plantedFox((rows) => ({ ...rows, idle: { ...rows.idle, row: 3 } }))).toEqual(["idle: row 3 is Idle facing Up"]);
  expect(plantedFox((rows) => ({ ...rows, hurt: { ...rows.hurt, frames: 5 } }))).toEqual(["hurt: plays 5 frames, the pack's row has 4"]);
  expect(plantedFox((rows) => ({ ...rows, sleeping: { ...rows.sleeping, row: 44 } }))).toEqual([
    "sleeping: row 44 is not in the pack's row table",
    "sleeping: row 44 with 6 frames leaves the 384x2112 sheet",
  ]);
});
