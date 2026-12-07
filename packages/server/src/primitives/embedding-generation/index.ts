// Stable, non-secret identity for the concrete encoder configuration that produced a vector generation.
// This file hashes the identity. Which embedding leaves define a vector space is declared beside the leaf set, in
// `EMBED_LEAF_DEFINES_SPACE` (`packages/contracts/src/inference/capability/embedding.ts`), and read here; the canonical
// model key never enters the hashed input.
//
// Rulings this file holds (Tier-3b-Providers.md §9):
// - Of the resolved features, only the keys of `SPACE_FEATURES` join the identity, and each only for the task (`via`) whose
//   requests it shapes. Every other feature says how a request is sent, priced or diagnosed, and changing it moves no
//   vector; a row that gains one must not re-index a library. Price never joins it.
// - A generation stored before the identity narrowed was hashed over the whole features object, and one stored by the release
//   before that over the whole capability too. It stays its owner's generation: {@link storedGenerationServes} accepts its
//   old fingerprint for the same connection when every space-defining input still matches, and the caller rewrites the
//   stored fingerprint to the narrowed one, so a later feature change cannot strand it.

import type { EmbeddingTask } from "@orb/contracts/embeddings";
import type { Capability, EndpointFeatures } from "@orb/contracts/inference";
import { embedDimsOf, embedSpaceFactsOf } from "@orb/contracts/inference";
import type { EmbedGenerationId } from "@orb/kit/ids";
import { brandedId } from "@orb/kit/ids";
import { stableStringify } from "@orb/kit/stable-stringify";
import { sha256Hex } from "#primitives/content-hash";
import { NARROWING_BUILD_FEATURES, RELEASE_0_7_1_FEATURES } from "./legacy-features.ts";

export { isUnresolvableBinding } from "./binding.ts";
export { GenerationSupersededError, runUntilSettled } from "./settle.ts";

interface EmbeddingConnectionIdentity {
  readonly connectionId: unknown;
  readonly providerId: unknown;
  readonly model: string;
  readonly api: unknown;
  readonly wire: unknown;
  readonly baseUrl: unknown;
  readonly capability: Capability;
  readonly features: Readonly<Record<string, unknown>>;
  readonly extras: unknown;
  readonly transport: unknown;
}

interface SpaceFeature {
  /** The tasks whose requests the feature shapes; it joins only their generations' identity. */
  readonly via: readonly EmbeddingTask[];
  readonly reason: string;
}

/** The resolved features that define a vector space. */
const SPACE_FEATURES = {
  // vLLM's `messages` form wraps an image in an instruction and a generation prompt, the items form sends it bare, so
  // one model answers the same image with another vector. A text embed never reads it.
  imageEmbedApi: { via: ["imageEmbed"], reason: "the image request body the encoder reads" },
} as const satisfies { readonly [Key in keyof EndpointFeatures]?: SpaceFeature };

const SPACE_FEATURE_ENTRIES: readonly (readonly [string, SpaceFeature])[] = Object.entries(SPACE_FEATURES);

function spaceFeaturesOf(features: Readonly<Record<string, unknown>>, via: EmbeddingTask): Readonly<Record<string, unknown>> {
  const keys = new Set(SPACE_FEATURE_ENTRIES.filter(([, feature]) => feature.via.includes(via)).map(([key]) => key));
  return Object.fromEntries(Object.entries(features).filter(([key]) => keys.has(key)));
}

// The facts that define a vector space are the embedding leaves `EMBED_LEAF_DEFINES_SPACE` marks; this file only hashes them.
function spaceFactsOf(capability: Capability): unknown {
  if (capability.kind !== "embedding") {
    return capability;
  }
  return { kind: "embedding", embedding: embedSpaceFactsOf(capability.embedding) };
}

function connectionFingerprintOver(connection: EmbeddingConnectionIdentity, features: unknown): string {
  return sha256Hex(
    stableStringify({
      connectionId: connection.connectionId,
      providerId: connection.providerId,
      model: connection.model,
      api: connection.api,
      wire: connection.wire,
      baseUrl: connection.baseUrl,
      capability: spaceFactsOf(connection.capability),
      features,
      extras: connection.extras,
      transport: connection.transport,
    }),
  );
}

function vectorSpaceFingerprintOver(
  connection: EmbeddingConnectionIdentity,
  features: unknown,
  capability: unknown = spaceFactsOf(connection.capability),
): string {
  return sha256Hex(
    stableStringify({
      providerId: connection.providerId,
      model: connection.model,
      api: connection.api,
      wire: connection.wire,
      baseUrl: connection.baseUrl,
      capability,
      features,
      extras: connection.extras,
      transport: connection.transport,
    }),
  );
}

/** The connection's identity for generations of `via`, connection row included. */
export function connectionFingerprint(connection: EmbeddingConnectionIdentity, via: EmbeddingTask): string {
  return connectionFingerprintOver(connection, spaceFeaturesOf(connection.features, via));
}

/** Compatibility identity for vector comparison. Distinct user connection rows may serve the same
 * provider/endpoint configuration, so connectionId is deliberately excluded. */
export function vectorSpaceFingerprint(connection: EmbeddingConnectionIdentity, via: EmbeddingTask): string {
  return vectorSpaceFingerprintOver(connection, spaceFeaturesOf(connection.features, via));
}

/** A feature a user may declare on any row that a built-in row gained after the earlier identities were minted, so a stored
 *  fingerprint holds the user's value or none. `strippable` says when none is possible: the Gemini rows gained their price,
 *  which never joins the identity; the NanoGPT rows gained `embedding-items`, the body the old runtime sent an image encoder
 *  with no route, and a text embed never reads the route. Any other route for an image generation is another request body,
 *  another vector, so it must move. */
const DECLARABLE_AFTER_MINTING: readonly {
  readonly key: keyof EndpointFeatures;
  readonly strippable: (value: unknown, via: EmbeddingTask) => boolean;
}[] = [
  { key: "imageEmbedApi", strippable: (value, via) => via === "embed" || value === "embedding-items" },
  { key: "pricing", strippable: () => true },
];

interface LegacyScheme {
  /** The resolved features of each built-in provider, as the minting code folded them; see `legacy-features.ts`. */
  readonly features: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly capabilities: (capability: Capability) => readonly unknown[];
}

// The build that hashed every resolved feature beside the space facts of its capability, and the release before it, which hashed
// the whole capability, the window and batch limits and its estimate mark among them. The release marked a window it had
// guessed on the capability itself; today's mark lives beside the capability, so the guess is tried both ways.
const LEGACY_SCHEMES: readonly LegacyScheme[] = [
  { features: NARROWING_BUILD_FEATURES, capabilities: (capability) => [spaceFactsOf(capability)] },
  {
    features: RELEASE_0_7_1_FEATURES,
    capabilities: (capability) =>
      capability.kind === "embedding" ? [capability, { ...capability, embedding: { ...capability.embedding, windowEstimated: true } }] : [],
  },
];

// A scheme's features are a table of its own output, so a connection whose provider is not in it, or that states a feature the
// table does not hold beyond `DECLARABLE_AFTER_MINTING`, or sits on a detected server, matches nothing here. A feature the
// connection states that the table holds carries today's value (a server it does not probe, a spelling), and the table's own
// value is tried too. Everything else a scheme hashed is today's connection: a changed endpoint, extras, transport or
// space-defining leaf hashes to another value, so a real encoder change still moves. A key a row gains later is not in the
// table, so a row edit never reaches this code.
function legacyFeatureSets(table: Readonly<Record<string, unknown>>, connection: EmbeddingConnectionIdentity, via: EmbeddingTask): readonly unknown[] {
  const stated = Object.fromEntries(Object.entries(connection.features).filter(([key]) => key in table));
  const bases: readonly Readonly<Record<string, unknown>>[] = [table, { ...table, ...stated }];
  return DECLARABLE_AFTER_MINTING.reduce((sets, { key, strippable }) => {
    if (key in table || !(key in connection.features)) {
      return sets;
    }
    const value = connection.features[key];
    return [...sets.map((set) => ({ ...set, [key]: value })), ...(strippable(value, via) ? sets : [])];
  }, bases);
}

function legacyFingerprints(connection: EmbeddingConnectionIdentity, via: EmbeddingTask): readonly string[] {
  return LEGACY_SCHEMES.flatMap((scheme) => {
    const table = scheme.features[String(connection.providerId)];
    if (table === undefined) {
      return [];
    }
    const featureSets = legacyFeatureSets(table, connection, via);
    return scheme
      .capabilities(connection.capability)
      .flatMap((capability) => featureSets.map((features) => vectorSpaceFingerprintOver(connection, features, capability)));
  });
}

/** A stored generation's provenance, as `embed_generations` holds it. */
export interface StoredGeneration {
  readonly connectionId: unknown;
  readonly via: EmbeddingTask;
  readonly space: string;
  readonly fingerprint: string;
}

/**
 * Whether a stored generation is the one `connection` writes now, for the same owner and task.
 *
 * @returns `current` when its fingerprint is the narrowed one; `legacy` when it carries the fingerprint of the same
 * configuration from before the narrowing, which the caller rewrites to {@link vectorSpaceFingerprint}; `null` when the
 * encoder moved.
 */
export function storedGenerationServes(
  stored: StoredGeneration,
  current: { readonly connection: EmbeddingConnectionIdentity; readonly via: EmbeddingTask; readonly space: string },
): "current" | "legacy" | null {
  if (stored.connectionId !== current.connection.connectionId || stored.via !== current.via || stored.space !== current.space) {
    return null;
  }
  if (stored.fingerprint === vectorSpaceFingerprint(current.connection, current.via)) {
    return "current";
  }
  return legacyFingerprints(current.connection, current.via).includes(stored.fingerprint) ? "legacy" : null;
}

/**
 * Every fingerprint a generation of `connection`'s encoder may carry for `via`: the narrowed one, then each the identity
 * held before it narrowed. A reader that matches generations by fingerprint across owners, as a room's document scan does,
 * takes all of them, because each owner's stored fingerprint is rewritten only when that owner's own resolve runs.
 */
export function acceptedFingerprints(connection: EmbeddingConnectionIdentity, via: EmbeddingTask): readonly string[] {
  return [...new Set([vectorSpaceFingerprint(connection, via), ...legacyFingerprints(connection, via)])];
}

/** The width whose generations hash no width term, so every id minted without one stays valid. */
const LEGACY_GENERATION_DIMS = 1024;

/**
 * The generation id: the concrete encoder configuration plus the width its vectors are written at.
 *
 * @remarks The width joins the hash only when it is not {@link LEGACY_GENERATION_DIMS}. Ids minted without a
 * width term all describe 1024-wide vectors, so a 1024-wide encoder keeps its id and its stored vectors stay
 * readable with no re-index; an encoder at any other width gets its own id and indexes at that width.
 */
export function generationIdOf(params: {
  readonly ownerId: unknown;
  readonly task: EmbeddingTask;
  readonly via: EmbeddingTask;
  readonly connection: EmbeddingConnectionIdentity;
  readonly space: string;
}): EmbedGenerationId {
  const { ownerId, task, via, connection, space } = params;
  const dims = embedDimsOf(connection.capability);
  return brandedId("EmbedGenerationId").parse(
    sha256Hex(
      stableStringify({
        ownerId,
        task,
        via,
        connectionId: connection.connectionId,
        fingerprint: connectionFingerprint(connection, via),
        space,
        ...(dims === LEGACY_GENERATION_DIMS ? {} : { dims }),
      }),
    ),
  );
}
