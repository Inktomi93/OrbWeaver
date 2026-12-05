// Foreign identities owned by inference integrations, and the route key's shape. The brands keep external runtime
// handles distinct from canonical Orb TypeIDs while their schemas validate the producer boundary that first observes
// them. The route key is a record of typed members, never a joined string, so nothing parses or mis-splits it.

import type { ChatApi, NativeChatApi, ProviderId, SamplerEnvelope, Wire } from "@orb/contracts/inference";
import type { Branded } from "@orb/kit/ids";
import { brandedId } from "@orb/kit/ids";
import { z } from "zod";

/** The Anthropic Agent SDK daemon's opaque UUID handle. It is never Orb's BFF SessionId. */
export type AgentSdkSessionId = Branded<"AgentSdkSessionId">;
const foreignAgentSdkSessionId = brandedId("AgentSdkSessionId");
export const agentSdkSessionIdSchema = z.uuid().transform((value) => foreignAgentSdkSessionId.parse(value)) satisfies z.ZodType<AgentSdkSessionId>;

/** What one endpoint does, and the key every route-scoped fact is read under. `null` is a member the route states
 *  none of: no chat api on a non-chat task, the default chat route, the stock sampler body. */
export interface RouteKey {
  readonly provider: ProviderId;
  readonly wire: Wire;
  readonly api: ChatApi | null;
  readonly nativeChat: NativeChatApi | null;
  readonly samplerEnvelope: SamplerEnvelope | null;
}

/** The route members a match names; a member it leaves out matches any route. A capability cell's `match` is one. */
export type RouteMatch = { readonly [Member in keyof RouteKey]?: RouteKey[Member] | undefined };

/** A route known only by its provider and wire, read before a route entry is chosen (the model's kind, a builtin
 *  catalog's presentation). It carries no other member, so a row that names one never matches it. */
export type RouteScope = Pick<RouteKey, "provider" | "wire"> & { readonly [Member in Exclude<keyof RouteKey, "provider" | "wire">]?: never };
