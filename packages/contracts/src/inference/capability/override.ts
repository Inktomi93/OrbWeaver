// `capabilityOverrideSchema`: the one shape for every capability statement that is not synthesized: a curated row
// (`capability/sources/curated/*.ts`) and the measured rows, and the base of a connection's `declared` block.
// Every field is partial: a higher evidence tier overrides only what it states.
//
// `match` exists because a curated cell can be a function of (id × route), not of id alone, so a model row may repeat
// per (wire, api) arm. A connection's `declared` block carries no `match` (it is that row's).
// `match.model` is a regex source string; `packages/inference/src/capability/sources/rows.ts`, which serves the curated and
// measured tiers, is the only place it is compiled, at load, so a source that does not compile fails the boot.

// Strip mode: these schemas also read stored rows, which can carry keys this release does not declare; the wire parses a strict form (`strictTwin` or a `.strict()` view).
import { isForbiddenKey } from "@orb/kit/custom-parameters";
import type { LookupText } from "@orb/kit/ids";
import { boundedJsonObjectSchema, jsonObjectSchema } from "@orb/kit/json";
import { z } from "zod";
import type { ChatApi } from "../apis.ts";
import { chatApiSchema } from "../apis.ts";
import { apiFeaturesSchema, declaredPathSchema, endpointFeaturesSchema, NATIVE_CHAT_APIS, SAMPLER_ENVELOPES, serverFeaturesSchema } from "../features.ts";
import { modelKindSchema } from "../kinds.ts";
import { modelIdSchema } from "../model-schema.ts";
import type { ProviderId } from "../provider-id.ts";
import { PROVIDER_ORIGINS, providerIdSchema } from "../provider-id.ts";
import type { ConnectionRoute, Dialect, ProviderDef } from "../provider-schema.ts";
import { connectionRouteSchema, DIALECT, routeIdentityIssues } from "../provider-schema.ts";
import { BUILTIN_PROVIDERS } from "../providers.ts";
import type { DeclaredRouteKey } from "../route-key.ts";
import { declaredRouteKeySchema, sameDeclaredRoute } from "../route-key.ts";
import type { CatalogReader, ServerDiagnostics, Wire } from "../wires.ts";
import { WIRE, WIRES } from "../wires.ts";
import { embeddingCapabilitySchema } from "./embedding.ts";
import { capabilityEvidenceSchema, ROW_DERIVATIONS } from "./facts.ts";
import type { Range } from "./generation.ts";
import { generationCapabilitySchema, SAMPLER_KNOBS, SAMPLING_RANGE_KNOBS } from "./generation.ts";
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

// Each route field of a match, keyed by itself: total, so a new route field fails `tsc` until it is named here.
const ROUTE_MATCH_KEYS = {
  provider: "provider",
  wire: "wire",
  api: "api",
  path: "path",
  nativeChat: "nativeChat",
  samplerEnvelope: "samplerEnvelope",
  origin: "origin",
} as const satisfies { readonly [Key in keyof typeof matchRouteFields]: Key };

/** Whether a row's match names the model alone and no route: what such a row states is a fact of the model, the same
 *  on every route that serves it, so a route's own list cannot widen it. */
export function matchesModelAlone(match: CapabilityOverride["match"]): boolean {
  return match !== undefined && Object.values(ROUTE_MATCH_KEYS).every((key) => match[key] === undefined);
}

const capabilityMatchSchema = z.union(
  [
    z.object({ ...matchRouteFields, model: z.string().min(1), ids: z.never().optional() }).strip(),
    z.object({ ...matchRouteFields, model: z.never().optional(), ids: z.array(modelIdSchema).min(1) }).strip(),
  ],
  { error: "a match names `model` (a regex) or `ids`, not both" },
);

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

const INVERTED_RANGE_TEXT = "the minimum is above the maximum";

/** The write door's check that every range a connection declares runs low to high: a clamp over an inverted pair sends
 *  every preset value at one end of it. The read shape stays unrefined, so a stored row never fails to open. */
function refineRangeOrder(generation: z.infer<typeof declaredGeneration>, ctx: z.RefinementCtx): void {
  const refuse = (range: Range | undefined, path: readonly (string | number)[]): void => {
    if (range !== undefined && range.min > range.max) {
      ctx.addIssue({ code: "custom", path: [...path], message: INVERTED_RANGE_TEXT });
    }
  };
  for (const knob of SAMPLING_RANGE_KNOBS) {
    refuse(generation.sampling?.[knob], ["sampling", knob]);
  }
  for (const knob of SAMPLER_KNOBS) {
    refuse(generation.samplerSpellings?.[knob]?.suggested, ["samplerSpellings", knob, "suggested"]);
  }
  refuse(generation.output?.maxTokens, ["output", "maxTokens"]);
  refuse(generation.reasoning?.budgetRange, ["reasoning", "budgetRange"]);
}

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
const declaredRouteSchema = z
  .object({
    route: declaredRouteKeySchema,
    features: apiFeaturesSchema.optional(),
    capability: declaredCapabilityPatchSchema.optional(),
    /** The extra body fields this route sends. Open by definition; the forbidden-key denylist applies on write and read. */
    extras: jsonObjectSchema.optional(),
    transport: routeBodyTransportSchema.optional(),
  })
  .strip();
export type DeclaredRoute = z.infer<typeof declaredRouteSchema>;

const declaredCapabilityPatchWriteSchema = declaredCapabilityPatchSchema.extend({ generation: declaredGeneration.superRefine(refineRangeOrder).optional() });

/** {@link declaredRouteSchema} with the bounds a connection write meets. */
export const declaredRouteWriteSchema = declaredRouteSchema.extend({ capability: declaredCapabilityPatchWriteSchema.optional() });

/** A body key as one top-level request field: a name, never a path. The preset stores a value under it, and the form
 *  addresses the value by it, so a dot or a bracket would read as a path. */
const DECLARED_PARAM_KEY_PATTERN = /^[A-Za-z_][\w-]*$/;
const MAX_DECLARED_PARAMS = 32;
export const MAX_PARAM_KEY_LENGTH = 64;
const MAX_PARAM_LABEL_LENGTH = 80;
/** A text value rides every turn's request, so one connection or preset cannot make each turn carry megabytes. */
export const MAX_PARAM_TEXT_LENGTH = 32_768;
export const MAX_SELECT_OPTION_LENGTH = 256;
export const MAX_SELECT_OPTIONS = 64;
const BODY_KEY_SHAPE_TEXT = "a body key is one name: letters, digits, `_` and `-`";
const BODY_KEY_LENGTH_TEXT = `a body key is at most ${MAX_PARAM_KEY_LENGTH} characters`;
const TEXT_VALUE_LENGTH_TEXT = `a text value is at most ${MAX_PARAM_TEXT_LENGTH} characters`;
const OPTION_LENGTH_TEXT = `an option is at most ${MAX_SELECT_OPTION_LENGTH} characters`;
const OPTION_COUNT_TEXT = `a choice holds at most ${MAX_SELECT_OPTIONS} options`;

/** Why `key` cannot be a request body key: it is one of {@link FORBIDDEN_KEYS}, a name every object already answers, so
 *  the request merge would drop it. */
export function forbiddenBodyKeyText(key: string): string {
  return `"${key}" is a name every object already has, so no request field can use it`;
}

/** Why `key` cannot be sent as one top-level request field (too long, not one name, or {@link forbiddenBodyKeyText}),
 *  or `undefined` when it can. The rule a declared parameter's key meets, for a knob's sent-as name and its spellings. */
export function bodyKeyNameIssue(key: string): string | undefined {
  if (key.length > MAX_PARAM_KEY_LENGTH) {
    return BODY_KEY_LENGTH_TEXT;
  }
  if (!DECLARED_PARAM_KEY_PATTERN.test(key)) {
    return BODY_KEY_SHAPE_TEXT;
  }
  return isForbiddenKey(key) ? forbiddenBodyKeyText(key) : undefined;
}

/** Why a connection on the hosted service `providerLabel` declares no server parameters: its server is the vendor's, not
 *  the user's, so only the fields the app sends reach it. */
export function hostedServerParamsText(providerLabel: string): string {
  return `${providerLabel} is a hosted service, so it takes no server parameters. Only your own server does`;
}

const declaredParamBase = {
  key: z
    .string()
    .trim()
    .min(1)
    .superRefine((key, ctx) => {
      const issue = bodyKeyNameIssue(key);
      if (issue !== undefined) {
        ctx.addIssue({ code: "custom", message: issue });
      }
    }),
  label: z.string().trim().min(1).max(MAX_PARAM_LABEL_LENGTH),
};

/** A bound pair is ordered, and a default sits inside whichever bounds it states. */
function boundsIssue(param: { readonly min?: number | undefined; readonly max?: number | undefined; readonly default: number }): string | undefined {
  const { min, max, default: value } = param;
  if (min !== undefined && max !== undefined && min >= max) {
    return "the minimum is not below the maximum";
  }
  if ((min !== undefined && value < min) || (max !== undefined && value > max)) {
    return "the default is outside the range";
  }
  return undefined;
}

function refineBounds(param: { readonly min?: number | undefined; readonly max?: number | undefined; readonly default: number }, ctx: z.RefinementCtx): void {
  const message = boundsIssue(param);
  if (message !== undefined) {
    ctx.addIssue({ code: "custom", path: ["default"], message });
  }
}

const selectValueSchema = z.union([z.string().min(1), z.number()]);

const selectOptionSchema = z.object({ value: selectValueSchema, label: z.string().trim().min(1).optional() }).strip();

/** A parameter a server takes that this app's vocabulary does not model: the label the preset shows, the body key it is
 *  sent under, the control its value type draws and the default a preset that states nothing sends. The connection
 *  describes the server; the preset keeps the value. The read shape: a write also meets {@link declaredParamWriteSchema}. */
export const declaredParamSchema = z.discriminatedUnion("type", [
  z
    .object({
      ...declaredParamBase,
      type: z.literal("number"),
      min: z.number().optional(),
      max: z.number().optional(),
      step: z.number().positive().optional(),
      default: z.number(),
    })
    .strip()
    .superRefine(refineBounds),
  z
    .object({
      ...declaredParamBase,
      type: z.literal("slider"),
      min: z.number(),
      max: z.number(),
      step: z.number().positive().optional(),
      default: z.number(),
    })
    .strip()
    .superRefine(refineBounds),
  z.object({ ...declaredParamBase, type: z.literal("toggle"), default: z.boolean() }).strip(),
  z
    .object({
      ...declaredParamBase,
      type: z.literal("select"),
      options: z.array(selectOptionSchema).min(1),
      default: selectValueSchema,
    })
    .strip()
    .superRefine((param, ctx) => {
      if (!param.options.some((option) => option.value === param.default)) {
        ctx.addIssue({ code: "custom", path: ["default"], message: "the default is not one of the options" });
      }
    }),
  z.object({ ...declaredParamBase, type: z.literal("text"), default: z.string() }).strip(),
]);
export type DeclaredParam = z.infer<typeof declaredParamSchema>;

/** The controls a declared parameter draws, one per value type. */
export type DeclaredParamType = DeclaredParam["type"];

/** Every control type, in the order the schema lists them, so a new variant is a new member here. */
export const DECLARED_PARAM_TYPES: readonly DeclaredParamType[] = declaredParamSchema.options.map((option) => option.shape.type.value);

/** The name two spellings of one request body field share: the request reads a server's fields as written, but a user
 *  reads `min-p`, `min_p` and `MinP` as one name, so a declared list holds only one of them and a key owner check
 *  (`modelled-knobs.ts`) compares by it. */
export function bodyKeyName(key: string): string {
  return key.toLowerCase().replaceAll(/[-_]/g, "");
}

/** Why a parameter under `key` is refused: another parameter already holds the same name under some spelling. */
export function declaredTwiceText(key: string): string {
  return `"${key}" is declared twice`;
}

/** A connection's declared parameters, each under a body key no other of them reads as its own. */
export const declaredParamsSchema = z
  .array(declaredParamSchema)
  .max(MAX_DECLARED_PARAMS)
  .superRefine((params, ctx) => {
    const seen = new Set<string>();
    params.forEach((param, index) => {
      const name = bodyKeyName(param.key);
      if (seen.has(name)) {
        ctx.addIssue({ code: "custom", path: [index, "key"], message: declaredTwiceText(param.key) });
      }
      seen.add(name);
    });
  });

interface BoundIssue {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

// The text and choice bounds a write meets: each text value rides every turn's request. The read schemas leave them out,
// so a row stored before a bound existed, or under a wider one, still reads; its next write meets the bound.
function paramBoundIssues(param: DeclaredParam): BoundIssue[] {
  switch (param.type) {
    case "number":
    case "slider":
    case "toggle":
      return [];
    case "text":
      return param.default.length > MAX_PARAM_TEXT_LENGTH ? [{ path: ["default"], message: TEXT_VALUE_LENGTH_TEXT }] : [];
    case "select": {
      const tooLong = (value: string | number | undefined): boolean => typeof value === "string" && value.length > MAX_SELECT_OPTION_LENGTH;
      return [
        ...param.options.flatMap((option, index) =>
          (["value", "label"] as const)
            .filter((field) => tooLong(option[field]))
            .map((field) => ({ path: ["options", index, field], message: OPTION_LENGTH_TEXT })),
        ),
        ...(tooLong(param.default) ? [{ path: ["default"], message: OPTION_LENGTH_TEXT }] : []),
        ...(param.options.length > MAX_SELECT_OPTIONS ? [{ path: ["options"], message: OPTION_COUNT_TEXT }] : []),
      ];
    }
    default:
      return param satisfies never;
  }
}

function addBoundIssues(issues: readonly BoundIssue[], at: readonly (string | number)[], ctx: z.RefinementCtx): void {
  for (const { path, message } of issues) {
    ctx.addIssue({ code: "custom", path: [...at, ...path], message });
  }
}

/** {@link declaredParamSchema} with the bounds a write meets: the editor's check of one parameter. */
export const declaredParamWriteSchema = declaredParamSchema.superRefine((param, ctx) => addBoundIssues(paramBoundIssues(param), [], ctx));

/** {@link declaredParamsSchema} with the bounds a write meets: what a connection create, update or draft takes. */
export const declaredParamsWriteSchema = declaredParamsSchema.superRefine((params, ctx) => {
  params.forEach((param, index) => {
    addBoundIssues(paramBoundIssues(param), [index], ctx);
  });
});

/** What a preset stores for a declared parameter: the value its control holds. */
const declaredParamValueSchema = z.union([z.number(), z.boolean(), z.string()]);
export type DeclaredParamValue = z.infer<typeof declaredParamValueSchema>;

/** A preset's stored values, by body key. Keys no declared parameter of the Chat connection names are never sent. The read
 *  shape: a preset save meets {@link declaredParamValuesWriteSchema}. */
export const declaredParamValuesSchema = z.record(z.string().min(1), declaredParamValueSchema);

/** {@link declaredParamValuesSchema} with the bounds a preset save meets on each key and each text value. */
export const declaredParamValuesWriteSchema = declaredParamValuesSchema.superRefine((values, ctx) => {
  for (const [key, value] of Object.entries(values)) {
    if (key.length > MAX_PARAM_KEY_LENGTH) {
      ctx.addIssue({ code: "custom", path: [key], message: BODY_KEY_LENGTH_TEXT });
    }
    if (typeof value === "string" && value.length > MAX_PARAM_TEXT_LENGTH) {
      ctx.addIssue({ code: "custom", path: [key], message: TEXT_VALUE_LENGTH_TEXT });
    }
  }
});

/** The value a turn sends for `param`: the stored one when it fits the control (a number clamped into the range, a select
 *  value that is still an option), else the default. A value stored under another connection's parameter of the same key
 *  and a different type never reaches the wire. */
export function declaredParamValueOf(param: DeclaredParam, stored: DeclaredParamValue | undefined): DeclaredParamValue {
  switch (param.type) {
    case "number":
    case "slider":
      return typeof stored === "number" ? Math.min(param.max ?? stored, Math.max(param.min ?? stored, stored)) : param.default;
    case "toggle":
      return typeof stored === "boolean" ? stored : param.default;
    case "select":
      return stored !== undefined && param.options.some((option) => option.value === stored) ? stored : param.default;
    case "text":
      return typeof stored === "string" ? stored : param.default;
    default:
      return param satisfies never;
  }
}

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
  "chat-completions": { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, catalogReader: "openai-models", diagnostics: "openai" },
  responses: { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, catalogReader: "openai-models", diagnostics: "openai" },
  "anthropic-messages": { wire: WIRE.anthropicMessages, dialect: undefined, catalogReader: "anthropic", diagnostics: "anthropic" },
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

/** How a connection came to read a server's row: the user picked the server type (`declared.serverType`), or detection
 *  named the server behind the URL. A pick outranks detection. */
const BEHAVED_AS_SOURCES = ["picked", "detected"] as const;

/** The built-in row a connection's resolve reads its server facts from instead of its registered row, and who chose it. */
export const behavedAsSchema = z.strictObject({ source: z.enum(BEHAVED_AS_SOURCES), providerId: providerIdSchema });
export type BehavedAs = z.infer<typeof behavedAsSchema>;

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
    /** The parameters this server takes beyond the vocabulary the app models: the preset draws one control for each and
     *  stores its value, and a turn on the connection sends it as a body field. A JSON column key, so no DDL. */
    params: declaredParamsSchema.optional(),
  })
  .strip();
export type DeclaredCapability = z.infer<typeof declaredCapabilitySchema>;

/** {@link declaredCapabilitySchema} with the bounds a connection write meets; a stored row reads through the read shape. */
export const declaredCapabilityWriteSchema = declaredCapabilitySchema.extend({
  generation: declaredCapabilityPatchWriteSchema.shape.generation,
  routes: z.array(declaredRouteWriteSchema).optional(),
  params: declaredParamsWriteSchema.optional(),
});

/** The entry a declaration states for one route, or `undefined` when it states none. */
export function declaredRouteOf(declared: DeclaredCapability | null | undefined, route: DeclaredRouteKey): DeclaredRoute | undefined {
  return declared?.routes?.find((entry) => sameDeclaredRoute(entry.route, route));
}
