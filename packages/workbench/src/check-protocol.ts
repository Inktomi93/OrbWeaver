// The checker child's seed and verdict. The verdict is parsed: the child compiles workspace text a model wrote.
// The host imports this file, so it takes the runtimes from the toolchain's contract door, which loads no TypeScript.
import { PLUGIN_AUTHOR_RUNTIMES } from "@orb/plugin-toolchain/contract";
import { z } from "zod";
import { OUTPUT_CHARS_MAX } from "./limits.ts";
import { bashSeedSchema } from "./protocol.ts";

const DIAGNOSTICS_MAX = 500;

export const checkSeedSchema = z.strictObject({ work: bashSeedSchema.shape.work, sdk: bashSeedSchema.shape.work });

export const checkVerdictSchema = z.strictObject({
  diagnostics: z.array(z.string().max(OUTPUT_CHARS_MAX)).max(DIAGNOSTICS_MAX),
  artifacts: z.array(z.enum(PLUGIN_AUTHOR_RUNTIMES)),
});
export type CheckVerdict = z.input<typeof checkVerdictSchema>;
