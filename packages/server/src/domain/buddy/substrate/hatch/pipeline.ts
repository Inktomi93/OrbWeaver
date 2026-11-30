// substrate/hatch/pipeline — the measuring half of the hatch run, from the approved canonical image and the drawn row
// sheets to a validated atlas. The model draws; this code cuts, keys, registers, locks the palette and packs, and never
// asks the model for geometry. The resting row is registered first because every other row is matched to its size.
// Derived from OpenAI's Apache-2.0 hatch-pet through the owner's hatch skill; see NOTICE in this directory.

import type { BuddyHatchMirrorRow, BuddyHatchRowProblem, BuddyOwnSheetRow } from "@orb/contracts/buddy";
import { BUDDY_HATCH_MIRRORS, BUDDY_HATCH_ROW_PROBLEMS, BUDDY_OWN_SHEET_ATLAS, BUDDY_OWN_SHEET_ROWS, BUDDY_OWN_SHEET_STATES } from "@orb/contracts/buddy";
import type { RowProblem } from "./atlas.ts";
import { packAtlas, SIZE_REFERENCE_ROW, validateAtlas } from "./atlas.ts";
import { chooseLayout, sheetLayout } from "./layout.ts";
import { removeGuideLines } from "./lines.ts";
import type { HatchKey } from "./matte.ts";
import { CANONICAL_KEY, chooseKey, HatchSheetError, matteSheet } from "./matte.ts";
import { buildPalette, lockPalette } from "./palette.ts";
import { cutPoses } from "./poses.ts";
import type { Rgba } from "./raster.ts";
import { blankRgba, cropRgba, maskBox, OPAQUE, pasteRgba, visibleMask } from "./raster.ts";
import type { RegisterOptions } from "./register.ts";
import { mirrorFrames, registerRow } from "./register.ts";

// The resting row is drawn at this share of what would fit, so a jump keeps its height without the row shrinking.
const REST_FILL = 0.85;
// How much of the canonical character's longer side is left empty around it in the reference every row is drawn from.
const CANONICAL_PADDING_FRACTION = 0.06;

/** The atlas grid a row's sheet is drawn on, and the size preset it is drawn at. */
export function rowLayout(row: BuddyOwnSheetRow): ReturnType<typeof chooseLayout> {
  return chooseLayout(BUDDY_OWN_SHEET_STATES[row].durationsMs.length, BUDDY_OWN_SHEET_ATLAS.cell);
}

/** The approved canonical image, matted off its key and cropped close, and the key every row is drawn on: the pure
 *  key furthest from the character's own colours. Both follow from the canonical's pixels alone. */
export function prepareCanonical(canonical: Rgba): { readonly character: Rgba; readonly key: HatchKey } {
  matteSheet(canonical, CANONICAL_KEY);
  const box = maskBox(visibleMask(canonical));
  if (box === null) {
    throw new HatchSheetError("empty-frame", "the canonical image is empty after its matte");
  }
  const margin = Math.round(Math.max(box[2] - box[0], box[3] - box[1]) * CANONICAL_PADDING_FRACTION);
  const character = cropRgba(canonical, [
    Math.max(0, box[0] - margin),
    Math.max(0, box[1] - margin),
    Math.min(canonical.width, box[2] + margin),
    Math.min(canonical.height, box[3] + margin),
  ]);
  return { character, key: chooseKey(character) };
}

/** The reference every row is drawn from: the canonical character on a flat field of the rows' key, so the model
 *  copies the background it is asked for. */
export function referenceOnKey(character: Rgba, keyRgb: readonly [number, number, number]): Rgba {
  const reference = blankRgba(character.width, character.height);
  for (let offset = 0; offset < reference.data.length; offset += keyRgb.length + 1) {
    reference.data.set([...keyRgb, OPAQUE], offset);
  }
  pasteRgba(reference, character, 0, 0);
  return reference;
}

interface RowSheetResult {
  readonly frames: readonly Rgba[];
  readonly registeredSize: number;
  readonly problems: readonly BuddyHatchRowProblem[];
}

/** One drawn sheet to registered frames: matte, erase drawn lines, cut the poses, register the row. */
export function extractRow(row: BuddyOwnSheetRow, sheet: Rgba, key: HatchKey, options: Omit<RegisterOptions, "anchor">): RowSheetResult {
  matteSheet(sheet, key);
  const { layout } = rowLayout(row);
  // A model may answer another size than was asked; the grid is what matters.
  const actual = sheetLayout(layout, sheet.width, sheet.height);
  const erased = removeGuideLines(sheet, actual);
  const { cuts, report } = cutPoses(sheet, actual);
  const { frames, report: registration } = registerRow(cuts, BUDDY_OWN_SHEET_ATLAS.cell, { ...options, anchor: BUDDY_OWN_SHEET_STATES[row].anchor });
  const problems: BuddyHatchRowProblem[] = [];
  const flag = (when: boolean, problem: BuddyHatchRowProblem): void => {
    if (when) {
      problems.push(problem);
    }
  };
  flag(erased > 0, "lines-erased");
  flag(report.surplusPoses > 0, "extra-pose");
  flag(report.method === "grid", "poses-touch");
  flag(registration.sizeClamped, "shrunk");
  flag(registration.upscaleRefused, "too-small");
  return { frames, registeredSize: registration.registeredSize, problems };
}

/** What a hatch run has to pack: the canonical image as drawn, each drawn row's sheet, and the rows mirrored instead. */
export interface HatchPackInput {
  readonly canonical: Rgba;
  readonly sheets: ReadonlyMap<BuddyOwnSheetRow, Rgba>;
  readonly mirrored: ReadonlySet<BuddyHatchMirrorRow>;
}

export type HatchPackOutcome =
  | { readonly packed: true; readonly atlas: Rgba; readonly warnings: readonly RowProblem[] }
  | { readonly packed: false; readonly problems: readonly RowProblem[] };

function isError(problem: RowProblem): boolean {
  return BUDDY_HATCH_ROW_PROBLEMS[problem.problem] === "error";
}

// The rows' registered frames, the resting row first. A sheet the measuring code cannot use is a problem on its row.
function extractRows(input: HatchPackInput, key: HatchKey): { readonly rows: Map<BuddyOwnSheetRow, readonly Rgba[]>; readonly problems: RowProblem[] } {
  const rows = new Map<BuddyOwnSheetRow, readonly Rgba[]>();
  const problems: RowProblem[] = [];
  let targetSize: number | undefined;
  for (const row of BUDDY_OWN_SHEET_ROWS.toSorted((a, b) => Number(a !== SIZE_REFERENCE_ROW) - Number(b !== SIZE_REFERENCE_ROW))) {
    const sheet = input.sheets.get(row);
    if (sheet === undefined) {
      continue;
    }
    try {
      const result = extractRow(row, sheet, key, row === SIZE_REFERENCE_ROW ? { fill: REST_FILL } : { targetSize });
      targetSize = row === SIZE_REFERENCE_ROW ? result.registeredSize : targetSize;
      rows.set(row, result.frames);
      problems.push(...result.problems.map((problem) => ({ row, problem })));
    } catch (error) {
      if (!(error instanceof HatchSheetError)) {
        throw error;
      }
      problems.push({ row, problem: error.problem });
    }
  }
  return { rows, problems };
}

/** Measure and pack a hatch run. Every row must be drawn or mirrored; the caller checks that before it spends a read. */
export function packHatchRun(input: HatchPackInput): HatchPackOutcome {
  const { character, key } = prepareCanonical(input.canonical);
  const { rows, problems } = extractRows(input, key);
  for (const row of input.mirrored) {
    const source = rows.get(BUDDY_HATCH_MIRRORS[row]);
    if (source !== undefined) {
      rows.set(row, mirrorFrames(source));
    }
  }
  if (problems.some(isError)) {
    return { packed: false, problems };
  }
  const palette = buildPalette(character);
  for (const frames of rows.values()) {
    for (const frame of frames) {
      lockPalette(frame, palette);
    }
  }
  const atlas = packAtlas(rows);
  const validation = validateAtlas(atlas, key);
  const all = [...problems, ...validation.filter((found) => !problems.some((known) => known.row === found.row && known.problem === found.problem))];
  return all.some(isError) ? { packed: false, problems: all } : { packed: true, atlas, warnings: all };
}
