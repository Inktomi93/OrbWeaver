// The manual compaction lever's answer, the one shape the chat router's `compact` output and the server verb share.

import { z } from "zod";

/** A pass that wrote a marker carries it; a pass with nothing new reports the coverage it found and `updated: false`. */
export const compactResultSchema = z.discriminatedUnion("updated", [
  z.strictObject({ summary: z.string(), compactedAtSeq: z.int(), updated: z.literal(true) }).readonly(),
  z.strictObject({ compactedAtSeq: z.int().nullable(), updated: z.literal(false) }).readonly(),
]);
export type CompactResult = z.infer<typeof compactResultSchema>;
