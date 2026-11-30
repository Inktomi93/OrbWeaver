// The Den's rooms as data: each room is a list of slots on one stage, drawn by `PixelScene` in its depth layers. A room
// is never a component of its own.
// - Surfaces paint theme roles through the scene's masks; props are kit illustrations, drawn as the kit drew them.
// - The fixed slots (the familiar, its toy and food, the cocoon) stand at the same box in every room, and no prop in any
//   room may share an art pixel with the familiar's box or the hatched Den's husk, nor in the hatch room with the cocoon's
//   whole box, where the wrap falls (`tests/client/features/buddy/lib/den-rooms.dom.test.ts`).
// - The room a familiar lives in is its user's pick, or its strongest stat's (`buddyDenRoomOf`), a host record.

import type { BuddyStats } from "@orb/contracts/buddy";
import { buddyDenRoomOf } from "@orb/contracts/buddy";
import type { BuddyDenRoom, UserSettings } from "@orb/contracts/settings";
import { BUDDY_DEN_ROOM_AUTO } from "@orb/contracts/settings";
import type { CozyPixelIllustration } from "@orb/ui/cozy-pixel";
import type { PixelSceneBox, PixelSceneDepth, PixelScenePaint, PixelSceneShape } from "@orb/ui/pixel-scene";

/** The Den's stage, in art pixels. */
export const DEN_STAGE = { w: 144, h: 112 } as const;
/** The narrow perch's view of the stage: the cocoon's corner and the familiar's column. */
export const DEN_PERCH_VIEW: PixelSceneBox = { x: 0, y: 0, w: 108, h: 112 };

// The wall meets the floor at this row; floor props stand with their feet a little below it.
const FLOOR_LINE = 82;

/** The slots every room keeps at the same box. The toy and the food stay empty until the familiar's toy and food
 *  interactions fill them. */
export const DEN_FIXED_SLOT_NAMES = ["familiar", "toy", "food", "cocoon"] as const;
export type DenFixedSlot = (typeof DEN_FIXED_SLOT_NAMES)[number];
export interface DenFixedSlotPlace {
  readonly depth: PixelSceneDepth;
  readonly box: PixelSceneBox;
  readonly rest: "bottom" | "top";
  readonly align: "start" | "center" | "end";
  readonly shiftX: number;
}
/** The empty husk the hatched Den keeps in its web corner: the art of the hatch row's last frame, which fills the first 44
 *  columns and 50 rows of the stage. The cocoon's slot is taller, for the wrap that falls during the hatch; no furnishing
 *  may stand in the husk, because it stays in every room. */
export const DEN_COCOON_HUSK: PixelSceneBox = { x: 0, y: 0, w: 44, h: 50 };
/** The room the sealed cocoon hangs in and hatches in. A familiar not yet hatched has no stats, so it is the room a tie
 *  of stats gives; only this room draws the falling wrap, so only its furnishings keep clear of the cocoon's whole box. */
export const DEN_HATCH_ROOM: BuddyDenRoom = "hearth";
const STANDING = { rest: "bottom", align: "center", shiftX: 0 } as const;
export const DEN_FIXED_SLOTS = {
  familiar: { depth: "floor", box: { x: 44, y: 28, w: 64, h: 82 }, ...STANDING },
  toy: { depth: "floor", box: { x: 108, y: 92, w: 18, h: 18 }, ...STANDING },
  food: { depth: "floor", box: { x: 24, y: 94, w: 18, h: 16 }, ...STANDING },
  // The cocoon hangs from the web in the stage's top corner. Its art starts a few columns into its cell, so it moves left
  // until the web meets the corner, and the box runs the cell's full height so the falling wrap is never cut.
  cocoon: { depth: "back", box: { x: 0, y: 0, w: 44, h: 64 }, rest: "top", align: "start", shiftX: -8 },
} as const satisfies Record<DenFixedSlot, DenFixedSlotPlace>;

export type DenRoomSlot =
  | { readonly kind: "surface"; readonly depth: PixelSceneDepth; readonly box: PixelSceneBox; readonly paint: PixelScenePaint }
  | {
      readonly kind: "prop";
      readonly depth: PixelSceneDepth;
      readonly box: PixelSceneBox;
      readonly art: readonly CozyPixelIllustration[];
      readonly align?: "start" | "center" | "end";
      /** Shown only while the familiar is awake, or only while it sleeps. */
      readonly shows?: "awake" | "asleep";
    };

// A two-tone grid across a whole wall reads as an image editor's transparency checkerboard; those figures are for rugs.
type DenWallShape = Exclude<PixelSceneShape, "check" | "gingham">;

interface DenRoomPlan {
  /** The wallpaper's figure. */
  readonly wall: DenWallShape;
  /** The rug's figure under the familiar. */
  readonly rug: PixelSceneShape;
  readonly slots: readonly DenRoomSlot[];
}

const surface = (depth: PixelSceneDepth, box: PixelSceneBox, paint: PixelScenePaint): DenRoomSlot => ({ kind: "surface", depth, box, paint });
const prop = (
  depth: PixelSceneDepth,
  box: PixelSceneBox,
  art: readonly CozyPixelIllustration[],
  extra: Pick<Extract<DenRoomSlot, { kind: "prop" }>, "align" | "shows"> = {},
): DenRoomSlot => ({ kind: "prop", depth, box, art, ...extra });

// A window's frame around its glass, and the width of its cross of muntins, in art pixels.
const WINDOW_FRAME = 2;
// The glass splits into this many panes each way.
const WINDOW_PANES = 2;
// A shelf plank's thickness, and the height of what stands on it.
const PLANK = 3;
const SHELF_ART = 18;

// A window of sky in a card-colored frame with a cross of muntins.
function windowAt(box: PixelSceneBox): readonly DenRoomSlot[] {
  const frame: PixelScenePaint = { shape: "solid", ground: "card" };
  const glass = { x: box.x + WINDOW_FRAME, y: box.y + WINDOW_FRAME, w: box.w - WINDOW_FRAME - WINDOW_FRAME, h: box.h - WINDOW_FRAME - WINDOW_FRAME };
  return [
    surface("back", box, frame),
    surface("back", glass, { shape: "sky", ground: "page" }),
    surface("back", { x: box.x + (box.w - WINDOW_FRAME) / WINDOW_PANES, y: glass.y, w: WINDOW_FRAME, h: glass.h }, frame),
    surface("back", { x: glass.x, y: box.y + (box.h - WINDOW_FRAME) / WINDOW_PANES, w: glass.w, h: WINDOW_FRAME }, frame),
  ];
}

// A shelf on the wall: its plank, its top edge at `y`, and the art standing on it.
function shelfAt(plank: Omit<PixelSceneBox, "h">, art: readonly CozyPixelIllustration[]): readonly DenRoomSlot[] {
  return [
    prop("mid", { x: plank.x, y: plank.y - SHELF_ART, w: plank.w, h: SHELF_ART }, art),
    surface("mid", { ...plank, h: PLANK }, { shape: "solid", ground: "accent" }),
  ];
}

const ROOMS = {
  hearth: {
    wall: "quilt",
    rug: "gingham",
    slots: [
      ...windowAt({ x: 110, y: 16, w: 30, h: 22 }),
      prop("mid", { x: 116, y: 20, w: 16, h: 14 }, ["bird"], { shows: "awake" }),
      prop("mid", { x: 46, y: 0, w: 98, h: 14 }, ["stringLights", "bunting"]),
      ...shelfAt({ x: 108, y: 58, w: 36 }, ["teapot", "candle"]),
      prop("floor", { x: 1, y: 76, w: 18, h: 20 }, ["armchair"]),
      prop("floor", { x: 124, y: 68, w: 20, h: 24 }, ["mugSteaming"]),
      prop("fore", { x: 26, y: 64, w: 14, h: 26 }, ["fxFloatHeart"], { shows: "awake" }),
    ],
  },
  library: {
    wall: "stripes",
    rug: "check",
    slots: [
      ...shelfAt({ x: 1, y: 70, w: 38 }, ["bookStack", "candle"]),
      ...shelfAt({ x: 108, y: 62, w: 36 }, ["booksRow"]),
      ...windowAt({ x: 108, y: 8, w: 32, h: 28 }),
      prop("mid", { x: 52, y: 0, w: 40, h: 18 }, ["lantern", "lantern"]),
      prop("floor", { x: 1, y: 76, w: 18, h: 20 }, ["tableLamp"]),
      prop("floor", { x: 126, y: 76, w: 18, h: 20 }, ["armchair"]),
    ],
  },
  stage: {
    wall: "stars",
    rug: "waves",
    slots: [
      prop("mid", { x: 46, y: 0, w: 98, h: 14 }, ["buntingWarm", "buntingForest"]),
      ...shelfAt({ x: 1, y: 70, w: 38 }, ["radio", "musicNote"]),
      ...shelfAt({ x: 108, y: 56, w: 36 }, ["trophy", "crown"]),
      prop("floor", { x: 1, y: 76, w: 18, h: 20 }, ["guitar"]),
      prop("fore", { x: 128, y: 62, w: 14, h: 26 }, ["fxFloatNote"], { shows: "awake" }),
    ],
  },
  garden: {
    wall: "leaves",
    rug: "flowers",
    slots: [
      prop("mid", { x: 48, y: 0, w: 18, h: 22 }, ["vineHanging"]),
      prop("mid", { x: 86, y: 0, w: 18, h: 22 }, ["vineHanging"]),
      ...windowAt({ x: 110, y: 8, w: 30, h: 26 }),
      prop("mid", { x: 116, y: 14, w: 14, h: 12 }, ["butterfly"], { shows: "awake" }),
      ...shelfAt({ x: 108, y: 56, w: 36 }, ["sprout", "cactus"]),
      prop("floor", { x: 1, y: 76, w: 18, h: 20 }, ["pottedPlant"]),
      prop("floor", { x: 126, y: 76, w: 18, h: 20 }, ["sunflower"]),
      prop("fore", { x: 0, y: 98, w: 24, h: 14 }, ["snail"]),
      prop("fore", { x: 124, y: 22, w: 20, h: 32 }, ["fxFallingLeaf"], { shows: "awake" }),
    ],
  },
  playroom: {
    wall: "polka",
    rug: "paws",
    slots: [
      prop("mid", { x: 46, y: 0, w: 98, h: 14 }, ["buntingWarm", "bunting"]),
      prop("mid", { x: 112, y: 16, w: 24, h: 18 }, ["rainbow"]),
      prop("mid", { x: 20, y: 64, w: 24, h: 20 }, ["teddy"]),
      prop("mid", { x: 112, y: 38, w: 24, h: 20 }, ["frogFriend"]),
      prop("floor", { x: 1, y: 76, w: 18, h: 20 }, ["giftBox"]),
      prop("floor", { x: 126, y: 76, w: 18, h: 20 }, ["cupcake"]),
      prop("fore", { x: 108, y: 50, w: 32, h: 32 }, ["fxStarPop"], { shows: "awake" }),
    ],
  },
  studio: {
    wall: "waves",
    rug: "stripes",
    slots: [
      prop("mid", { x: 63, y: 4, w: 18, h: 18 }, ["wallClock"]),
      ...shelfAt({ x: 1, y: 70, w: 38 }, ["palette", "paintBrush"]),
      ...shelfAt({ x: 108, y: 40, w: 36 }, ["scissors", "threadSpool"]),
      ...shelfAt({ x: 108, y: 62, w: 36 }, ["hourglass", "compass"]),
      prop("floor", { x: 1, y: 76, w: 18, h: 20 }, ["knitting"]),
      prop("floor", { x: 126, y: 76, w: 18, h: 20 }, ["chest"]),
    ],
  },
} as const satisfies Record<BuddyDenRoom, DenRoomPlan>;

/** A room's slots back to front: its wall, floor and rug first, then its own furnishings, which each room authors clear of
 *  the husk and of the fixed slots (`tests/client/features/buddy/lib/den-rooms.dom.test.ts`). */
export function denRoomSlots(room: BuddyDenRoom): readonly DenRoomSlot[] {
  const plan: DenRoomPlan = ROOMS[room];
  return [
    surface("back", { x: 0, y: 0, w: DEN_STAGE.w, h: FLOOR_LINE }, { shape: plan.wall, ground: "muted", ink: "tone" }),
    surface("back", { x: 0, y: FLOOR_LINE, w: DEN_STAGE.w, h: PLANK }, { shape: "solid", ground: "accent" }),
    surface("back", { x: 0, y: FLOOR_LINE + PLANK, w: DEN_STAGE.w, h: DEN_STAGE.h - FLOOR_LINE - PLANK }, { shape: "solid", ground: "secondary" }),
    surface("floor", { x: 32, y: 98, w: 88, h: 12 }, { shape: plan.rug, ground: "accent", ink: "primary", weight: "strong" }),
    ...plan.slots,
  ];
}

/** The room the Den draws: the user's pick, or the one the familiar's strongest stat furnishes. */
export function denRoomFor(pick: UserSettings["buddy"]["denRoom"], stats: BuddyStats): BuddyDenRoom {
  return pick === BUDDY_DEN_ROOM_AUTO ? buddyDenRoomOf(stats) : pick;
}
