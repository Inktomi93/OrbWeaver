// The non-secret facts that defined an embedding generation's vector space when it was minted, kept on the generation so a
// later move can name what changed (the fingerprint alone is a hash). Secret-bearing members of the identity (the
// credential, transport headers, the full URL) are never recorded: an endpoint is its origin only.

import { z } from "zod";

/** Each fact by name, its value spelled as text. */
export const embedSpaceFactsSchema = z.record(z.string(), z.string());
export type EmbedSpaceFacts = z.infer<typeof embedSpaceFactsSchema>;

// The connection members recorded beside the embedding leaves.
export const EMBED_IDENTITY_FACT_NAMES = ["model", "provider", "api", "wire", "endpoint"] as const;
export type EmbedIdentityFact = (typeof EMBED_IDENTITY_FACT_NAMES)[number];

/** The prefix an embedding leaf's fact name carries, so it cannot collide with an identity member. */
export const EMBED_LEAF_FACT_PREFIX = "embedding.";

/** One fact that differs between the generation a library sits on and the one a change would move it to. */
const movedSpaceFactSchema = z.strictObject({
  name: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
  reason: z.string(),
});
export type MovedSpaceFact = z.infer<typeof movedSpaceFactSchema>;

/** What a move changes: `recorded` is false when the earlier generation stored no facts (one minted before they were kept),
 *  so nothing can be compared and nothing is named. */
export const spaceMoveSchema = z.discriminatedUnion("recorded", [
  z.strictObject({ recorded: z.literal(false), moved: z.tuple([]) }),
  z.strictObject({ recorded: z.literal(true), moved: z.array(movedSpaceFactSchema) }),
]);
export type SpaceMove = z.infer<typeof spaceMoveSchema>;
