import type { EmbedIdentityFact, EmbedSpaceFacts, SpaceMove } from "@orb/contracts/inference";
import { EMBED_IDENTITY_FACT_NAMES, EMBED_LEAF_FACT_PREFIX, ENCODER_IDENTITY_NO_API, embedLeafLabel, embedLeafReason } from "@orb/contracts/inference";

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
