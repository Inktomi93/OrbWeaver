import type { CorpusDigestSource } from "@orb/contracts/search";
import { corpusSourceSchema } from "@orb/contracts/search";
import { z } from "zod";

export const corpusDigestSourceSchema = z.strictObject({
  source: corpusSourceSchema.options[1].strict(),
  text: z.string(),
  chatTitle: z.string().nullable(),
  scopedCharacterName: z.string().nullable(),
}) satisfies z.ZodType<CorpusDigestSource>;
