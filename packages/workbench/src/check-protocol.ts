// The checker child's seed and verdict. The verdict is parsed: the child compiles workspace text a model wrote.
// The host imports this file, so it takes the runtimes from the toolchain's contract door, which loads no TypeScript.
import { PLUGIN_AUTHOR_RUNTIMES } from "@orb/plugin-toolchain/contract";
import { z } from "zod";
import { OUTPUT_CHARS_MAX, WORK_PATH_CHARS_MAX } from "./limits.ts";
import { bashSeedSchema } from "./protocol.ts";

const DIAGNOSTICS_MAX = 500;

export const checkSeedSchema = z.strictObject({ work: bashSeedSchema.shape.work, sdk: bashSeedSchema.shape.work });

const artifactSchema = z.strictObject({
  runtime: z.enum(PLUGIN_AUTHOR_RUNTIMES),
  /** The output's path relative to /work. */
  path: z.string().max(WORK_PATH_CHARS_MAX),
  bytes: z.custom<Uint8Array>((value) => value instanceof Uint8Array),
});

export const checkVerdictSchema = z.strictObject({
  diagnostics: z.array(z.string().max(OUTPUT_CHARS_MAX)).max(DIAGNOSTICS_MAX),
  artifacts: z.array(artifactSchema).max(PLUGIN_AUTHOR_RUNTIMES.length),
  /** Output paths, relative to /work, that a build must remove: a `ui.js` whose `ui.ts` is gone. */
  obsolete: z.array(z.string().max(WORK_PATH_CHARS_MAX)).max(PLUGIN_AUTHOR_RUNTIMES.length),
});
export type CheckVerdict = z.input<typeof checkVerdictSchema>;
