// What the author's bound Utility model would do with a draft schema: the structured planner's own answer for that
// connection, in the author's words. Server-computed (only the server holds the bound connection); the editor
// renders it beside the hosted accounting in `schema-advisory.ts`.

import { z } from "zod";

// How a fitting schema rides: held to the shape as the model writes (`native`), or filled in through a tool call
//  whose answer is checked when it comes back (`tool`).
const REFINERY_SCHEMA_CARRIERS = ["native", "tool"] as const;

export const refinerySchemaPlanSchema = z.discriminatedUnion("outcome", [
  z.strictObject({ outcome: z.literal("unbound") }),
  // Refinery runs are background work, which the bound connection does not allow.
  z.strictObject({ outcome: z.literal("background-refused"), model: z.string() }),
  z.strictObject({ outcome: z.literal("sends"), model: z.string(), carrier: z.enum(REFINERY_SCHEMA_CARRIERS) }),
  z.strictObject({ outcome: z.literal("refused"), model: z.string(), reasons: z.array(z.string()) }),
  // The model has no way to return a structured answer at all, whatever the schema.
  z.strictObject({ outcome: z.literal("no-structured"), model: z.string() }),
]);
export type RefinerySchemaPlan = z.infer<typeof refinerySchemaPlanSchema>;
