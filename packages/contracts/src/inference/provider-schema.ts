// The provider-row schema, split from the registry (`providers.ts`) so the shipped row module can `satisfies` the input
// shape without importing the registry that parses it (no cycle). `providers.ts` holds the doctrine: rows are data, the
// id is half the credential AAD, plugin ids are namespaced.
//
// A row is a server, and its `routes` are the protocols that server speaks. The authored flat spelling (one `wire`,
// `dialect`, `apis`, `serves` and a combined `features` block) is accepted and transforms to one route, so every shipped
// row and every installed plugin manifest parses unchanged. The canonical shape exposes `routes` only, and the feature
// leaves split in two: the server-level block stays on the row (one copy per server, because it also sets the catalog
// mirror key) and the api-level block rides each route.

// Strip mode: these schemas also read imported files and stored rows, which can carry keys this release does not declare; the wire parses a strict form (`strictTwin` or a `.strict()` view).
import { isPlainObject } from "@orb/kit/guards";
import type { MemberMap } from "@orb/kit/strings";
import { z } from "zod";
import type { ChatApi } from "./apis.ts";
import { CHAT_APIS } from "./apis.ts";
import type { ApiFeatures, DeclaredPath, EndpointFeatures, ServerFeatures } from "./features.ts";
import { apiFeaturesSchema, declaredPathSchema, endpointFeaturesSchema, serverFeaturesSchema } from "./features.ts";
import { providerIdSchema } from "./provider-id.ts";
import type { Task } from "./tasks.ts";
import { RETIRED_TASKS, taskSchema } from "./tasks.ts";
import type { Wire } from "./wires.ts";
import { CATALOG_READER_DEFS, WIRE_DEFS, WIRES } from "./wires.ts";

/** WHICH TRANSPORT PACKAGE speaks the `openai-compat` wire — nothing else. A server's quirks are `features`.
 *  `openai` builds the route with `@ai-sdk/openai`'s own models, which type the fields the compatible package does
 *  not (the prompt-cache controls, a service tier, a logit bias); `openai-compatible` is the permissive body every
 *  other OpenAI-shaped server takes; `openrouter` is the compatible package with OpenRouter's router frames and headers. */
export const DIALECTS = ["openai", "openai-compatible", "openrouter"] as const;
export type Dialect = (typeof DIALECTS)[number];
/** Each dialect by name, the one spelling a site outside this file imports (`orb/vocabulary-literal`). */
export const DIALECT = { openai: "openai", openaiCompatible: "openai-compatible", openrouter: "openrouter" } as const satisfies MemberMap<Dialect>;

/** How a row authenticates. `endpoint` = a base URL + an OPTIONAL bearer (vLLM `--api-key`, LM Studio, a
 *  proxied Ollama); `oauthToken` = a pasted `claude setup-token`; `none` = in-process. */
export const PROVIDER_AUTHS = ["apiKey", "oauthToken", "endpoint", "none"] as const;
export type ProviderAuth = (typeof PROVIDER_AUTHS)[number];

/** The sign-ins the agent-sdk wire's child can carry: the subscription's pasted token or an Anthropic API key (D372).
 *  The row's `auth` chooses one; the child is never told which by the secret's shape. */
export const AGENT_SDK_AUTHS = ["oauthToken", "apiKey"] as const satisfies readonly ProviderAuth[];
export type AgentSdkAuth = (typeof AGENT_SDK_AUTHS)[number];

export function isAgentSdkAuth(auth: ProviderAuth): auth is AgentSdkAuth {
  return AGENT_SDK_AUTHS.some((member) => member === auth);
}

/** Where a row's model list comes from. `url` = `GET <baseUrl>/v1/models` (the provider's fixed URL for a
 *  hosted row, the CONNECTION's for an endpoint row) with the typed-id fallback when it fails or lists
 *  nothing; `builtin` = the in-process runtime's bundled list. There is no "user types an id" strategy —
 *  typing is `url`'s fallback and the pane says so. */
export const CATALOG_STRATEGIES = ["url", "builtin"] as const;
export type CatalogStrategy = (typeof CATALOG_STRATEGIES)[number];

interface RowIssue {
  readonly path: string[];
  readonly message: string;
}

interface RawRoute {
  readonly wire: Wire;
  readonly dialect?: Dialect | undefined;
  readonly apis: readonly ChatApi[];
  readonly serves?: readonly Task[] | undefined;
  readonly path?: DeclaredPath | undefined;
}

/** `apis` ⊆ the wire's apis, `serves` ⊆ the wire's ceiling. */
function wireIssues(route: RawRoute): RowIssue[] {
  const wire = WIRE_DEFS[route.wire];
  return [
    ...route.apis
      .filter((api) => !wire.apis.includes(api))
      .map((api) => ({ path: ["apis"], message: `api "${api}" is not spoken by the "${route.wire}" wire` })),
    ...(route.serves ?? [])
      .filter((task) => !wire.serves.includes(task))
      .map((task) => ({ path: ["serves"], message: `task "${task}" is not served by the "${route.wire}" wire` })),
  ];
}

/** A dialect names a transport package on the wires that take one (`WIRE_DEFS[wire].takesDialect`) and exists nowhere else. */
function dialectIssues(route: RawRoute): RowIssue[] {
  const takesDialect = WIRE_DEFS[route.wire].takesDialect;
  if (takesDialect && route.dialect === undefined) {
    return [{ path: ["dialect"], message: `a route on the "${route.wire}" wire names its transport package` }];
  }
  if (!takesDialect && route.dialect !== undefined) {
    const owners = WIRES.filter((wire) => WIRE_DEFS[wire].takesDialect).join(", ");
    return [{ path: ["dialect"], message: `dialect is a concern of the ${owners} wire; the "${route.wire}" wire has one converter` }];
  }
  return [];
}

/** Two routes of one row are one endpoint when they share a wire, an api and a path: a pin or a route-scoped fact could
 *  not tell them apart. Same-api routes on different paths are distinct endpoints (a server's `/beta` variant). */
export function routeIdentityIssues(routes: readonly RawRoute[]): RowIssue[] {
  const seen = new Set<string>();
  const issues: RowIssue[] = [];
  routes.forEach((route, index) => {
    for (const api of route.apis.length === 0 ? [null] : route.apis) {
      const key = JSON.stringify([route.wire, api, route.path ?? null]);
      if (seen.has(key)) {
        issues.push({ path: ["routes", String(index)], message: `two routes speak "${api ?? route.wire}" on the same path` });
      }
      seen.add(key);
    }
  });
  return issues;
}

/** A row whose routes' wires imply two model lists names the one its facts read. */
function catalogReaderIssues(row: { readonly features?: ServerFeatures | undefined; readonly routes: readonly RawRoute[] }): RowIssue[] {
  if (row.features?.catalogReader !== undefined) {
    return [];
  }
  const readers = new Set(row.routes.map((route) => WIRE_DEFS[route.wire].catalogReader).filter((reader) => CATALOG_READER_DEFS[reader].namesList));
  return readers.size > 1
    ? [{ path: ["features", "catalogReader"], message: `the routes publish ${[...readers].join(" and ")} lists; name the one to read` }]
    : [];
}

/** An endpoint row takes its URL from the connection; a hosted HTTP row carries its fixed URL; the agent-sdk
 *  wire is a SUBPROCESS, not an HTTP host — its `oauthToken` row has no base URL (the runtime dials Anthropic
 *  itself), so the hosted rule is keyed on the wire's runtime. */
function baseUrlIssues(row: { readonly auth: ProviderAuth; readonly baseUrl?: string | undefined; readonly routes: readonly RawRoute[] }): RowIssue[] {
  if (row.auth === "endpoint" && row.baseUrl !== undefined) {
    return [{ path: ["baseUrl"], message: "an endpoint row takes its base URL from the connection" }];
  }
  const subprocess = row.routes.find((route) => WIRE_DEFS[route.wire].runtime === "subprocess");
  if (subprocess !== undefined) {
    return row.baseUrl === undefined ? [] : [{ path: ["baseUrl"], message: `the ${subprocess.wire} wire is a subprocess and carries no base URL` }];
  }
  if (row.auth !== "endpoint" && row.auth !== "none" && row.baseUrl === undefined) {
    return [{ path: ["baseUrl"], message: "a hosted row carries its fixed base URL" }];
  }
  return [];
}

/** The fields of ONE route: a protocol the server speaks, its dialect when the wire is `openai-compat`, the apis it
 *  answers on that wire and the api-level quirks of its request body and stream. Both route schemas are built from it. */
const routeShape = {
  wire: z.enum(WIRES),
  dialect: z.enum(DIALECTS).optional(),
  /** ⊆ `WIRE_DEFS[wire].apis`, checked on the parsed route. */
  apis: z.array(z.enum(CHAT_APIS)),
  /** ⊆ `WIRE_DEFS[wire].serves`, checked on the parsed route; ABSENT ⇒ the whole wire set. Hosted rows narrow it (OpenAI
   *  has no `/rerank`) and never widen the wire. */
  serves: z.array(taskSchema).optional(),
  /** The path this route's protocol hangs off, resolved against the base URL's ORIGIN (DeepSeek's `/beta` and
   *  `/anthropic`); ABSENT ⇒ the base URL as stated. Part of the route's key: two routes of one api differ by it. */
  path: declaredPathSchema.optional(),
  /** The api-level block: how THIS route spells its request body and stream. */
  features: apiFeaturesSchema.optional(),
};

/** The authored spelling of one route. Strip mode, because this schema also reads rows stored by an older release: a
 *  key that is not this block's own is dropped here, never refused. */
const providerRouteInputSchema = z.object(routeShape).strip();

const providerRouteSchema = z
  .object(routeShape)
  .strip()
  .superRefine((route, ctx) => {
    for (const issue of [...wireIssues(route), ...dialectIssues(route)]) {
      ctx.addIssue({ code: "custom", ...issue });
    }
  });
export type ProviderRoute = z.infer<typeof providerRouteSchema>;

/** A route a connection states for its own server: a row route without the api-level block, which the connection states
 *  per route in `declared.routes`. The row's wire and dialect rules hold, and a stored route that names a task since
 *  retired reads without it, as a stored row does. */
export const connectionRouteSchema = z.preprocess(
  withoutRetiredRouteServes,
  z
    .object({ wire: routeShape.wire, dialect: routeShape.dialect, apis: routeShape.apis, serves: routeShape.serves, path: routeShape.path })
    .strip()
    .superRefine((route, ctx) => {
      for (const issue of [...wireIssues(route), ...dialectIssues(route)]) {
        ctx.addIssue({ code: "custom", ...issue });
      }
    }),
);
export type ConnectionRoute = z.infer<typeof connectionRouteSchema>;

/** The fields every spelling of a row carries. The authored document states them as a branded field's INPUT spelling (a
 *  plain string id, branded by the parse). */
const rowShape = {
  id: providerIdSchema,
  label: z.string().min(1),
  auth: z.enum(PROVIDER_AUTHS),
  /** Fixed for hosted rows; ABSENT ⇒ the connection supplies it (`auth: endpoint`). */
  baseUrl: z.url().optional(),
  catalog: z.enum(CATALOG_STRATEGIES),
  metered: z.boolean(),
  docsUrl: z.url().optional(),
};

/** The authored FLAT spelling of a row: one wire, one dialect, one api set, one combined `features` block. It is
 *  what every shipped row and every installed plugin manifest writes. */
export const providerDefFlatInputSchema = z.strictObject({
  ...rowShape,
  wire: routeShape.wire,
  dialect: routeShape.dialect,
  /** Shipped defaults for this provider's servers; a connection overrides a field in `declared.server` or on a route entry. An
   *  authored flat block may state either level; the transform splits it. */
  features: endpointFeaturesSchema.optional(),
  apis: routeShape.apis,
  serves: routeShape.serves,
});

/** An authored row that already carries its routes: the canonical spelling. Strict at the DOCUMENT level: a routed
 *  row that also states `wire`, `apis` or `serves` is the flat spelling half-written, and dropping those keys is how a
 *  plugin installs a row whose declared wire was never read. The blocks inside stay strip mode, because this schema is
 *  also the stored-row read and an older release's row may carry a field this one retires. */
const providerDefRoutedInputSchema = z.strictObject({
  ...rowShape,
  /** The server-level block: one copy, shared by every route. */
  features: serverFeaturesSchema.optional(),
  routes: z.array(providerRouteInputSchema).min(1),
});
/** A routed row as an author writes it, before the parse mints its declared paths. */
export type ProviderDefRoutedInput = z.input<typeof providerDefRoutedInputSchema>;
/** One route as an author writes it. */
export type ProviderRouteInput = z.input<typeof providerRouteInputSchema>;

/** Either authored spelling. The flat one is tried only when no `routes` are stated. */
const providerDefInputSchema = z.union([providerDefRoutedInputSchema, providerDefFlatInputSchema]);

/** The canonical row: a server, its server-level block and at least one route. */
export const providerDefDocumentSchema = z
  .object({
    ...rowShape,
    /** The server-level features: one copy, because they describe the server every route dials. */
    features: serverFeaturesSchema.optional(),
    routes: z.array(providerRouteSchema).min(1),
  })
  .strip()
  .superRefine((row, ctx) => {
    for (const issue of [...baseUrlIssues(row), ...routeIdentityIssues(row.routes), ...catalogReaderIssues(row)]) {
      ctx.addIssue({ code: "custom", ...issue });
    }
  });
export type ProviderDef = z.infer<typeof providerDefDocumentSchema>;

// A feature level with no leaves is absent, whichever spelling stated it: the definition hash covers the canonical
// document's bytes, so `features: {}` and no block would otherwise be two definitions of one row.
function levelOrAbsent<T extends object>(block: T | undefined): T | undefined {
  return block === undefined || Object.keys(block).length === 0 ? undefined : block;
}

/** The two levels of a combined block, apart. The two schemas are disjoint, so each parse keeps only its own.
 *  Exported for the admin editor, whose quirk panels parse one combined block per level. */
export function splitEndpointFeatures(features: EndpointFeatures | undefined): {
  readonly server: ServerFeatures | undefined;
  readonly api: ApiFeatures | undefined;
} {
  if (features === undefined) {
    return { server: undefined, api: undefined };
  }
  return {
    server: levelOrAbsent(serverFeaturesSchema.parse(features)),
    api: levelOrAbsent(apiFeaturesSchema.parse(features)),
  };
}

type FlatInput = z.infer<typeof providerDefFlatInputSchema>;
type RoutedInput = z.infer<typeof providerDefRoutedInputSchema>;

/** The canonical document for either authored spelling: a flat row becomes one route, its combined feature block
 *  split by level. A routed row's levels were each parsed by their own strip-mode schema, so a block that held only
 *  the other level's leaves arrives empty and is dropped like the flat split drops it. */
function documentOf(row: FlatInput | RoutedInput): z.input<typeof providerDefDocumentSchema> {
  if ("routes" in row) {
    const { features, routes, ...server } = row;
    const serverLevel = levelOrAbsent(features);
    return {
      ...server,
      ...(serverLevel === undefined ? {} : { features: serverLevel }),
      routes: routes.map(({ features: routeFeatures, ...route }) => {
        const apiLevel = levelOrAbsent(routeFeatures);
        return apiLevel === undefined ? route : { ...route, features: apiLevel };
      }),
    };
  }
  const { wire, dialect, apis, serves, features, ...server } = row;
  const split = splitEndpointFeatures(features);
  return {
    ...server,
    ...(split.server === undefined ? {} : { features: split.server }),
    routes: [
      {
        wire,
        ...(dialect === undefined ? {} : { dialect }),
        apis,
        ...(serves === undefined ? {} : { serves }),
        ...(split.api === undefined ? {} : { features: split.api }),
      },
    ],
  };
}

/** The one provider-row parse: either authored spelling in, the canonical routed row out. */
export const providerDefSchema = providerDefInputSchema.transform(documentOf).pipe(providerDefDocumentSchema);

/** {@link providerDefSchema} for a row a new upload authors: each feature block is strict, so a key this build does not
 *  know (an old spelling) is refused with its path instead of dropped. The stored-row read stays on the strip-mode
 *  schema, because a row an older release stored may carry a key this one retired. */
export const authoredProviderDefSchema = z
  .union([
    providerDefRoutedInputSchema.extend({
      features: serverFeaturesSchema.strict().optional(),
      routes: z.array(providerRouteInputSchema.extend({ features: apiFeaturesSchema.strict().optional() })).min(1),
    }),
    providerDefFlatInputSchema.extend({ features: endpointFeaturesSchema.strict().optional() }),
  ])
  .transform(documentOf)
  .pipe(providerDefDocumentSchema);

const RETIRED: ReadonlySet<string> = new Set<string>(RETIRED_TASKS);

function withoutRetiredServes(value: unknown): unknown {
  if (!Array.isArray(value)) {
    return value;
  }
  const serves: readonly unknown[] = value;
  return serves.filter((task) => typeof task !== "string" || !RETIRED.has(task));
}

function withoutRetiredRouteServes(route: unknown): unknown {
  return isPlainObject(route) && "serves" in route ? { ...route, serves: withoutRetiredServes(route["serves"]) } : route;
}

/** A raw provider row with every retired task dropped from `serves`, at either level (the flat spelling's own
 *  `serves` and each route's). Read-back only: an authored row or a new upload that names a retired task is
 *  refused by {@link providerDefSchema}. */
export function withoutRetiredTasks(raw: unknown): unknown {
  if (!isPlainObject(raw)) {
    return raw;
  }
  const routes = raw["routes"];
  return {
    ...raw,
    ...("serves" in raw ? { serves: withoutRetiredServes(raw["serves"]) } : {}),
    ...(Array.isArray(routes) ? { routes: routes.map(withoutRetiredRouteServes) } : {}),
  };
}

/** The read-back parse of a stored provider row, which may predate a task's retirement. */
export const storedProviderDefSchema = z.preprocess(withoutRetiredTasks, providerDefSchema);
/** The AUTHORING shape (`z.input`) the built-in row module `satisfies`. */
export type ProviderDefInput = z.input<typeof providerDefSchema>;
