// The words of the draw-your-own hatch run, in a zero-import module so a spec reads the same names it renders.

import type { BuddyHatchLockField, BuddyHatchRowProblem, BuddyOwnSheetRow } from "@orb/contracts/buddy";

export const HATCH_RUN_HEADING = "Hatch your own familiar";
export const HATCH_RUN_DESCRIPTION =
  "Your Image generation model draws one picture of your familiar, then every animation from that picture. Each picture is made on your own model and charged to it.";

// The identity lock.
export const HATCH_LOCK_HEADING = "What your familiar looks like";
export const HATCH_LOCK_DESCRIPTION =
  "Every picture repeats these four lines. Write what a stranger could check in the picture: colours, counts, what the eyes and mouth do. Describe a feeling by what it looks like, such as a downturned mouth, because a mood word gets drawn as a face.";
export const HATCH_BRIEF_FIELD = "Describe your familiar";
// Why the pictures wait: the run draws on the user's own Image generation model. The message leads the run, and its next step sits under it.
export const HATCH_IMAGE_NO_ROLE = "Drawing a familiar needs an Image generation model, and none is set.";
export const HATCH_IMAGE_BLOCKED = "Your Image generation model is set but cannot run right now.";
export const HATCH_IMAGE_NO_ROLE_NEXT = "Set one in Model roles, then come back.";
export const HATCH_IMAGE_BLOCKED_NEXT = "Fix it in Model roles, then come back.";
export const HATCH_DRAFT_ACTION = "Write the four lines for me";
/** Under the description field: the one input the button beside it works from, apart from the four lines it fills. */
export const HATCH_BRIEF_DESCRIPTION = `A few words about it. “${HATCH_DRAFT_ACTION}” turns them into the four lines below. Skip it to write the four lines yourself.`;
/** Why the draft button waits, while the description is empty. */
export const HATCH_DRAFT_NEEDS_BRIEF = "Describe your familiar above first.";
export const HATCH_DRAFT_FAILED = "Couldn't write the lines.";
export const HATCH_LOCK_FIELDS = {
  identity: "Body",
  expression: "Face",
  style: "Drawing style",
  view: "Camera",
} as const satisfies Record<BuddyHatchLockField, string>;
export const HATCH_SYMMETRIC_FIELD = "Your familiar looks the same from both sides";
export const HATCH_SYMMETRIC_HINT = "Running left is then mirrored from running right instead of drawn: one picture fewer.";
export const HATCH_START_ACTION = "Use these lines";
export const HATCH_START_FAILED = "Couldn't start the hatch.";

/** The mood words a lock line leans on, which the line should trade for something visible. */
export function hatchMoodWarning(words: readonly string[]): string {
  return `Mood words get drawn as a literal face: ${words.join(", ")}. Say what it looks like instead.`;
}

// The canonical image.
export const HATCH_CANONICAL_HEADING = "Your familiar";
export const HATCH_CANONICAL_DESCRIPTION = "Every animation is drawn from this picture. Approve it, or draw it again.";
export const HATCH_CANONICAL_DRAW = "Draw it";
export const HATCH_CANONICAL_REDRAW = "Draw it again";
export const HATCH_CANONICAL_APPROVE = "Approve";
export const HATCH_CANONICAL_APPROVED = "Approved";
export const HATCH_CANONICAL_ALT = "Your familiar, drawn from the four lines";
export const HATCH_CANONICAL_FAILED = "Couldn't draw your familiar.";
export const HATCH_REDRAW_WARNING = "Drawing it again starts the animations over.";

// The rows.
export const HATCH_ROWS_HEADING = "Animations";
export const HATCH_ROW_NAMES = {
  idle: "Resting",
  "running-right": "Running right",
  "running-left": "Running left",
  waving: "Waving",
  jumping: "Jumping",
  failed: "Upset",
  waiting: "Waiting",
  running: "Working",
  review: "Reviewing",
  sleeping: "Sleeping",
  eating: "Eating",
  sitting: "Sitting",
} as const satisfies Record<BuddyOwnSheetRow, string>;
export const HATCH_ROW_DRAW = "Draw";
export const HATCH_ROW_REDRAW = "Draw again";
export const HATCH_ROW_MIRROR = "Mirror running right";
export const HATCH_ROW_DRAWN = "Drawn";
export const HATCH_ROW_MIRRORED = "Mirrored";
export const HATCH_ROW_MISSING = "Not drawn yet";
export const HATCH_ROW_FAILED = "Couldn't draw this animation.";
export const HATCH_ROW_PROBLEMS = {
  "background-kept": "The background did not come off. Draw it again.",
  "poses-touch": "Some poses touch, so they were cut on the grid.",
  "extra-pose": "There was an extra pose; it was left out.",
  "empty-frame": "A frame came out empty. Draw it again.",
  "scale-changes": "Your familiar changes size inside this animation. Draw it again.",
  "scale-drifts": "Your familiar changes size a little inside this animation.",
  "frames-repeat": "Two frames in a row are the same picture. Draw it again.",
  "reads-as-idle": "This animation barely differs from resting.",
  shrunk: "Drawn too large, so it was shrunk to fit.",
  "lines-erased": "Lines drawn under or around your familiar were erased.",
  "key-tint": "Background colour shows inside your familiar. Draw it again.",
  "never-leaves-ground": "The jump never leaves the ground.",
  "ground-drifts": "Your familiar does not stand on one line.",
  "body-drifts": "Your familiar slides sideways.",
  "barely-moves": "This animation barely moves.",
  "loop-jumps": "The loop jumps where it starts over.",
  "size-differs": "Drawn at another size than resting.",
  "too-small": "Drawn small; it was not enlarged.",
} as const satisfies Record<BuddyHatchRowProblem, string>;

/** How many pictures the run still needs on the user's model. */
export function hatchCallsOwed(calls: number): string {
  return calls === 1 ? "1 picture left to draw on your Image generation model." : `${String(calls)} pictures left to draw on your Image generation model.`;
}

// Packing.
export const HATCH_PACK_ACTION = "Hatch";
export const HATCH_PACK_FAILED = "Couldn't put the animations together.";
export const HATCH_PACK_REFUSED = "Some animations need drawing again before your familiar can hatch.";
export const HATCH_PACKED = "Your familiar is ready. It is in your drawings.";
