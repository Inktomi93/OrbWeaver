// kit/sprite-atlas — the sprite-sheet contract and the pose table that binds a caller's poses to a pack's rows.
//
// An atlas cuts one sheet into a grid of equal cells, one named row per animation, each playing its own frame count at
// its own per-frame durations. Packs name their rows their own way (`codex-pet-v1` says `waving`, a creature pack may
// say `attack`), so a caller never names a row: it names a pose from its own tuple, and the pack's table maps every pose
// to a row. `defineSpritePack` refuses a table that names a row the atlas lacks, so a renderer never looks up a row that
// is not there, never steps past the end of a row and never reads a cell outside the sheet.

import { z } from "zod";

const positiveInt = z.int().positive();

// The document's keys are the pack's own snake_case wire spelling, so they are bracketed data keys; the parse hands the
// reader camelCase fields. Contract-specific fields a renderer does not read (`kind`, `vertical_anchor`) are dropped.
const stateSchema = z
  .object({
    name: z.string().min(1),
    row: z.int().nonnegative(),
    frames: positiveInt,
    ["durations_ms"]: z.array(positiveInt).min(1).readonly(),
  })
  .strip()
  .transform(({ durations_ms: durationsMs, ...state }) => ({ ...state, durationsMs }));

const atlasSchema = z
  .object({
    contract: z.string().min(1),
    cell: z.object({ width: positiveInt, height: positiveInt }).strip(),
    columns: positiveInt,
    rows: positiveInt,
    width: positiveInt,
    height: positiveInt,
    states: z.array(stateSchema).min(1).readonly(),
  })
  .strip()
  .superRefine((atlas, ctx) => {
    if (atlas.width !== atlas.cell.width * atlas.columns || atlas.height !== atlas.cell.height * atlas.rows) {
      ctx.addIssue({ code: "custom", message: "the sheet size is not its cell size times its columns and rows", path: ["width"] });
    }
    if (
      new Set(atlas.states.map((state) => state.name)).size !== atlas.states.length ||
      new Set(atlas.states.map((state) => state.row)).size !== atlas.states.length
    ) {
      ctx.addIssue({ code: "custom", message: "a state or a row appears twice", path: ["states"] });
    }
    for (const [index, state] of atlas.states.entries()) {
      if (state.row >= atlas.rows || state.frames > atlas.columns || state.durationsMs.length !== state.frames) {
        ctx.addIssue({ code: "custom", message: `"${state.name}" does not fit the sheet or its timings`, path: ["states", index] });
      }
    }
  });

/** One row of a parsed atlas. */
type SpriteAtlasState = z.output<typeof stateSchema>;
/** A parsed, self-consistent atlas. */
export type SpriteAtlas = z.output<typeof atlasSchema>;

/** Parse an atlas document. Throws a `ZodError` naming the first disagreement. */
export function parseSpriteAtlas(document: unknown): SpriteAtlas {
  return atlasSchema.parse(document);
}

/** A sheet, its atlas, and the row each of the caller's poses plays. Only {@link defineSpritePack} builds one. */
export interface SpritePack<Pose extends string> {
  readonly url: string;
  readonly atlas: SpriteAtlas;
  readonly rows: Readonly<Record<Pose, SpriteAtlasState>>;
}

/** Bind a pack's pose table to its parsed atlas. Throws when a pose names a row the atlas does not have. */
export function defineSpritePack<Pose extends string>(pack: {
  readonly url: string;
  readonly atlas: SpriteAtlas;
  readonly poses: Readonly<Record<Pose, string>>;
}): SpritePack<Pose> {
  const byName = new Map(pack.atlas.states.map((state) => [state.name, state]));
  const entries = Object.entries<string>(pack.poses).map(([pose, rowName]): [string, SpriteAtlasState] => {
    const state = byName.get(rowName);
    if (state === undefined) {
      throw new Error(`the pose "${pose}" names the row "${rowName}", which the ${pack.atlas.contract} atlas does not have`);
    }
    return [pose, state];
  });
  // Every key of `poses` maps to a row above, so the rebuilt record is total over `Pose`.
  return { url: pack.url, atlas: pack.atlas, rows: Object.fromEntries(entries) as Record<Pose, SpriteAtlasState> };
}
