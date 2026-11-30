// @subject packages/server/src/domain/buddy/substrate/hatch/raster.ts
// @subject packages/server/src/domain/buddy/substrate/hatch/matte.ts
// @subject packages/server/src/domain/buddy/substrate/hatch/lines.ts
// @subject packages/server/src/domain/buddy/substrate/hatch/poses.ts
// @subject packages/server/src/domain/buddy/substrate/hatch/register.ts
// @subject packages/server/src/domain/buddy/substrate/hatch/layout.ts
// @subject packages/server/src/domain/buddy/substrate/hatch/palette.ts
// @subject packages/server/src/domain/buddy/substrate/hatch/atlas.ts
// @subject packages/server/src/domain/buddy/substrate/hatch/pipeline.ts
// The measuring half of the familiar's hatch run, on sprites drawn in code: the matte, the line eraser, the pose split,
// row registration, the layout, the palette lock, packing and validation. The cases follow the owner's hatch skill's
// own suite, each one a defect a real run had.
import type { BuddyHatchMirrorRow, BuddyOwnSheetRow } from "@orb/contracts/buddy";
import { BUDDY_OWN_SHEET_ATLAS, BUDDY_OWN_SHEET_ROWS, BUDDY_OWN_SHEET_STATES } from "@orb/contracts/buddy";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { packAtlas, validateAtlas } from "#server/domain/buddy/substrate/hatch/atlas.ts";
import { chooseLayout, sheetLayout } from "#server/domain/buddy/substrate/hatch/layout.ts";
import { removeGuideLines } from "#server/domain/buddy/substrate/hatch/lines.ts";
import { chooseKey, chromaMatte, clampAlpha, HatchSheetError, keyTintedPixels, matteSheet } from "#server/domain/buddy/substrate/hatch/matte.ts";
import { packHatchRun } from "#server/domain/buddy/substrate/hatch/pipeline.ts";
import { cutPoses } from "#server/domain/buddy/substrate/hatch/poses.ts";
import type { Rgba } from "#server/domain/buddy/substrate/hatch/raster.ts";
import { cropRgba, flipRgba, maskBox, pasteRgba, resizeRgba, visibleMask } from "#server/domain/buddy/substrate/hatch/raster.ts";
import { CELL_PADDING, mirrorFrames, registerRow } from "#server/domain/buddy/substrate/hatch/register.ts";
import type { Pose, Rect } from "../hatch-sprites.ts";
import { BODY, canvas, drawPet, fillEllipse, fillRect, MAGENTA, MARKER, makeSheet, OUTLINE, rowPoses, SLOT } from "../hatch-sprites.ts";

const { cell } = BUDDY_OWN_SHEET_ATLAS;

function layoutOf(sheet: Rgba, columns: number, rows: number, frames: number): ReturnType<typeof sheetLayout> {
  return sheetLayout({ columns, rows, frames }, sheet.width, sheet.height);
}

function markerBox(frame: Rgba): Rect {
  const bits = new Uint8Array(frame.width * frame.height);
  for (let index = 0; index < bits.length; index += 1) {
    const [r = 0, g = 0, b = 0, a = 0] = frame.data.subarray(index * 4, index * 4 + 4);
    bits[index] = g > 150 && r < 100 && b < 140 && a > 200 ? 1 : 0;
  }
  const box = maskBox({ width: frame.width, height: frame.height, bits });
  if (box === null) {
    throw new Error("the frame shows no marker");
  }
  return box;
}

function bottomOf(frame: Rgba): number {
  return maskBox(visibleMask(frame))?.[3] ?? 0;
}

function spread(values: readonly number[]): number {
  return Math.max(...values) - Math.min(...values);
}

function register(sheet: Rgba, layout: ReturnType<typeof sheetLayout>, options: Parameters<typeof registerRow>[2]): ReturnType<typeof registerRow> {
  return registerRow(cutPoses(sheet, layout).cuts, cell, options);
}

test("the alpha clamp removes the haze and snaps near-opaque pixels, and keeps a real soft edge", () => {
  // The colour an image model leaves under its transparent background, at alpha 3.
  const image = canvas(40, 40, [157, 55, 200, 3]);
  fillRect(image, [10, 10, 29, 29], [120, 120, 120, 252]);
  fillRect(image, [9, 10, 9, 29], [20, 20, 20, 100]);
  expect(clampAlpha(image)).toBe(40 * 40 - 20 * 20 - 20);
  const alphaAt = (x: number, y: number): number => image.data[(y * 40 + x) * 4 + 3] ?? -1;
  expect(alphaAt(15, 15)).toBe(255);
  expect(alphaAt(9, 15)).toBe(100);
  expect(alphaAt(0, 0)).toBe(0);
  expect(Array.from(image.data.subarray(0, 4))).toStrictEqual([0, 0, 0, 0]);
});

// A grey ring on magenta with blended edges, whose hole is painted an off-key purple the distance key misses.
function ringOnKey(): Rgba {
  const big = canvas(800, 800, MAGENTA);
  fillEllipse(big, [120, 120, 680, 680], [200, 200, 200, 255]);
  fillEllipse(big, [280, 280, 520, 520], [150, 20, 160, 255]);
  return resizeRgba(big, 200, 200);
}

test("the chroma key opens the off-key pocket, unmixes the spill and leaves the interior alone", () => {
  const ring = ringOnKey();
  expect(keyTintedPixels(ring, "magenta")).toBeGreaterThan(0);
  chromaMatte(ring, "magenta");
  const pixel = (x: number, y: number): number[] => Array.from(ring.data.subarray((y * 200 + x) * 4, (y * 200 + x) * 4 + 4));
  expect(keyTintedPixels(ring, "magenta")).toBe(0);
  expect(pixel(100, 100)[3]).toBe(0);
  expect(pixel(2, 2)[3]).toBe(0);
  expect(pixel(45, 100)).toStrictEqual([200, 200, 200, 255]);
});

test("the matte prefers the picture's own alpha, keys an opaque one, and refuses a wrong key instead of making slabs", () => {
  expect(matteSheet(makeSheet({ columns: 1, rows: 1 }, [{}]), "magenta").matte).toBe("alpha");
  const keyed = ringOnKey();
  expect(matteSheet(keyed, "magenta").matte).toBe("chroma");
  expect(maskBox(visibleMask(keyed))).not.toBeNull();
  expect(() => matteSheet(ringOnKey(), "green")).toThrow(HatchSheetError);
});

test("a pet the colour of the default key is drawn on another key", () => {
  const pink = canvas(64, 64);
  fillEllipse(pink, [8, 8, 55, 55], [230, 40, 230, 255]);
  expect(chooseKey(pink)).not.toBe("magenta");
  // Positive control: a green pet keeps the default key.
  const green = canvas(64, 64);
  fillEllipse(green, [8, 8, 55, 55], [40, 200, 60, 255]);
  expect(chooseKey(green)).toBe("magenta");
});

test("grid poses come out in reading order despite sloppy placement; a loose piece joins its pose, a speck goes", () => {
  const sheet = makeSheet({ columns: 3, rows: 2 }, [{ dx: 30, dy: -20 }, { dx: -40 }, { dy: 15 }, { dx: 25, dy: 10 }, { dx: -30, dy: -25 }]);
  fillRect(sheet, [SLOT + 300, 60, SLOT + 330, 90], BODY);
  fillRect(sheet, [5, 5, 5, 5], BODY);
  const { cuts, report } = cutPoses(sheet, layoutOf(sheet, 3, 2, 5));
  expect(report.method).toBe("components");
  expect(cuts.map((item) => item.sheetRow)).toStrictEqual([0, 0, 0, 1, 1]);
  const [a = 0, b = 0, c = 0, d = 0, e = 0] = cuts.map((item) => item.centroidX);
  expect(a < b && b < c && d < e).toBe(true);
  expect(cuts.map((item) => item.pieces)).toStrictEqual([1, 2, 1, 1, 1]);
  expect(report.droppedSpecks).toBe(1);
});

test("poses two pixels apart are separated by the exact pass, and touching poses fall back to the grid and say so", () => {
  const apart = canvas(400, 200);
  fillRect(apart, [20, 40, 198, 180], BODY);
  fillRect(apart, [201, 40, 380, 180], BODY);
  const split = cutPoses(apart, layoutOf(apart, 2, 1, 2));
  expect(split.report).toMatchObject({ method: "components", componentGrid: 1 });
  expect(split.cuts.map((item) => item.box[0])).toStrictEqual([20, 201]);

  const touching = canvas(400, 200);
  fillRect(touching, [20, 40, 380, 180], BODY);
  expect(cutPoses(touching, layoutOf(touching, 2, 1, 2)).report.method).toBe("grid");
});

// What a model copies from a drawn layout guide: cell borders and a dashed floor line under the feet.
function drawGuideMarks(sheet: Rgba, columns: number, rows: number): void {
  for (let column = 1; column < columns; column += 1) {
    fillRect(sheet, [column * SLOT - 3, 0, column * SLOT + 2, sheet.height - 1], OUTLINE);
  }
  for (let row = 1; row < rows; row += 1) {
    fillRect(sheet, [0, row * SLOT - 3, sheet.width - 1, row * SLOT + 2], OUTLINE);
  }
  for (let row = 0; row < rows; row += 1) {
    const floor = row * SLOT + SLOT - 40;
    for (let column = 0; column < columns; column += 1) {
      for (let x = column * SLOT + 20; x < column * SLOT + SLOT - 20; x += 36) {
        fillRect(sheet, [x, floor - 4, x + 23, floor + 1], OUTLINE);
      }
    }
  }
}

function sheetWithMarks(): { readonly clean: Rgba; readonly marked: Rgba } {
  const clean = makeSheet({ columns: 3, rows: 2 }, [{}, { arm: true }, { dx: 20 }, { dx: -15 }, { arm: true }]);
  // A short thin stroke that belongs to the character and must survive: a whisker on pose 1.
  fillRect(clean, [SLOT / 2 - 130, SLOT - 150, SLOT / 2 - 90, SLOT - 147], OUTLINE);
  const marked = canvas(clean.width, clean.height);
  drawGuideMarks(marked, 3, 2);
  pasteRgba(marked, clean, 0, 0);
  return { clean, marked };
}

test("copied floor lines and cell borders are erased before measuring, and the character keeps its pixels", () => {
  const { clean, marked } = sheetWithMarks();
  const layout = layoutOf(clean, 3, 2, 5);
  const spoiled = cutPoses(cropRgba(marked, [0, 0, marked.width, marked.height]), layout);
  expect(Math.max(...spoiled.cuts.map((item) => item.pieces)), "unfiltered, pieces of line end up inside the frames").toBeGreaterThan(1);

  expect(removeGuideLines(marked, layout)).toBeGreaterThan(10_000);
  const cleaned = cutPoses(marked, layout).cuts;
  const expected = cutPoses(clean, layout).cuts;
  for (const [index, item] of cleaned.entries()) {
    for (const [side, value] of item.box.entries()) {
      expect(Math.abs(value - (expected[index]?.box[side] ?? 0))).toBeLessThanOrEqual(6);
    }
  }
  const before = visibleMask(clean);
  const after = visibleMask(marked);
  const lostRows = new Set<number>();
  let lost = 0;
  let leftover = 0;
  for (let index = 0; index < before.bits.length; index += 1) {
    if (before.bits[index] === 1 && after.bits[index] === 0) {
      lost += 1;
      lostRows.add(Math.floor(index / clean.width));
    }
    leftover += before.bits[index] === 0 && after.bits[index] === 1 ? 1 : 0;
  }
  expect(lost).toBeLessThan(0.01 * before.bits.reduce((sum, bit) => sum + bit, 0));
  const floors = [SLOT - 40, 2 * SLOT - 40];
  expect(
    nonEmpty([...lostRows]).every((y) => floors.some((floor) => Math.abs(y - floor) <= 6)),
    "what it loses is the sliver of a foot on the floor",
  ).toBe(true);
  expect(after.bits[(SLOT - 149) * clean.width + SLOT / 2 - 110], "a short thin stroke of the character is not a line").toBe(1);
  expect(leftover).toBeLessThan(300);
});

test("a sheet without lines is left alone", () => {
  const { clean } = sheetWithMarks();
  const copy = cropRgba(clean, [0, 0, clean.width, clean.height]);
  expect(removeGuideLines(copy, layoutOf(clean, 3, 2, 5))).toBe(0);
  expect(Buffer.from(copy.data).equals(Buffer.from(clean.data))).toBe(true);
});

test("a pose drawn into the cell meant to stay empty is reported and left out, not merged", () => {
  const sheet = makeSheet({ columns: 3, rows: 2 }, [{}, { arm: true }, {}, {}, { arm: true }, { wide: true }]);
  const { cuts, report } = cutPoses(sheet, layoutOf(sheet, 3, 2, 5));
  expect([cuts.length, report.surplusPoses]).toStrictEqual([5, 1]);
  expect(cuts.map((item) => item.pieces)).toStrictEqual([1, 1, 1, 1, 1]);
  expect(cuts[4]?.box[2] ?? Number.POSITIVE_INFINITY).toBeLessThan(2 * SLOT);
});

test("a raised arm neither resizes nor shifts the body: one scale, one ground line, one body position", () => {
  const sheet = makeSheet({ columns: 4, rows: 1 }, [{}, { arm: true, dx: 35, dy: -30 }, { dx: -20 }, { arm: true }]);
  const { frames } = register(sheet, layoutOf(sheet, 4, 1, 4), { anchor: "baseline" });
  const boxes = frames.map(markerBox);
  expect(spread(boxes.map((box) => box[2] - box[0]))).toBeLessThanOrEqual(1);
  expect(new Set(frames.map(bottomOf))).toStrictEqual(new Set([cell.height - CELL_PADDING]));
  expect(spread(boxes.map((box) => box[0]))).toBeLessThanOrEqual(2);
});

test("a limb out to one side costs only its own width, and the body moves aside only as far as it needs", () => {
  const sheet = canvas(2 * SLOT, SLOT);
  for (const [column, reach] of [0, 150].entries()) {
    const centreX = column * SLOT + 150;
    drawPet(sheet, centreX, SLOT - 40);
    if (reach > 0) {
      fillRect(sheet, [centreX + 80, SLOT - 140, centreX + 90 + reach, SLOT - 100], BODY);
    }
  }
  const { frames, report } = register(sheet, layoutOf(sheet, 2, 1, 2), { anchor: "baseline" });
  const mirroredFit = (cell.width / 2 - CELL_PADDING) / (90 + 150);
  expect(report.fitScale).toBeGreaterThan(mirroredFit * 1.2);
  expect(report.bodyX).toBeLessThan(cell.width / 2);
  expect(spread(frames.map((frame) => markerBox(frame)[0]))).toBeLessThanOrEqual(2);
  for (const frame of frames) {
    const box = maskBox(visibleMask(frame));
    expect(box?.[0] ?? -1).toBeGreaterThanOrEqual(CELL_PADDING - 1);
    expect(box?.[2] ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(cell.width - CELL_PADDING + 1);
  }
});

test("a jump keeps its height, lands where it started, and is not drawn smaller in the air", () => {
  // The second sheet row is drawn 15 px lower in its cells: a model does not respect the grid.
  const lifts = [0, 20, 120, 40, 0];
  const sheet = makeSheet({ columns: 3, rows: 2 }, [{}, { lift: 20 }, { lift: 120 }, { lift: 40, dy: 15 }, { dy: 15 }]);
  const { frames, report } = register(sheet, layoutOf(sheet, 3, 2, 5), { anchor: "source" });
  const ground = cell.height - CELL_PADDING;
  const bottoms = frames.map(bottomOf);
  expect([bottoms[0], bottoms[4]]).toStrictEqual([ground, ground]);
  for (const [index, bottom] of bottoms.entries()) {
    expect(Math.abs(ground - bottom - (lifts[index] ?? 0) * report.scale)).toBeLessThanOrEqual(1.5);
  }
  expect(spread(frames.map((frame) => markerBox(frame)[2] - markerBox(frame)[0]))).toBeLessThanOrEqual(1);
});

test("a standing row ignores the vertical drift of its source poses", () => {
  const sheet = makeSheet({ columns: 3, rows: 1 }, [{ dy: -30 }, { dy: 0 }, { dy: 25 }]);
  expect(new Set(register(sheet, layoutOf(sheet, 3, 1, 3), { anchor: "baseline" }).frames.map(bottomOf)).size).toBe(1);
});

test("rows are matched to the resting row's size, and one that cannot fit is shrunk and says so", () => {
  const narrow = makeSheet({ columns: 2, rows: 1 }, [{}, {}]);
  const reference = register(narrow, layoutOf(narrow, 2, 1, 2), { anchor: "baseline", fill: 0.5 }).report;
  expect(reference.scale).toBeCloseTo(reference.fitScale * 0.5, 4);
  const target = reference.registeredSize;

  const same = makeSheet({ columns: 3, rows: 1 }, [{}, { arm: true }, {}]);
  const matched = register(same, layoutOf(same, 3, 1, 3), { anchor: "baseline", targetSize: target }).report;
  expect(matched.sizeClamped).toBe(false);
  expect(Math.abs(matched.registeredSize - target)).toBeLessThanOrEqual(target * 0.01);
  // Within two percent of the reference is the reference size.
  expect(register(narrow, layoutOf(narrow, 2, 1, 2), { anchor: "baseline", targetSize: reference.registeredSize * 1.01 }).report.sizeClamped).toBe(false);

  const wide = makeSheet({ columns: 2, rows: 1 }, [{ wide: true, arm: true }, { wide: true }]);
  const clamped = register(wide, layoutOf(wide, 2, 1, 2), { anchor: "baseline", targetSize: target * 4 }).report;
  expect(clamped.sizeClamped).toBe(true);
  expect(clamped.scale).toBeCloseTo(clamped.fitScale, 4);
});

test("each frame count gets the grid whose cells are closest to the atlas cell", () => {
  const grids = [4, 5, 6, 8].map((frames) => {
    const { preset, layout } = chooseLayout(frames, cell);
    return [preset, layout.columns, layout.rows];
  });
  expect(grids).toStrictEqual([
    ["square", 2, 2],
    ["landscape", 3, 2],
    ["landscape", 3, 2],
    ["landscape", 4, 2],
  ]);
});

test("a mirrored row flips each frame in place and keeps the frame order", () => {
  const sheet = makeSheet({ columns: 3, rows: 1 }, [{ arm: true }, {}, { wide: true }]);
  const { frames } = register(sheet, layoutOf(sheet, 3, 1, 3), { anchor: "baseline" });
  const mirrored = mirrorFrames(frames);
  expect(mirrored.map((frame, index) => Buffer.from(frame.data).equals(Buffer.from(flipRgba(frames[index] ?? frame).data)))).toStrictEqual([true, true, true]);
  expect(mirrored.map((frame, index) => Buffer.from(frame.data).equals(Buffer.from(frames[index]?.data ?? [])))).toStrictEqual([false, false, false]);
});

function runSheets(override: Partial<Record<BuddyOwnSheetRow, readonly Pose[]>> = {}): Map<BuddyOwnSheetRow, Rgba> {
  return new Map(
    BUDDY_OWN_SHEET_ROWS.map((row) => {
      const poses = override[row] ?? rowPoses(row);
      const { layout } = chooseLayout(poses.length, cell);
      return [row, makeSheet(layout, poses)];
    }),
  );
}

function canonical(): Rgba {
  const image = canvas(SLOT, SLOT);
  drawPet(image, SLOT / 2, SLOT - 40);
  return image;
}

function packed(sheets = runSheets()): Rgba {
  const outcome = packHatchRun({ canonical: canonical(), sheets, mirrored: new Set<BuddyHatchMirrorRow>() });
  if (!outcome.packed) {
    throw new Error(`the run did not pack: ${JSON.stringify(outcome.problems)}`);
  }
  return outcome.atlas;
}

function atlasCell(atlas: Rgba, row: number, column: number): Rgba {
  return cropRgba(atlas, [column * cell.width, row * cell.height, (column + 1) * cell.width, (row + 1) * cell.height]);
}

function problemsOf(atlas: Rgba): readonly string[] {
  return validateAtlas(atlas, null).map(({ row, problem }) => `${row}:${problem}`);
}

test("a run packs to the atlas the Den plays, every frame on the canonical's palette, and validates clean", { timeout: 60_000 }, () => {
  // The waving row is drawn a shade off the canonical's body grey; the lock brings it back.
  const atlas = packed(runSheets({ waving: [{ paw: 1, body: [158, 146, 152, 255] }, {}, { paw: 1 }, {}] }));
  expect([atlas.width, atlas.height]).toStrictEqual([BUDDY_OWN_SHEET_ATLAS.width, BUDDY_OWN_SHEET_ATLAS.height]);
  const colours = new Set<string>();
  for (let offset = 0; offset < atlas.data.length; offset += 4) {
    if (atlas.data[offset + 3] !== 0) {
      colours.add(Array.from(atlas.data.subarray(offset, offset + 4)).join(","));
    }
  }
  expect(colours).toStrictEqual(new Set([BODY, OUTLINE, MARKER].map((colour) => colour.join(","))));
  expect(validateAtlas(atlas, null)).toStrictEqual([]);
  // One ground line across every standing row, one scale inside each row, and rows within a few percent of each other.
  const rows = BUDDY_OWN_SHEET_ROWS.map((row, index) => BUDDY_OWN_SHEET_STATES[row].durationsMs.map((_, column) => atlasCell(atlas, index, column)));
  const standing = BUDDY_OWN_SHEET_ROWS.flatMap((row, index) => (BUDDY_OWN_SHEET_STATES[row].anchor === "baseline" ? (rows[index] ?? []) : []));
  expect(new Set(standing.map(bottomOf))).toStrictEqual(new Set([cell.height - CELL_PADDING]));
  const widths = rows.map((frames) => frames.map((frame) => markerBox(frame)[2] - markerBox(frame)[0]));
  expect(widths.map((row) => spread(row) <= 1)).toStrictEqual(rows.map(() => true));
  const all = widths.flat();
  expect(Math.max(...all) / Math.min(...all)).toBeLessThan(1.1);
});

test("validation names each defect a model makes on the row it is in", { timeout: 60_000 }, () => {
  const atlas = packed();
  const at = (row: number, column: number): Rect => [column * cell.width, row * cell.height, (column + 1) * cell.width - 1, (row + 1) * cell.height - 1];
  const clear = (image: Rgba, row: number, column: number): void => fillRect(image, at(row, column), [0, 0, 0, 0]);
  const copy = (): Rgba => cropRgba(atlas, [0, 0, atlas.width, atlas.height]);
  const idle = BUDDY_OWN_SHEET_ROWS.indexOf("idle");
  const waving = BUDDY_OWN_SHEET_ROWS.indexOf("waving");

  const copied = copy();
  clear(copied, idle, 1);
  pasteRgba(copied, atlasCell(atlas, idle, 0), cell.width, 0);
  expect(problemsOf(copied)).toContain("idle:frames-repeat");

  const slab = copy();
  clear(slab, waving, 0);
  fillRect(slab, [20, waving * cell.height + 20, 170, waving * cell.height + 190], MAGENTA);
  expect(problemsOf(slab)).toContain("waving:background-kept");

  const empty = copy();
  clear(empty, waving, 0);
  expect(problemsOf(empty)).toContain("waving:empty-frame");

  const resized = copy();
  const small = resizeRgba(atlasCell(atlas, idle, 1), Math.round(cell.width * 0.65), Math.round(cell.height * 0.65));
  clear(resized, idle, 1);
  pasteRgba(resized, small, cell.width + Math.floor((cell.width - small.width) / 2), cell.height - CELL_PADDING - small.height);
  for (let offset = 3; offset < resized.data.length; offset += 4) {
    resized.data[offset] = (resized.data[offset] ?? 0) >= 128 ? 255 : 0;
    if (resized.data[offset] === 0) {
      resized.data.fill(0, offset - 3, offset);
    }
  }
  expect(problemsOf(resized)).toContain("idle:scale-changes");

  const lifted = copy();
  const frame = atlasCell(atlas, idle, 1);
  clear(lifted, idle, 1);
  pasteRgba(lifted, cropRgba(frame, [0, 12, cell.width, cell.height]), cell.width, 0);
  expect(problemsOf(lifted)).toContain("idle:ground-drifts");

  // Positive control: the untouched sheet names none of them.
  expect(problemsOf(atlas)).toStrictEqual([]);
});

test("a state whose outline never leaves the resting still is flagged as reading as idle", { timeout: 60_000 }, () => {
  // The waiting beats were ignored: the pet only breathes, its body a few pixels wider and back.
  const breathing: readonly Pose[] = [{}, { half: 95 }, {}, { half: 95 }, {}, { half: 95 }];
  const atlas = packed(runSheets({ idle: breathing, waiting: breathing }));
  const found = problemsOf(atlas);
  expect(found).toContain("waiting:reads-as-idle");
  expect(found).not.toContain("waving:reads-as-idle");
});

test("a packed sheet that breaks what the packer guarantees is a fault, not a row problem", { timeout: 60_000 }, () => {
  const atlas = packed();
  const residue = cropRgba(atlas, [0, 0, atlas.width, atlas.height]);
  residue.data.set([255, 0, 255, 0], 0);
  expect(() => validateAtlas(residue, null)).toThrow(/colour under a transparent pixel/u);
  const stray = cropRgba(atlas, [0, 0, atlas.width, atlas.height]);
  fillRect(stray, [7 * cell.width + 10, 10, 7 * cell.width + 20, 20], BODY);
  expect(() => validateAtlas(stray, null)).toThrow(/unused cell/u);
  expect(() => packAtlas(new Map<BuddyOwnSheetRow, readonly Rgba[]>())).toThrow(/needs/u);
});

test("a sheet with no clean background keeps the run from packing and names its row", { timeout: 60_000 }, () => {
  const sheets = runSheets();
  const { layout } = chooseLayout(BUDDY_OWN_SHEET_STATES.failed.durationsMs.length, cell);
  // Drawn on grey: no alpha and no key, so the matte leaves the background in place.
  sheets.set("failed", makeSheet(layout, rowPoses("failed"), { background: [200, 200, 200, 255] }));
  const outcome = packHatchRun({ canonical: canonical(), sheets, mirrored: new Set<BuddyHatchMirrorRow>() });
  expect(outcome).toMatchObject({ packed: false, problems: [{ row: "failed", problem: "background-kept" }] });
});
