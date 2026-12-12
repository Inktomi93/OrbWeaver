// The non-secret facts that defined an embedding generation's vector space when it was minted, kept on the generation so a
// later move can name what changed (the fingerprint alone is a hash). Secret-bearing members of the identity (the
// credential, transport headers, the full URL) are never recorded: an endpoint is its origin only.

import { z } from "zod";
import { ENCODER_IDENTITY_NO_API } from "./apis.ts";
import { embedLeafLabel, embedLeafReason } from "./capability/embedding.ts";

/** Each fact by name, its value spelled as text. */
export const embedSpaceFactsSchema = z.record(z.string(), z.string());
export type EmbedSpaceFacts = z.infer<typeof embedSpaceFactsSchema>;

// The connection members recorded beside the embedding leaves.
const EMBED_IDENTITY_FACT_NAMES = ["model", "provider", "api", "wire", "endpoint"] as const;
export type EmbedIdentityFact = (typeof EMBED_IDENTITY_FACT_NAMES)[number];

// The identity fact a route with no chat protocol records as `ENCODER_IDENTITY_NO_API`.
const EMBED_API_FACT = "api" satisfies EmbedIdentityFact;

// What a change of each identity fact does to a vector.
const EMBED_IDENTITY_FACTS = {
  model: { label: "model", reason: "another model answers the same input with another vector" },
  provider: { label: "provider", reason: "another provider's serving of a model can differ in precision and preprocessing" },
  api: { label: "API", reason: "another API can wrap the input differently before the encoder reads it" },
  wire: { label: "protocol", reason: "another protocol can wrap the input differently before the encoder reads it" },
  endpoint: { label: "server", reason: "another server can serve a different build of the encoder" },
} as const satisfies Record<EmbedIdentityFact, { readonly label: string; readonly reason: string }>;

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

const isEmbedIdentityFact = (fact: string): fact is EmbedIdentityFact => EMBED_IDENTITY_FACT_NAMES.includes(fact);

const UNLISTED_REASON = "it is part of the encoder's configuration";

function describeFact(fact: string): { readonly name: string; readonly reason: string } {
  if (fact.startsWith(EMBED_LEAF_FACT_PREFIX)) {
    const leaf = fact.slice(EMBED_LEAF_FACT_PREFIX.length);
    return { name: embedLeafLabel(leaf) ?? leaf, reason: embedLeafReason(leaf) ?? UNLISTED_REASON };
  }
  const identity = isEmbedIdentityFact(fact) ? EMBED_IDENTITY_FACTS[fact] : undefined;
  return identity === undefined ? { name: fact, reason: UNLISTED_REASON } : { name: identity.label, reason: identity.reason };
}

// A route with no chat protocol is recorded as the sentinel, and a generation that recorded no protocol holds no value: one
// state, so neither reads as a change to the other.
function comparable(fact: string, value: string | null): string | null {
  return fact === EMBED_API_FACT && value === ENCODER_IDENTITY_NO_API ? null : value;
}

/** The facts that differ between the earlier generation's and the proposed one's, in the proposed order then the dropped. */
export function spaceMoveOf(prior: EmbedSpaceFacts | null, next: EmbedSpaceFacts): SpaceMove {
  if (prior === null) {
    return { recorded: false, moved: [] };
  }
  const names = [...new Set([...Object.keys(next), ...Object.keys(prior)])];
  const moved = names.flatMap((fact) => {
    const before = comparable(fact, Object.hasOwn(prior, fact) ? (prior[fact] ?? null) : null);
    const after = comparable(fact, Object.hasOwn(next, fact) ? (next[fact] ?? null) : null);
    return before === after ? [] : [{ ...describeFact(fact), before, after }];
  });
  return { recorded: true, moved };
}
