// The Den's rooms keep their art clear of the familiar and inside the stage, and the room a familiar lives in is its
// user's pick or its single strongest stat's, with a tie at the top giving the hearth.

import { BUDDY_STAT_ROOM, BUDDY_STATS } from "@orb/contracts/buddy";
import type { BuddyDenRoom } from "@orb/contracts/settings";
import { BUDDY_DEN_ROOM_AUTO, BUDDY_DEN_ROOMS } from "@orb/contracts/settings";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { PixelSceneBox } from "@orb/ui/pixel-scene";
import {
  DEN_FIXED_SLOT_NAMES,
  DEN_FIXED_SLOTS,
  DEN_HATCH_ROOM,
  DEN_PERCH_VIEW,
  DEN_STAGE,
  denRoomFor,
  denRoomSlots,
} from "#client/features/buddy/lib/den-rooms.ts";

const LEVEL = { lore: 3, wit: 3, warmth: 3, mischief: 3, focus: 3 };

// Whether two boxes share any art pixel; touching edges do not.
const pixelBoxesOverlap = (a: PixelSceneBox, b: PixelSceneBox): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// The empty husk the hatched Den keeps in its web corner: the art of the hatch row's last frame fills the cocoon slot's
// width and its first 50 rows. The slot is taller, for the wrap that falls during the hatch; no furnishing may stand in
// the husk, because it stays in every room.
const HUSK_ROWS = 50;
const DEN_COCOON_HUSK: PixelSceneBox = { ...DEN_FIXED_SLOTS.cocoon.box, h: HUSK_ROWS };

test.each(BUDDY_DEN_ROOMS)("no prop or fixed slot in the %s shares an art pixel with the familiar, and every slot fits the stage", (room) => {
  const familiar = DEN_FIXED_SLOTS.familiar.box;
  const props = denRoomSlots(room).filter((slot) => slot.kind === "prop");
  // The positive control: the room has props to judge, and a box laid over the familiar is caught.
  expect(props.length).toBeGreaterThan(0);
  expect(pixelBoxesOverlap(familiar, { x: familiar.x + familiar.w - 1, y: familiar.y, w: 4, h: 4 })).toBe(true);
  const others = DEN_FIXED_SLOT_NAMES.filter((name) => name !== "familiar").map((name) => DEN_FIXED_SLOTS[name].box);
  expect(nonEmpty([...props.map((slot) => slot.box), ...others]).filter((box) => pixelBoxesOverlap(box, familiar))).toEqual([]);
  const outside = nonEmpty(denRoomSlots(room)).filter(({ box }) => box.x < 0 || box.y < 0 || box.x + box.w > DEN_STAGE.w || box.y + box.h > DEN_STAGE.h);
  expect(outside).toEqual([]);
});

test.each(BUDDY_DEN_ROOMS)("every furnishing of the %s keeps clear of the husk and of every fixed slot, so none is dropped", (room) => {
  // The room's own furnishings: its props, and the windows and shelf planks drawn as surfaces. The wall, the floor and the
  // rug run across the stage and stand under everything.
  const furnishings = denRoomSlots(room).filter((slot) => slot.kind === "prop" || (slot.depth !== "floor" && slot.box.w < DEN_STAGE.w));
  const fixed = [DEN_COCOON_HUSK, DEN_FIXED_SLOTS.familiar.box, DEN_FIXED_SLOTS.toy.box, DEN_FIXED_SLOTS.food.box];
  // The positive control: the room has furnishings to judge, and one laid over the husk is caught.
  expect(furnishings.length).toBeGreaterThan(0);
  expect(pixelBoxesOverlap(DEN_COCOON_HUSK, { x: DEN_COCOON_HUSK.w - 1, y: 0, w: 4, h: 4 })).toBe(true);
  expect(furnishings.filter((slot) => fixed.some((box) => pixelBoxesOverlap(slot.box, box))).map((slot) => slot.box)).toEqual([]);
});

test("the room the cocoon hatches in keeps its furnishings clear of the cocoon's whole box, where the falling wrap lands", () => {
  const cocoon = DEN_FIXED_SLOTS.cocoon.box;
  const furnishings = denRoomSlots(DEN_HATCH_ROOM).filter((slot) => slot.kind === "prop" || (slot.depth !== "floor" && slot.box.w < DEN_STAGE.w));
  // The positive control: the box reaches below the husk, so a furnishing under the husk and over the wrap is caught.
  expect(furnishings.length).toBeGreaterThan(0);
  const underHusk = { x: 0, y: DEN_COCOON_HUSK.h, w: 4, h: 4 };
  expect(pixelBoxesOverlap(DEN_COCOON_HUSK, underHusk)).toBe(false);
  expect(pixelBoxesOverlap(cocoon, underHusk)).toBe(true);
  expect(furnishings.filter((slot) => pixelBoxesOverlap(slot.box, cocoon)).map((slot) => slot.box)).toEqual([]);
});

test("the perch's view holds the familiar and the cocoon whole", () => {
  const holds = (box: { x: number; y: number; w: number; h: number }): boolean =>
    box.x >= DEN_PERCH_VIEW.x &&
    box.y >= DEN_PERCH_VIEW.y &&
    box.x + box.w <= DEN_PERCH_VIEW.x + DEN_PERCH_VIEW.w &&
    box.y + box.h <= DEN_PERCH_VIEW.y + DEN_PERCH_VIEW.h;
  expect(holds(DEN_FIXED_SLOTS.familiar.box)).toBe(true);
  expect(holds(DEN_FIXED_SLOTS.cocoon.box)).toBe(true);
  expect(holds(DEN_FIXED_SLOTS.toy.box)).toBe(false);
});

test.each(BUDDY_STATS)("a familiar whose strongest stat is %s lives in that stat's room until the user picks one", (stat) => {
  const stats = { ...LEVEL, [stat]: LEVEL[stat] + 1 };
  const expected: Record<typeof stat, BuddyDenRoom> = { lore: "library", wit: "stage", warmth: "garden", mischief: "playroom", focus: "studio" };
  expect(BUDDY_STAT_ROOM[stat]).toBe(expected[stat]);
  expect(denRoomFor(BUDDY_DEN_ROOM_AUTO, stats)).toBe(expected[stat]);
  expect(denRoomFor("hearth", stats)).toBe("hearth");
});

test("a tie at the top gives the hearth, and one point breaks it", () => {
  expect(denRoomFor(BUDDY_DEN_ROOM_AUTO, LEVEL)).toBe("hearth");
  expect(denRoomFor(BUDDY_DEN_ROOM_AUTO, { ...LEVEL, lore: 9, wit: 9 })).toBe("hearth");
  expect(denRoomFor(BUDDY_DEN_ROOM_AUTO, { ...LEVEL, lore: 9, wit: 8 })).toBe("library");
});
