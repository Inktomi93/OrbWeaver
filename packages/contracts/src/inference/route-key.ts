// The route key: what one endpoint does, and the key every route-scoped fact is read under. It is a record of typed
// members, never a joined string, so nothing parses or mis-splits it.

import type { UserConnectionId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import type { ChatApi } from "./apis.ts";
import { chatApiSchema } from "./apis.ts";
import type { DeclaredPath, EndpointFeatures, NativeChatApi, SamplerEnvelope } from "./features.ts";
import { declaredPathSchema, NATIVE_CHAT_APIS, SAMPLER_ENVELOPES } from "./features.ts";
import type { ProviderId } from "./provider-id.ts";
import { providerIdSchema } from "./provider-id.ts";
import type { Wire } from "./wires.ts";
import { wireSchema } from "./wires.ts";

/** `null` is a member the route states none of: no chat api on a non-chat task, the base URL as stated, the default
 *  chat route, the stock sampler body. */
export interface RouteKey {
  readonly provider: ProviderId;
  readonly wire: Wire;
  readonly api: ChatApi | null;
  /** The route's own path under the server (`ProviderRoute.path`): what tells two routes of one api apart. */
  readonly path: DeclaredPath | null;
  readonly nativeChat: NativeChatApi | null;
  readonly samplerEnvelope: SamplerEnvelope | null;
}

export const routeKeySchema = z.strictObject({
  provider: providerIdSchema,
  wire: wireSchema,
  api: chatApiSchema.nullable(),
  path: declaredPathSchema.nullable(),
  nativeChat: z.enum(NATIVE_CHAT_APIS).nullable(),
  samplerEnvelope: z.enum(SAMPLER_ENVELOPES).nullable(),
}) satisfies z.ZodType<RouteKey>;

/** The key a connection states a route's facts under: the registered row's route by wire, api and path. The provider is
 *  the connection's own row, and the two folded members are left out because a declaration can set them: a key read
 *  through the fold it feeds would move when its own entry is written, and a detected server would rename it. */
export type DeclaredRouteKey = Pick<RouteKey, "wire" | "api" | "path">;

export const declaredRouteKeySchema = z.strictObject({
  wire: wireSchema,
  api: chatApiSchema.nullable(),
  path: declaredPathSchema.nullable(),
}) satisfies z.ZodType<DeclaredRouteKey>;

/** The declared key of one route of the registered row, for one of its apis (`null` on a route with no chat api). */
export function declaredRouteKeyOf(route: { readonly wire: Wire; readonly path?: DeclaredPath | undefined }, api: ChatApi | null): DeclaredRouteKey {
  return { wire: route.wire, api, path: route.path ?? null };
}

export function sameDeclaredRoute(a: DeclaredRouteKey, b: DeclaredRouteKey): boolean {
  return a.wire === b.wire && a.api === b.api && a.path === b.path;
}

/** A declared route as prose: its api (or its wire where it names no chat api) and its path. Never parsed back. */
export function describeDeclaredRoute(route: DeclaredRouteKey): string {
  return [route.api ?? route.wire, ...(route.path === null ? [] : [route.path])].join(" ");
}

/** A route as prose, for a message or a log line: the provider, the api (or the wire where the route has no chat api)
 *  and its path. Never parsed back: a reader that needs the route reads the {@link RouteKey}. */
export function describeRoute(route: RouteKey): string {
  return [route.provider, route.api ?? route.wire, ...(route.path === null ? [] : [route.path])].join(" ");
}

/** The key of one route: the provider row, the wire, api and path it speaks on, and the two folded features that
 *  change what the endpoint accepts. The one builder: every route-scoped fact is read under what it returns. */
export function routeKeyOf(route: {
  readonly provider: ProviderId;
  readonly wire: Wire;
  readonly api: ChatApi | null;
  readonly path: DeclaredPath | undefined;
  readonly features: Pick<EndpointFeatures, "nativeChat" | "samplerEnvelope">;
}): RouteKey {
  return {
    provider: route.provider,
    wire: route.wire,
    api: route.api,
    path: route.path ?? null,
    nativeChat: route.features.nativeChat ?? null,
    samplerEnvelope: route.features.samplerEnvelope ?? null,
  };
}

/** The route a provider-owned item came from: the provider row and the protocol it spoke. A stored item goes back only
 *  to a route of the same origin, because another vendor's converter rebuilds it into a request that vendor refuses. */
export type RouteOrigin = Pick<RouteKey, "provider" | "wire" | "api">;

export const routeOriginSchema = z.strictObject({
  provider: providerIdSchema,
  wire: wireSchema,
  api: chatApiSchema.nullable(),
}) satisfies z.ZodType<RouteOrigin>;

export function routeOriginOf(route: RouteKey): RouteOrigin {
  return { provider: route.provider, wire: route.wire, api: route.api };
}

export function sameRouteOrigin(a: RouteOrigin, b: RouteOrigin): boolean {
  return a.provider === b.provider && a.wire === b.wire && a.api === b.api;
}

/** Where an encrypted reasoning item came from: its route and the connection whose key produced it. OpenAI binds
 *  encrypted reasoning to the organization of that key and refuses it from another (`invalid_encrypted_content`), so the
 *  item goes back only on the connection it came from. */
export interface ReasoningItemOrigin extends RouteOrigin {
  readonly connection: UserConnectionId;
}

export const reasoningItemOriginSchema = routeOriginSchema.extend({
  connection: typeIdSchema(ID_PREFIX.userConnection),
}) satisfies z.ZodType<ReasoningItemOrigin>;

export function reasoningItemOriginOf(route: RouteKey, connection: UserConnectionId): ReasoningItemOrigin {
  return { ...routeOriginOf(route), connection };
}

export function sameReasoningItemOrigin(a: ReasoningItemOrigin, b: ReasoningItemOrigin): boolean {
  return sameRouteOrigin(a, b) && a.connection === b.connection;
}

/** An origin as prose, the way {@link describeRoute} spells a route. Never parsed back. */
export function describeRouteOrigin(origin: RouteOrigin): string {
  return [origin.provider, origin.api ?? origin.wire].join(" ");
}
