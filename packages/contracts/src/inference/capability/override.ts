// `capabilityOverrideSchema` — THE ONE shape for every capability statement that is not synthesized: a
// curated row (`capability/sources/curated/*.ts`), a connection's `declared` block, a plugin's
// `capabilities: [...]` manifest entry. Three scopes, one parser, one panel. Every field is PARTIAL: a
// higher evidence tier overrides only what it states (§6.2).
//
// `match` exists because two live curated cells are functions of (id × wire-shape), not of id alone —
// `anthropicPrefill` is false on the CLI transport, `midConversationSystem` true ONLY there — so a model row
// may repeat per (wire, api) arm. A connection's `declared` block carries NO `match` (it is that row's).
// `match.model` is a regex SOURCE string; the package's shared row compiler (`capability/sources/rows.ts`, serving
// the curated AND measured tiers) is the ONLY place it is compiled — a prose fence only (no gate on the tree spells
// it).

// Strip mode: these schemas also read stored rows, which can carry keys this release does not declare; the wire parses a strict form (`strictTwin` or a `.strict()` view).
import type { LookupText } from "@orb/kit/ids";
import { boundedJsonObjectSchema, jsonObjectSchema } from "@orb/kit/json";
import { z } from "zod";
import type { ChatApi } from "../apis.ts";
import { chatApiSchema } from "../apis.ts";
import { apiFeaturesSchema, declaredPathSchema, endpointFeaturesSchema, NATIVE_CHAT_APIS, SAMPLER_ENVELOPES, serverFeaturesSchema } from "../features.ts";
import { modelKindSchema } from "../kinds.ts";
import type { ProviderId } from "../provider-id.ts";
import { PROVIDER_ORIGINS, providerIdSchema } from "../provider-id.ts";
import type { ConnectionRoute, Dialect, ProviderDef } from "../provider-schema.ts";
import { connectionRouteSchema, routeIdentityIssues } from "../provider-schema.ts";
import { BUILTIN_PROVIDERS } from "../providers.ts";
import type { DeclaredRouteKey } from "../route-key.ts";
import { declaredRouteKeySchema, sameDeclaredRoute } from "../route-key.ts";
import type { CatalogReader, ServerDiagnostics, Wire } from "../wires.ts";
import { WIRES } from "../wires.ts";
import { embeddingCapabilitySchema } from "./embedding.ts";
import { ROW_DERIVATIONS } from "./facts.ts";
import { generationCapabilitySchema } from "./generation.ts";
import { rerankCapabilitySchema } from "./rerank.ts";

const matchRouteFields = {
  provider: providerIdSchema.optional(),
  wire: z.enum(WIRES).optional(),
  api: chatApiSchema.optional(),
  /** The route's path under its server (`ProviderRoute.path`): a fact one of two same-api routes alone holds. */
  path: declaredPathSchema.optional(),
  /** The chat route the connection's folded `features.nativeChat` selects: a server's native route and its
   *  `/v1` route take different request fields (D310). */
  nativeChat: z.enum(NATIVE_CHAT_APIS).optional(),
  /** The envelope the connection's folded `features.samplerEnvelope` names: its server's own processors take samplers
   *  the stock server does not. */
  samplerEnvelope: z.enum(SAMPLER_ENVELOPES).optional(),
  /** The provider row's origin (`providerOriginOf`): an authored row matches a row written for every server of its kind. */
  origin: z.enum(PROVIDER_ORIGINS).optional(),
};

const capabilityMatchSchema = z.union(
  [
    z.object({ ...matchRouteFields, model: z.string().min(1), ids: z.never().optional() }).strip(),
    z.object({ ...matchRouteFields, model: z.never().optional(), ids: z.array(z.string().min(1)).min(1) }).strip(),
  ],
  { error: "a match names `model` (a regex) or `ids`, not both" },
);

/** A DATED, CITED provenance line: when, and where the reader can look. The tier is the folder the row lives in. */
const capabilityEvidenceSchema = z
  .object({
    dated: z.string().min(1),
    cite: z.string().min(1),
  })
  .strip();

const deepPartialGeneration = generationCapabilitySchema.partial().extend({
  reasoning: generationCapabilitySchema.shape.reasoning.partial().optional(),
  output: generationCapabilitySchema.shape.output.partial().optional(),
  context: generationCapabilitySchema.shape.context.partial().optional(),
  turns: generationCapabilitySchema.shape.turns.unwrap().partial().optional(),
  // `tools` stays WHOLE: its presence means "accepts tools[]", so a row stating a sub-fact must also state
  // `parallel` — refused at parse rather than accepted and dropped by the fold. It still MERGES field by field.
  // `null` states the absence a partial cannot: the model takes no `tools[]`, whatever a lower tier reported.
  tools: generationCapabilitySchema.shape.tools.unwrap().nullable().optional(),
  // `null` states that the route returns no token logprobs, whatever a lower tier reported.
  logprobs: generationCapabilitySchema.shape.logprobs.unwrap().nullable().optional(),
});

/** Why a model a provider's list names serves no task this app sends on that wire: it is reached only through another of
 *  the vendor's APIs, its only input is one no task sends, or the vendor retired it and answers every call with an
 *  error naming its replacement. */
export const UNLISTED_REASONS = ["api-not-on-wire", "input-no-task-sends", "retired"] as const;

/** A model every list reader leaves off the list, why, and the vendor's own words for it. */
const catalogUnlistedSchema = z.object({ reason: z.enum(UNLISTED_REASONS), cite: z.string().min(1) }).strip();
export type CatalogUnlisted = z.infer<typeof catalogUnlistedSchema>;

/** How a catalog presents the model in the picker: a readable name and one line on when to pick it, or that no picker
 *  lists it at all. */
const catalogPresentationSchema = z
  .object({
    name: z.string().min(1).optional(),
    description: z.string().min(1).optional(),
    unlisted: catalogUnlistedSchema.optional(),
  })
  .strip();

export const capabilityOverrideSchema = z
  .object({
    match: capabilityMatchSchema.optional(),
    catalog: catalogPresentationSchema.optional(),
    kind: modelKindSchema.optional(),
    generation: deepPartialGeneration.optional(),
    embedding: embeddingCapabilitySchema.partial().optional(),
    rerank: rerankCapabilitySchema.partial().optional(),
    features: endpointFeaturesSchema.optional(),
    evidence: capabilityEvidenceSchema.optional(),
    /** The derivations the row's evidence states as a rule rather than as a number: `input-limit` is a vendor that
     *  states only the pair, so the input cap is the window less the output cap. */
    derive: z.array(z.enum(ROW_DERIVATIONS)).optional(),
  })
  .strip();
export type CapabilityOverride = z.infer<typeof capabilityOverrideSchema>;
/** The AUTHORING shape (`z.input`) — what a curated row module `satisfies`, so a typo is a `tsc` error before
 *  the zod parse ever runs. */
export type CapabilityOverrideInput = z.input<typeof capabilityOverrideSchema>;

// A limit a user declares is a count of tokens. Zero, a negative or a fraction would reach the history fit as a window
// or the send as a reply cap, so the write refuses it; curated and advertised evidence keep the wider number schema.
const declaredTokenCount = z.number().int().positive();
const declaredGeneration = deepPartialGeneration.extend({
  context: deepPartialGeneration.shape.context
    .unwrap()
    .extend({ window: declaredTokenCount.optional(), maxInputTokens: declaredTokenCount.optional() })
    .optional(),
  output: deepPartialGeneration.shape.output
    .unwrap()
    .extend({ maxTokens: generationCapabilitySchema.shape.output.shape.maxTokens.extend({ max: declaredTokenCount }).optional() })
    .optional(),
});

/** The model facts a connection states: the `declared` tier's patch for each kind. A user states the number itself, so
 *  it carries no `derive`; a reranker's ONNX serving picks the files the shared in-process cache loads for every user of
 *  that model, so it is shipped curated data only and a connection that states it is refused, never silently dropped. */
const declaredCapabilityPatchSchema = z
  .object({
    generation: declaredGeneration.optional(),
    embedding: embeddingCapabilitySchema.omit({ localTextEncoding: true }).partial().strict().optional(),
    rerank: rerankCapabilitySchema.omit({ onnx: true }).partial().strict().optional(),
  })
  .strip();
export type DeclaredCapabilityPatch = z.infer<typeof declaredCapabilityPatchSchema>;

/** The request-body pair a connection applies to one route as the endpoint's final word, after its extras: fields set,
 *  then top-level keys removed. */
export const routeBodyTransportSchema = z
  .object({
    // Checked in full: the editor reads this field from pasted YAML or `key=value` text, where `.inf`, `.nan` and an
    // overflowing number decode to values the request would carry as null.
    includeBody: boundedJsonObjectSchema.optional(),
    excludeBody: z.array(z.string()).optional(),
  })
  .strip();
export type RouteBodyTransport = z.infer<typeof routeBodyTransportSchema>;

/** What a connection states for ONE route of its row: how that endpoint spells a request (its api features, its price
 *  among them), the model facts that hold on it alone, and the body it sends there. The fold reads an entry above the
 *  row's route and above the connection-wide model facts, for the route its key names and no other. */
export const declaredRouteSchema = z
  .object({
    route: declaredRouteKeySchema,
    features: apiFeaturesSchema.optional(),
    capability: declaredCapabilityPatchSchema.optional(),
    /** The extra body fields this route sends. Open by definition; the belt denylist applies on write and read. */
    extras: jsonObjectSchema.optional(),
    transport: routeBodyTransportSchema.optional(),
  })
  .strip();
export type DeclaredRoute = z.infer<typeof declaredRouteSchema>;

/** A protocol a connection may state its own server answers: the wire that speaks it, the transport package on that wire,
 *  and the model list and diagnostics of a server that answers it first. `null`: the api is no protocol a user's server is declared
 *  to answer (a vendor SDK, a vendor's own API), so a connection's own route on it is refused. */
export interface DeclaredProtocol {
  readonly wire: Wire;
  readonly dialect: Dialect | undefined;
  readonly catalogReader: CatalogReader;
  readonly diagnostics: ServerDiagnostics;
}

export const DECLARED_PROTOCOLS = {
  "chat-completions": { wire: "openai-compat", dialect: "openai-compatible", catalogReader: "openai-models", diagnostics: "openai" },
  responses: { wire: "openai-compat", dialect: "openai-compatible", catalogReader: "openai-models", diagnostics: "openai" },
  "anthropic-messages": { wire: "anthropic-messages", dialect: undefined, catalogReader: "anthropic", diagnostics: "anthropic" },
  "agent-sdk": null,
  "google-generative-ai": null,
} as const satisfies Readonly<Record<ChatApi, DeclaredProtocol | null>>;

/** An api a connection's own route may answer: a {@link DECLARED_PROTOCOLS} member that is not `null`. */
export type DeclarableApi = { [Api in ChatApi]: (typeof DECLARED_PROTOCOLS)[Api] extends null ? never : Api }[ChatApi];

function isDeclarableApi(api: ChatApi): api is DeclarableApi {
  return DECLARED_PROTOCOLS[api] !== null;
}

/** The protocols a connection's own route may answer, in {@link DECLARED_PROTOCOLS} order. */
export const DECLARABLE_APIS: readonly DeclarableApi[] = chatApiSchema.options.filter(isDeclarableApi);

/** Why a connection's own route list is refused: an api that is not one of {@link DECLARED_PROTOCOLS} on its wire, a route
 *  that answers none, or two routes that are one endpoint. */
function ownRouteIssues(routes: readonly ConnectionRoute[]): { readonly path: string[]; readonly message: string }[] {
  const protocolIssues = routes.flatMap((route, index) => [
    ...(route.apis.length === 0 ? [{ path: [String(index), "apis"], message: "a server's own route answers a protocol" }] : []),
    ...route.apis
      .filter((api) => DECLARED_PROTOCOLS[api]?.wire !== route.wire)
      .map((api) => ({ path: [String(index), "apis"], message: `"${api}" on the "${route.wire}" wire is not a protocol a server can be declared to answer` })),
  ]);
  // The row check keys its path under the row's `routes`; here the list is the field itself.
  return [...protocolIssues, ...routeIdentityIssues(routes).map((issue) => ({ ...issue, path: issue.path.slice(1) }))];
}

/** A connection's own route list: the protocols its server answers, which replace its row's routes. */
const ownRoutesSchema = z
  .array(connectionRouteSchema)
  .min(1)
  .superRefine((routes, ctx) => {
    for (const issue of ownRouteIssues(routes)) {
      ctx.addIssue({ code: "custom", ...issue });
    }
  });

/** The built-in rows a connection may say run behind its URL: the local servers detection names, and the OpenAI-compatible
 *  basics. */
export const SERVER_TYPE_ROWS: readonly ProviderDef[] = BUILTIN_PROVIDERS.filter((row) => row.auth === "endpoint");

/** The server-type row `id` names, or `undefined` for an id no connection may pick. */
export function serverTypeRowOf(id: LookupText<ProviderId>): ProviderDef | undefined {
  return SERVER_TYPE_ROWS.find((row) => row.id === id);
}

/** The routes of `row` a connection can state as its own server's: each route's declarable protocols, without its
 *  api-level block, which the row the connection borrows from still supplies through the feature fold. */
export function borrowedRoutes(row: Pick<ProviderDef, "routes">): ConnectionRoute[] {
  return row.routes.flatMap(({ features: _rowFeatures, ...route }) => {
    const apis = route.apis.filter((api) => DECLARED_PROTOCOLS[api]?.wire === route.wire);
    return apis.length === 0 ? [] : [{ ...route, apis }];
  });
}

/** `provider` as a connection's resolve reads it: its own server's routes in place of the row's where the connection
 *  states them. The model list and the diagnostics follow the leading one, since the row's statements describe the row's
 *  routes: a server answering Messages first lists and probes as Anthropic's does. */
export function withOwnRoutes(provider: ProviderDef, declared: Pick<DeclaredCapability, "ownRoutes"> | null | undefined): ProviderDef {
  const own = declared?.ownRoutes;
  const leading = own?.[0]?.apis[0];
  const protocol = leading === undefined ? null : DECLARED_PROTOCOLS[leading];
  // The write gate admits own routes on an endpoint row only; this read holds the same line, so a hosted row's routes and
  // fixed URL never take a connection's statement whatever reached the store.
  if (own === undefined || protocol === null || provider.auth !== "endpoint") {
    return provider;
  }
  return { ...provider, routes: own, features: { ...provider.features, catalogReader: protocol.catalogReader, diagnostics: protocol.diagnostics } };
}

/** A connection's `declared` block: the model's kind and facts on every route, the server-level features, and one entry
 *  per route it states something for. No `match` (it is that row's), no `evidence` (it IS the `declared` tier) and no
 *  `catalog` (a row is not a catalog entry). An entry's key is unique within the block; the write verb refuses a
 *  second entry for one key, because the fold would read only the first. */
export const declaredCapabilitySchema = declaredCapabilityPatchSchema
  .extend({
    kind: modelKindSchema.optional(),
    server: serverFeaturesSchema.optional(),
    routes: z.array(declaredRouteSchema).optional(),
    /** The protocols the connection's own server answers, in preference order; absent, the row's routes. */
    ownRoutes: ownRoutesSchema.optional(),
    /** The built-in endpoint row the user says runs behind the URL: its features and routes are borrowed, and the
     *  choice outranks what detection names. */
    serverType: providerIdSchema.optional(),
  })
  .strip();
export type DeclaredCapability = z.infer<typeof declaredCapabilitySchema>;

/** The entry a declaration states for one route, or `undefined` when it states none. */
export function declaredRouteOf(declared: DeclaredCapability | null | undefined, route: DeclaredRouteKey): DeclaredRoute | undefined {
  return declared?.routes?.find((entry) => sameDeclaredRoute(entry.route, route));
}
