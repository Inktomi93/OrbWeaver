// The route key: what one endpoint does, and the key every route-scoped fact is read under. It is a record of typed
// members, never a joined string, so nothing parses or mis-splits it.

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
