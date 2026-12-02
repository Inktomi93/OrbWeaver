// substrate/hatch/prompts — the text of every image request in a hatch run, filled from the identity lock and each
// row's beats. Only the canonical image is drawn from text; every row is an edit with the canonical character as
// Image 1. The rules behind the wording, each from a failed run:
// - The grid is spelled out row by row, including which cells stay empty; told only "5 frames in a 3 by 2 grid", a
//   model fills the sixth cell.
// - Nothing in a request may be something the model could draw by mistake: no floor is ever named, and floors and
//   dividers are listed among the things not to draw.
// - Every frame has a beat, and the beats change the outline; small beats come back as copies of the idle pose.
// - Scale is stated as something comparable: the head and body are as wide in one pose as in another, and a jump is
//   shown by position only.
// - Faces are described by what the eyelids, pupils, brows and mouth do, never by personality.
// Derived from OpenAI's Apache-2.0 hatch-pet through the owner's hatch skill; see NOTICE in this directory.

import type { BuddyHatchLock, BuddyOwnSheetRow } from "@orb/contracts/buddy";
import { BUDDY_OWN_SHEET_ATLAS, BUDDY_OWN_SHEET_STATES } from "@orb/contracts/buddy";
import type { SheetLayout } from "./layout.ts";
import { rowLengths } from "./layout.ts";
import type { HatchKey } from "./matte.ts";
import { HATCH_KEYS } from "./matte.ts";

/** What each row's sheet shows: the motion in one sentence, one beat per frame, the rules, and the face when it is not
 *  the resting one. */
interface RowText {
  readonly action: string;
  readonly beats: readonly string[];
  readonly requirements: readonly string[];
  readonly expression?: string;
}

const RUNNING_BEATS = (side: string): readonly string[] => [
  `first stride: the leading limbs reach forward to the ${side}`,
  "weight moves onto the leading limbs",
  "the trailing limbs swing forward underneath the body",
  `second stride: the opposite limbs reach forward to the ${side}`,
  "weight moves onto those limbs",
  "the trailing limbs swing forward underneath the body",
  "the body lifts slightly between strides",
  "back to almost the same pose as frame 1",
];

const RUNNING_RULES = (side: string): readonly string[] => [
  `The head and body point toward the ${side} edge of the image in every frame.`,
  "Neighbouring frames show clearly different limb positions; the stride alternates.",
  "Movement is shown by the pose only.",
  "The stride is compact: the limbs stay close to the body instead of stretching far out to the sides, so the head and body can be drawn as large as in Image 1.",
];

/** Each row's text, keyed by the atlas's own rows so a new row fails the typecheck here. */
const HATCH_ROW_TEXT = {
  idle: {
    action: "A calm, low-distraction resting loop. The pose barely changes; only breathing, one blink and a very small head tilt.",
    beats: [
      "resting pose, eyes open, looking at the viewer",
      "the body rises very slightly as it breathes in",
      "both eyes closed in a blink, body still slightly raised",
      "eyes open again, head tilted a few degrees to one side",
      "the body lowers as it breathes out, head upright",
      "almost the same as frame 1",
    ],
    requirements: [
      "Feet or base stay planted in the same place in every frame.",
      "The frames must differ visibly from each other, but only by the small changes listed.",
      "No waving, walking, jumping, talking, working, props or large gestures.",
    ],
  },
  "running-right": {
    action: "A walk cycle travelling toward the right edge of the image. The body is turned to the right in every frame and the limbs alternate.",
    beats: RUNNING_BEATS("right"),
    requirements: RUNNING_RULES("right"),
  },
  "running-left": {
    action: "A walk cycle travelling toward the left edge of the image. The body is turned to the left in every frame and the limbs alternate.",
    beats: RUNNING_BEATS("left"),
    requirements: RUNNING_RULES("left"),
  },
  waving: {
    action: "A greeting wave with one limb while the rest of the body stays in place.",
    beats: ["resting pose, one limb starting to lift", "that limb raised beside the head", "the raised limb tilted outward", "the limb coming back down"],
    requirements: ["Only the waving limb and a small head movement change; the feet or base stay planted.", "The wave is shown by the limb position only."],
  },
  jumping: {
    action: "One jump straight up and back down, seen by a camera that does not move.",
    beats: [
      "crouched low with the legs bent, feet on the ground, the body in the lower half of its cell",
      "the legs pushing straight, feet just off the ground, the body a little higher than in frame 1",
      "the top of the jump: the whole character sits in the upper half of its cell with clear empty space under its feet, legs tucked up",
      "coming down: lower than in frame 3 but with the feet still off the ground, legs reaching downward",
      "landed with the legs bent, feet on the ground at the same height as in frame 1",
    ],
    requirements: [
      "The character is exactly the same size in all five poses. Only its height in the cell and the bend of its legs change.",
      "No perspective: the character does not come toward the viewer or move away from it.",
      "The ground is not drawn: no line, shadow, platform or dust under the feet.",
    ],
    expression: "Eyes wide open, pupils centred, mouth a small open smile.",
  },
  failed: {
    action: "A slow slump toward the ground and a small recovery, with the feet staying where they are.",
    beats: [
      "standing upright, eyes open, pupils lowered",
      "the legs bend and the body drops a little; the head tips forward",
      "the body is halfway down to the ground, legs bent outward",
      "the body rests near the ground between the bent legs; eyes closed, mouth corners turned down",
      "the same low pose held, the head tipped slightly to one side",
      "still low; eyes half open, looking down",
      "the legs straighten halfway and the body rises",
      "nearly upright again, eyes open, pupils still lowered",
    ],
    requirements: [
      "The slump is made by bending the legs and lowering the body. The head and body are drawn exactly as large in the lowest pose as in the standing pose.",
      "Feet or base stay planted in the same place.",
      "Any tear, puff or star must touch the body and stay inside its own cell.",
    ],
    expression: "Eyelids half lowered, pupils looking down, mouth a short downturned curve.",
  },
  waiting: {
    action: "Looking up at the person and tapping one front limb on the ground, waiting for an answer.",
    beats: [
      "the body leans back so the head is raised and tilted up; pupils at the top of the eyes; all limbs on the ground",
      "the same raised head; one front limb lifted off the ground to half the body's height",
      "that front limb brought down onto the ground, the body dipping slightly with the tap",
      "the front limb lifted again to half the body's height",
      "the front limb down on the ground again",
      "the head tilted about twenty degrees to one side, eyes closed in a blink, all limbs on the ground",
    ],
    requirements: [
      "Clearly different from the idle loop at a glance: the head is tilted up, the pupils sit at the top of the eyes, and one front limb is off the ground in frames 2 and 4.",
      "The other limbs and the feet or base stay planted.",
    ],
    expression: "Eyes wide open with the pupils at the top of the eyes, looking up; brows raised; mouth a small closed line.",
  },
  running: {
    action: "Busy working in place: hunched forward over the spot in front of it, with the two front limbs going up and down in turn.",
    beats: [
      "the body hunched forward and low, head lowered; the left front limb raised to head height, the right front limb down on the ground",
      "the same hunched body; the left front limb down on the ground, the right front limb raised to head height",
      "the left front limb raised to head height again, the right one down; the body a little lower than in frame 1",
      "the left front limb down, the right front limb raised to head height",
      "both front limbs raised to head height together, the head lifted slightly",
      "both front limbs down on the ground, the body at its lowest",
    ],
    requirements: [
      "Clearly different from the idle loop at a glance: the body is hunched forward, the pupils sit at the bottom of the eyes, and a front limb is raised to head height in frames 1 to 5.",
      "The character does not walk or travel: the other limbs and the feet or base stay planted.",
      "No new objects unless the character description already includes them.",
    ],
    expression:
      "Brows lowered toward the middle, eyes narrowed with the pupils at the bottom of the eyes, looking down at the front limbs; mouth pressed shut.",
  },
  review: {
    action: "Inspecting something on the ground just in front of it: leaning over it from one side, then the other, then straightening up and nodding.",
    beats: [
      "the whole body leaning forward and toward the left side of the image, head low; pupils at the bottom left of the eyes",
      "the same lean to the left; one front limb raised so that its tip touches the underside of the face",
      "the whole body leaning forward and toward the right side of the image, head low; pupils at the bottom right of the eyes",
      "back at the centre and upright, the head pulled back and raised, both eyes wide open, pupils centred",
      "upright, the head dipped forward in a nod, eyes closed",
      "upright, the head level again, eyes open, mouth a small upward curve",
    ],
    requirements: [
      "Clearly different from the idle loop at a glance: the body leans to the left in frames 1 and 2 and to the right in frame 3, and a front limb touches the face in frame 2.",
      "The feet or base stay planted.",
      "No new objects unless the character description already includes them.",
    ],
    expression: "One eye narrowed more than the other, pupils looking down; mouth a short level line.",
  },
  sleeping: {
    action: "A sleep loop lying down: the familiar settles on the ground, closes its eyes and breathes slowly, and never stands.",
    beats: [
      "lying on the ground with the limbs tucked close, eyes open and half lowered",
      "eyes fully closed, the body settled a little lower",
      "breathing in: the body rises very slightly",
      "breathing out: the body settles back",
      "the same settled sleep, one ear, tuft or tail relaxing",
      "almost the same as frame 1",
    ],
    requirements: [
      "The familiar is lying on the ground in every frame: no standing pose and no lifted head toward the viewer.",
      "The eyes are closed from frame 2 on; only the breathing, the tail and an ear or tuft move.",
      "The body is exactly as large as in Image 1: lying down changes its shape, not its scale.",
    ],
    expression: "Eyes closed into calm downward curves; mouth a small relaxed line.",
  },
  eating: {
    action: "A short meal: the familiar lowers its head to the ground, chews, swallows and lifts its head again, with no bowl or plate.",
    beats: [
      "head lowered to the ground, mouth closed, front limbs planted",
      "mouth open against the ground, a small bite taken",
      "head still low, cheeks full, one chew",
      "another chew, the head rising a little",
      "head up, eyes closed, swallowing",
      "almost the same lowered pose as frame 1",
    ],
    requirements: [
      "No food, bowl, plate, crumbs or floor is drawn: the meal is shown by the head and mouth only.",
      "The feet or base stay planted; only the head, the mouth and a small body dip change.",
      "The familiar is exactly as large as in Image 1.",
    ],
    expression: "Eyes half closed and content with the pupils lowered; mouth open in a small chew.",
  },
  sitting: {
    action: "Sitting back on its haunches: the front limbs leave the ground, the body rests on the hindquarters, and it looks around calmly.",
    beats: [
      "the hindquarters lower to the ground and the front limbs lift, chest up",
      "settled on the haunches, front limbs hanging, eyes open",
      "the head tilts a little to one side, one front limb shifted",
      "back to the settled sit of frame 1",
    ],
    requirements: [
      "The hindquarters stay on the ground in every frame, and the front limbs are off the ground.",
      "The familiar is exactly as large as in Image 1: sitting changes the pose, not the scale.",
      "No chair, cushion, floor line or shadow is drawn.",
    ],
    expression: "Eyes open and calm, pupils centred; mouth a small closed line.",
  },
} as const satisfies Readonly<Record<BuddyOwnSheetRow, RowText>>;

const PET_NAME = "the familiar";
const HEX = 16;
const HEX_DIGITS = 2;
const EXCLUSIONS = "No floor, platform, horizon, text, numbers, labels, borders, boxes, shadows, glows, motion lines, dust or loose effects.";

// The bundled pets' look, in their own words, so a hatched familiar stands beside them rather than in a second style.
const COZY_LOOK =
  "Cozy Pixel Animals pixel art: chunky whole-square pixels, a small shared palette, flat colour fills, one clean dark outline and simple two-tone shading. No anti-aliasing, gradients or soft shadows.";

// The chroma sentence carries the two things a keyed sheet needed repaired afterwards: key-coloured pockets between
// limbs painted another shade, and key-coloured light on the character.
function backgroundClause(key: HatchKey): string {
  const hex = `#${HATCH_KEYS[key].map((channel) => channel.toString(HEX).padStart(HEX_DIGITS, "0").toUpperCase()).join("")}`;
  return `Background: perfectly flat pure ${key} ${hex} everywhere that is not the pet, including every gap between limbs. No ${key} tint, reflection, glow or shadow on the pet, and no ${hex} or similar colour anywhere inside it.`;
}

/** The one request drawn from text: the canonical character, alone, on the canonical key. */
export function canonicalPrompt(lock: BuddyHatchLock, key: HatchKey): string {
  const { width, height } = BUDDY_OWN_SHEET_ATLAS.cell;
  return [
    `One clean full-body reference sprite of ${PET_NAME}, a small animated desktop pet, in a single centered pose.`,
    "",
    `Character: ${lock.identity}`,
    `Face: ${lock.expression}`,
    `Style: ${lock.style}`,
    `Look: ${COZY_LOOK}`,
    `Framing: ${lock.view}. The whole body is visible with clear empty space on every side. A compact silhouette that stays readable when shrunk to ${String(width)} by ${String(height)} pixels.`,
    backgroundClause(key),
    "No scenery, text, borders, shadows, glows, loose effects or extra objects.",
  ].join("\n");
}

function gridClause(layout: SheetLayout): string {
  let first = 1;
  const lines = rowLengths(layout).map((length, index) => {
    const frames = Array.from({ length }, (_, offset) => `frame ${String(first + offset)}`).join(", ");
    first += length;
    const empty = length < layout.columns ? " The rest of this row stays completely empty: no extra pose is drawn there." : "";
    return `Row ${String(index + 1)} of ${String(layout.rows)} from the top, left to right: ${frames}.${empty}`;
  });
  return [
    `Layout: the image is an invisible grid of ${String(layout.columns)} equal columns and ${String(layout.rows)} equal rows. One pose stands in the middle of each used cell, in reading order: left to right, then top to bottom.`,
    ...lines,
    "The grid is never drawn: no cell borders, dividing lines, boxes or panels. Each pose fills about two thirds of its cell, with clear empty space between it and its neighbours. No pose touches another pose or the edge of the image.",
  ].join("\n");
}

const SCALE_CLAUSE = {
  baseline:
    "Same scale in every pose: the head and the body are exactly as wide and as tall in the last pose as in the first, and in every pose between. A pose that crouches, slumps, leans or stretches changes its shape, never its scale; do not shrink or enlarge the character from pose to pose. In each row of the grid the lowest feet of all poses are at the same height.",
  source:
    "Same scale in every pose: the head and the body are exactly as wide and as tall in the air as on the ground. Height is shown by position only. A pose on the ground stands in the lower part of its cell with empty space above it; a pose in the air is the same-sized character moved straight up, with empty space under its feet. There is no perspective and no camera movement: never draw the character smaller for far or high, or larger for near. In each row of the grid the poses that are on the ground stand at the same height.",
} as const satisfies Readonly<Record<(typeof BUDDY_OWN_SHEET_STATES)[BuddyOwnSheetRow]["anchor"], string>>;

/** One row's sheet: an edit of Image 1, the canonical character, on the rows' key. */
export function rowPrompt(lock: BuddyHatchLock, row: BuddyOwnSheetRow, layout: SheetLayout, key: HatchKey): string {
  const text: RowText = HATCH_ROW_TEXT[row];
  return [
    `Image 1 is ${PET_NAME}, the character to draw. Copy its face, body, markings, colours, outline and style exactly.`,
    "",
    `Draw a sprite sheet of ${PET_NAME}'s "${row}" animation: exactly ${String(layout.frames)} separate poses of the same character in one image.`,
    "",
    gridClause(layout),
    "",
    `Every pose shows the same ${PET_NAME} as Image 1: ${lock.identity}`,
    `Face in this animation: ${text.expression ?? lock.expression}`,
    `Style: ${lock.style}`,
    `Look: ${COZY_LOOK}`,
    "Keep the body proportions, markings, colours, outline and drawing style identical to Image 1 in every pose.",
    "",
    SCALE_CLAUSE[BUDDY_OWN_SHEET_STATES[row].anchor],
    "",
    `Animation: ${text.action}`,
    ...text.beats.map((beat, index) => `Frame ${String(index + 1)}: ${beat}.`),
    "The poses differ from each other in the ways listed. Do not repeat one pose with small changes.",
    "",
    "Rules:",
    ...text.requirements.map((rule) => `- ${rule}`),
    "",
    backgroundClause(key),
    EXCLUSIONS,
  ].join("\n");
}
