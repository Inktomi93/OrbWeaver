import { z } from "zod";

// A line added above the planned call after the plan was keyed.
export const kept = z.object({ a: z.string() });
export const closed = z.strictObject({ b: z.string() });
