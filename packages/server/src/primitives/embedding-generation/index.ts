// Stable, non-secret identity for the concrete encoder configuration that produced a vector generation.
// This file hashes the identity. Which embedding leaves define a vector space is declared beside the leaf set, in
// `EMBED_LEAF_DEFINES_SPACE` (`packages/contracts/src/inference/capability/embedding.ts`), and read here; the canonical
// model key never enters the hashed input.
//
// Rulings this file holds (Tier-3b-Providers.md §9):
// - Of the resolved features, only the keys of `SPACE_FEATURES` join the identity, and each only for the task (`via`) whose
//   requests it shapes. Every other feature says how a request is sent, priced or diagnosed, and changing it moves no
//   vector; a row that gains one must not re-index a library. Price never joins it.
// - Of the capability leaves, each joins only the tasks its role in `EMBED_LEAF_DEFINES_SPACE` names: the image item form
//   shapes an `embedding-items` image request body, so switching it moves that image library and leaves a text library and a
//   `vllm-messages` image library, which never send it, where they were.
// - A generation stored before the identity narrowed was hashed over the whole features object, and one stored by the release
//   before that over the whole capability too. It stays its owner's generation: {@link storedGenerationServes} accepts its
//   old fingerprint for the same connection when every space-defining input still matches, and the caller rewrites the
//   stored fingerprint to the narrowed one, so a later feature change cannot strand it.

import type { EmbeddingTask } from "@orb/contracts/embeddings";
import type { Capability, EmbedIdentityFact, EmbedSpaceFacts, EmbedSpaceScope, EndpointFeatures } from "@orb/contracts/inference";
import { EMBED_LEAF_FACT_PREFIX } from "@orb/contracts/inference";
import type { EmbedGenerationId } from "@orb/kit/ids";
import { brandedId } from "@orb/kit/ids";
import { stableStringify } from "@orb/kit/stable-stringify";
import { sha256Hex } from "#primitives/content-hash";
import { embedSpaceFactsOf } from "./embedding.ts";
import { NARROWING_BUILD_FEATURES, RELEASE_0_7_1_FEATURES } from "./legacy-features.ts";
import { embedDimsOf } from "./reads.ts";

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
  readonly features: Readonly<Partial<EndpointFeatures>>;
  readonly extras: unknown;
  readonly transport: unknown;
}

interface SpaceFeature {
  /** The tasks whose requests the feature shapes; it joins only their generations' identity. */
  readonly via: readonly EmbeddingTask[];
  readonly reason: string;
}

const IMAGE_ROUTE = "imageEmbedApi" satisfies keyof EndpointFeatures;

/** The resolved features that define a vector space. */
const SPACE_FEATURES = {
  // vLLM's `messages` form wraps an image in an instruction and a generation prompt, the items form sends it bare, so
  // one model answers the same image with another vector. A text embed never reads it.
  imageEmbedApi: { via: ["imageEmbed"], reason: "the image request body the encoder reads" },
} as const satisfies { readonly [Key in keyof EndpointFeatures]?: SpaceFeature };

const SPACE_FEATURE_ENTRIES: readonly (readonly [string, SpaceFeature])[] = Object.entries(SPACE_FEATURES);

function spaceFeaturesOf(features: Readonly<Partial<EndpointFeatures>>, via: EmbeddingTask): Readonly<Record<string, unknown>> {
  const keys = new Set(SPACE_FEATURE_ENTRIES.filter(([, feature]) => feature.via.includes(via)).map(([key]) => key));
  return Object.fromEntries(Object.entries(features).filter(([key]) => keys.has(key)));
}

// The facts that define a vector space are the embedding leaves `EMBED_LEAF_DEFINES_SPACE` marks for the scope; this file
// only hashes them. Without `via`, only the leaves every task's space reads: the facts the identity held before the image
// item form joined the image task's.
function spaceFactsOf(capability: Capability, scope?: EmbedSpaceScope): unknown {
  if (capability.kind !== "embedding") {
    return capability;
  }
  return { kind: "embedding", embedding: embedSpaceFactsOf(capability.embedding, scope) };
}

function scopeOf(connection: EmbeddingConnectionIdentity, via: EmbeddingTask): EmbedSpaceScope {
  return { via, imageEmbedApi: connection.features[IMAGE_ROUTE] };
}

function connectionFingerprintOver(connection: EmbeddingConnectionIdentity, features: unknown, via: EmbeddingTask): string {
  return sha256Hex(
    stableStringify({
      connectionId: connection.connectionId,
      providerId: connection.providerId,
      model: connection.model,
      api: connection.api,
      wire: connection.wire,
      baseUrl: connection.baseUrl,
      capability: spaceFactsOf(connection.capability, scopeOf(connection, via)),
      features,
      extras: connection.extras,
      transport: connection.transport,
    }),
  );
}

function vectorSpaceFingerprintOver(connection: EmbeddingConnectionIdentity, features: unknown, capability: unknown): string {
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

const endpointOrigin = (baseUrl: unknown): string | undefined => {
  if (typeof baseUrl !== "string") {
    return undefined;
  }
  return URL.canParse(baseUrl) ? new URL(baseUrl).origin : undefined;
};

/** The non-secret facts of the vector space a connection defines for `via`, as text: its model, provider, protocol and the
 *  origin of its server (never a path, userinfo, header or key), and every embedding leaf the space reads. Kept on the
 *  generation at mint so a later move can name what changed. */
export function spaceFactsRecordOf(connection: EmbeddingConnectionIdentity, via: EmbeddingTask): EmbedSpaceFacts {
  const text = (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value));
  const identity: Readonly<Record<EmbedIdentityFact, unknown>> = {
    model: connection.model,
    provider: connection.providerId,
    api: connection.api,
    wire: connection.wire,
    endpoint: endpointOrigin(connection.baseUrl),
  };
  const leaves = connection.capability.kind === "embedding" ? embedSpaceFactsOf(connection.capability.embedding, scopeOf(connection, via)) : {};
  const entries: [string, string][] = [
    ...Object.entries(identity).flatMap(([name, value]): [string, string][] => (value === undefined || value === null ? [] : [[name, text(value)]])),
    ...Object.entries(leaves).map(([leaf, value]): [string, string] => [`${EMBED_LEAF_FACT_PREFIX}${leaf}`, text(value)]),
  ];
  return Object.fromEntries(entries);
}

/** The connection's identity for generations of `via`, connection row included. */
export function connectionFingerprint(connection: EmbeddingConnectionIdentity, via: EmbeddingTask): string {
  return connectionFingerprintOver(connection, spaceFeaturesOf(connection.features, via), via);
}

/** Compatibility identity for vector comparison. Distinct user connection rows may serve the same
 * provider/endpoint configuration, so connectionId is deliberately excluded. */
export function vectorSpaceFingerprint(connection: EmbeddingConnectionIdentity, via: EmbeddingTask): string {
  return vectorSpaceFingerprintOver(connection, spaceFeaturesOf(connection.features, via), spaceFactsOf(connection.capability, scopeOf(connection, via)));
}

const PRICING = "pricing" satisfies keyof EndpointFeatures;
// The one route whose requests send the image item form: naming it reads the form in whatever the connection's route.
const FORM_ROUTE = "embedding-items";

interface LegacyScheme {
  /** The resolved features of each built-in provider, as the minting code folded them; see `legacy-features.ts`. */
  readonly features: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly capabilities: (capability: Capability) => readonly unknown[];
  /** The body the build sent an image encoder whose features state no route; `undefined` when it sent none. */
  readonly unstatedImageRoute: (capability: Capability) => EndpointFeatures["imageEmbedApi"];
}

// The build that hashed every resolved feature beside the space facts of its capability, and the release before it, which hashed
// the whole capability, the window and batch limits and its estimate mark among them. The release marked a window it had
// guessed on the capability itself; today's mark lives beside the capability, so the guess is tried both ways.
const LEGACY_SCHEMES: readonly LegacyScheme[] = [
  {
    features: NARROWING_BUILD_FEATURES,
    capabilities: (capability) => [spaceFactsOf(capability)],
    unstatedImageRoute: (capability) => (capability.kind === "embedding" && capability.embedding.imageItem !== undefined ? "embedding-items" : undefined),
  },
  {
    features: RELEASE_0_7_1_FEATURES,
    capabilities: (capability) =>
      capability.kind === "embedding" ? [capability, { ...capability, embedding: { ...capability.embedding, windowEstimated: true } }] : [],
    unstatedImageRoute: () => "vllm-messages",
  },
];

function without(features: Readonly<Record<string, unknown>>, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(features).filter(([name]) => name !== key));
}

// An image generation holds the vectors of the request body it was sent with, so a stored image route stands for today's only
// where it is the same body. The routes a stored set may have held: the connection's own, which a user's declaration or a row
// that states the same route hashed; none, where the build sent the body today's route names. A text embed never reads the
// route, so every route a build could have hashed serves it.
function storedImageRoutes(
  scheme: LegacyScheme,
  table: Readonly<Record<string, unknown>>,
  connection: EmbeddingConnectionIdentity,
  via: EmbeddingTask,
): readonly unknown[] {
  const today = connection.features[IMAGE_ROUTE];
  const unstated = scheme.unstatedImageRoute(connection.capability) === today;
  if (via === "embed") {
    return [table[IMAGE_ROUTE], today, undefined];
  }
  return unstated ? [today, undefined] : [today];
}

// A scheme's features are a table of its own output, so a connection whose provider is not in it, or that states a feature the
// table does not hold beyond the price and the image route, or sits on a detected server, matches nothing here. A feature the
// connection states that the table holds carries today's value (a server it does not probe, a spelling), and the table's own
// value is tried too. Everything else a scheme hashed is today's connection: a changed endpoint, extras, transport or
// space-defining leaf hashes to another value, so a real encoder change still moves. A key a row gains later is not in the
// table, so a row edit never reaches this code.
function legacyFeatureSets(
  scheme: LegacyScheme,
  table: Readonly<Record<string, unknown>>,
  connection: EmbeddingConnectionIdentity,
  via: EmbeddingTask,
): readonly unknown[] {
  const fixed = without(table, IMAGE_ROUTE);
  const stated = Object.fromEntries(Object.entries(connection.features).filter(([key]) => key in fixed));
  const withRoutes = [fixed, { ...fixed, ...stated }].flatMap((set) =>
    storedImageRoutes(scheme, table, connection, via).map((route) => (route === undefined ? set : { ...set, [IMAGE_ROUTE]: route })),
  );
  // The Gemini rows gained their price after the identities were minted; a user's own price was hashed, the row's never was.
  if (PRICING in table || !(PRICING in connection.features)) {
    return withRoutes;
  }
  return [...withRoutes.map((set) => ({ ...set, [PRICING]: connection.features[PRICING] })), ...withRoutes];
}

// The identity before the image item form joined the image task's space held no form, so a library it stored serves under
// whichever form the connection states now, and the caller rewrites it to the fingerprint of that form. The identity after it
// and before the form narrowed to the `embedding-items` route held the form on every route, so a library a `vllm-messages`
// connection adopted it under stays served too.
function legacyFingerprints(connection: EmbeddingConnectionIdentity, via: EmbeddingTask): readonly string[] {
  const features = spaceFeaturesOf(connection.features, via);
  const beforeImageItem = vectorSpaceFingerprintOver(connection, features, spaceFactsOf(connection.capability));
  const formOnEveryRoute = vectorSpaceFingerprintOver(connection, features, spaceFactsOf(connection.capability, { via, imageEmbedApi: FORM_ROUTE }));
  return [beforeImageItem, formOnEveryRoute, ...legacySchemeFingerprints(connection, via)];
}

function legacySchemeFingerprints(connection: EmbeddingConnectionIdentity, via: EmbeddingTask): readonly string[] {
  return LEGACY_SCHEMES.flatMap((scheme) => {
    const table = scheme.features[String(connection.providerId)];
    if (table === undefined) {
      return [];
    }
    const featureSets = legacyFeatureSets(scheme, table, connection, via);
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
export { embedDimsOf } from "./reads.ts";
