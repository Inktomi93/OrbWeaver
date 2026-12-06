// The PROVIDER axis — registry ROWS, data. OpenRouter, Anthropic, OpenAI, vLLM, LM Studio, Ollama, the BYO
// row: each is a `ProviderDef` parsed through ONE schema — the built-ins from `builtin-providers.ts`, a plugin's
// from its manifest, an admin's from `provider_rows`. Most rows are `wire: openai-compat` + a `features`
// block and need ZERO code; adding a provider is a JSON edit + the table test, never a `Record` entry.
//
// The id is HALF OF THE CREDENTIAL AAD (`${userId}|${provider}`), which is why built-ins are bare and
// runtime rows are namespaced (`plugin:<name>/<id>`): a plugin row can never shadow a built-in id and
// inherit its sealed rows (§5.9). A rename orphans the credentials sealed under the old id by
// construction; the pane says so.

import type { Branded, LookupText } from "@orb/kit/ids";
import { brandedId } from "@orb/kit/ids";
import { z } from "zod";
import type { ChatApi } from "./apis.ts";
import { BUILTIN_EXAMPLE_BASE_URLS, BUILTIN_IMAGE_BASE_URLS, BUILTIN_PROVIDER_ROWS } from "./builtin-providers.ts";
import type { ProviderId, ProviderOrigin } from "./provider-id.ts";
import { isPluginProviderId, pluginNameOfProviderId } from "./provider-id.ts";
import type { Dialect, ProviderDef, ProviderDefInput, ProviderRoute } from "./provider-schema.ts";
import { providerDefSchema } from "./provider-schema.ts";
import type { Task } from "./tasks.ts";
import type { Wire } from "./wires.ts";
import { WIRE_DEFS } from "./wires.ts";

// A built-in row's id is bare — a plugin row's is namespaced. The parse refuses the other spelling in each
//  place so the two populations can never cross (§5.9).
const builtinProviderDefSchema = providerDefSchema.refine((row) => !isPluginProviderId(row.id), {
  message: "a built-in provider id is bare, never plugin:-namespaced",
  path: ["id"],
}) satisfies z.ZodType<ProviderDef, ProviderDefInput>;

/** The shipped rows, parsed ONCE at module load through the same schema a plugin or admin row goes
 *  through. A malformed row is a boot failure, not a runtime surprise. */
export const BUILTIN_PROVIDERS: readonly ProviderDef[] = z.array(builtinProviderDefSchema).parse(BUILTIN_PROVIDER_ROWS);

const BUILTIN_BY_ID: ReadonlyMap<LookupText<ProviderId>, ProviderDef> = new Map(BUILTIN_PROVIDERS.map((row) => [row.id, row]));

export function builtinProvider(id: LookupText<ProviderId>): ProviderDef | undefined {
  return BUILTIN_BY_ID.get(id);
}

/** A row's origin, read off its id: the admin door refuses a shipped id and a plugin row's id is namespaced, so an id the
 *  shipped table does not hold is an authored row's. */
export function providerOriginOf(id: LookupText<ProviderId>): ProviderOrigin {
  return builtinProvider(id) === undefined ? "authored" : "builtin";
}

// The WHATWG URL parser, a global in both the browser and Node. Contracts declares no host types, so the one member read
// here is declared locally. A hand-split host would disagree with the parser `fetch` dials through on a crafted URL, and
// the label would name a host the key never goes to.
declare const URL: { readonly parse: (url: string) => { readonly host: string } | null };

/** What a row with no fixed server of its own says after its label, once an admin added it: the one word that keeps it apart from the built-in row of that name. */
export const ADMIN_PROVIDER_LABEL_MARKER = "added by an admin";

/** The name a person sees for a provider row. A label is free text, so only a built-in row shows it bare: a plugin row
 *  adds its plugin's name, an admin row with a fixed base URL adds that URL's host, and an admin row with none (its
 *  connections name the server) says an admin added it. A plugin or admin row labelled "Anthropic" then never reads as
 *  the built-in row of that name, which matters because a key typed under it goes to that row's server. */
export function providerDisplayLabel(provider: Pick<ProviderDef, "id" | "label" | "baseUrl">): string {
  return qualifiedLabel(provider, ADMIN_PROVIDER_LABEL_MARKER);
}

/** The provider's part of a minted connection name. It is {@link providerDisplayLabel} without the admin marker: an admin row's
 *  connections name their own server, so "added by an admin" would travel into every connection's stored name, where it says
 *  nothing about that connection. */
export function providerConnectionName(provider: Pick<ProviderDef, "id" | "label" | "baseUrl">): string {
  return qualifiedLabel(provider, null);
}

/** `noServer` is what follows the label of an admin row with no fixed base URL; `null` follows it with nothing. */
function qualifiedLabel(provider: Pick<ProviderDef, "id" | "label" | "baseUrl">, noServer: string | null): string {
  const plugin = pluginNameOfProviderId(provider.id);
  if (plugin !== undefined) {
    return `${provider.label} · plugin ${plugin}`;
  }
  if (BUILTIN_BY_ID.has(provider.id)) {
    return provider.label;
  }
  const host = provider.baseUrl === undefined ? undefined : URL.parse(provider.baseUrl)?.host;
  const qualifier = host ?? noServer;
  return qualifier === null ? provider.label : `${provider.label} · ${qualifier}`;
}

/** The placeholder Server URL for a built-in endpoint row; `undefined` for any other row. */
export function exampleBaseUrl(providerId: ProviderId): string | undefined {
  return BUILTIN_EXAMPLE_BASE_URLS[providerId];
}

const IMAGE_BASE_BY_ID: ReadonlyMap<string, string> = new Map(Object.entries(BUILTIN_IMAGE_BASE_URLS));

/** The base URL a connection's image generation is sent to when its built-in row names one apart from the chat base
 *  URL; `undefined` for every other row, a plugin, admin or Custom row included. */
export function builtinImageBaseUrl(providerId: LookupText<ProviderId>): string | undefined {
  return IMAGE_BASE_BY_ID.get(providerId);
}

/** The route a row leads with, in authored order. A row-wide reader (a picker's example label, the catalog's
 *  list reader) names its wire here; a resolve names the route it selected, never this one. The row schema
 *  refuses an empty `routes` list, so every parsed row carries this one. */
export function primaryRoute(provider: ProviderDef): ProviderRoute {
  const route = provider.routes[0];
  if (route === undefined) {
    throw new Error(`provider "${provider.id}" parsed with no route; the row schema refuses an empty list`);
  }
  return route;
}

/** A provider definition's identity: two definitions are the same provider exactly when their keys are equal. */
export type ProviderDefinitionKey = Branded<"ProviderDefinitionKey">;
const providerDefinitionKeySchema = brandedId("ProviderDefinitionKey");

/** The one spelling of a definition's identity, which the owner's provider claim hashes and a plugin upgrade compares.
 *  The row is a parse output, so its keys come in schema order; route and list order stay part of the definition. */
export function providerDefinitionKey(def: ProviderDef): ProviderDefinitionKey {
  return providerDefinitionKeySchema.parse(JSON.stringify(def));
}

/** The wire a row-wide reader names: the leading route's. */
export function providerWire(provider: ProviderDef): Wire {
  return primaryRoute(provider).wire;
}

/** The `openai-compat` transport package the row's server speaks; `undefined` for a row with no such route.
 *  Dialect is a property of the wire's transport, so only an openai-compat route carries one. */
export function providerDialect(provider: ProviderDef): Dialect | undefined {
  return provider.routes.find((route) => route.wire === "openai-compat")?.dialect;
}

/** What ONE route serves: the wire's ceiling ∩ the route's narrowing. */
export function routeTasks(route: ProviderRoute): readonly Task[] {
  const wire: readonly Task[] = WIRE_DEFS[route.wire].serves;
  return route.serves === undefined ? wire : wire.filter((task) => route.serves?.includes(task) === true);
}

/** The apis a provider's routes may pick — the ONE coherence home (no `assertCoherent` matrix, no client
 *  mirror): the picker offers this, the write validates against it, resolve re-checks it. */
export function coherentApis(provider: ProviderDef): readonly ChatApi[] {
  const apis: ChatApi[] = [];
  for (const route of provider.routes) {
    for (const api of route.apis) {
      if (!apis.includes(api)) {
        apis.push(api);
      }
    }
  }
  return apis;
}

/** Provider-level: what the PICKER may offer — every route's wire ceiling ∩ its narrowing, in row order. */
export function providerTasks(provider: ProviderDef): readonly Task[] {
  const tasks: Task[] = [];
  for (const route of provider.routes) {
    for (const task of routeTasks(route)) {
      if (!tasks.includes(task)) {
        tasks.push(task);
      }
    }
  }
  return tasks;
}
