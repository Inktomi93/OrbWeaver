// The checker Worker's seed and verdict. The verdict is parsed: the Worker compiles workspace text a model wrote.
import { PLUGIN_AUTHOR_RUNTIMES } from "@orb/plugin-toolchain";
import { z } from "zod";
import { OUTPUT_CHARS_MAX } from "./limits.ts";
import { bashWorkerSeedSchema } from "./protocol.ts";

const DIAGNOSTICS_MAX = 500;

export const checkWorkerSeedSchema = z.strictObject({ work: bashWorkerSeedSchema.shape.work, sdk: bashWorkerSeedSchema.shape.work });

export const checkWorkerVerdictSchema = z.strictObject({
  diagnostics: z.array(z.string().max(OUTPUT_CHARS_MAX)).max(DIAGNOSTICS_MAX),
  artifacts: z.array(z.enum(PLUGIN_AUTHOR_RUNTIMES)),
});
export type CheckWorkerVerdict = z.input<typeof checkWorkerVerdictSchema>;
