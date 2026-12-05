// Foreign identities owned by inference integrations, and the route matches built on the route key
// (`@orb/contracts/inference`). The brands keep external runtime handles distinct from canonical Orb TypeIDs while their
// schemas validate the producer boundary that first observes them.

import type { ProviderOrigin, RouteKey } from "@orb/contracts/inference";
import type { Branded } from "@orb/kit/ids";
import { brandedId } from "@orb/kit/ids";
import { z } from "zod";

/** The Anthropic Agent SDK daemon's opaque UUID handle. It is never Orb's BFF SessionId. */
export type AgentSdkSessionId = Branded<"AgentSdkSessionId">;
const foreignAgentSdkSessionId = brandedId("AgentSdkSessionId");
export const agentSdkSessionIdSchema = z.uuid().transform((value) => foreignAgentSdkSessionId.parse(value)) satisfies z.ZodType<AgentSdkSessionId>;

/** The route members a match names; a member it leaves out matches any route. A capability cell's `match` is one. Its
 *  `origin` is read off the route's provider, so the route key carries no copy of it. */
export type RouteMatch = { readonly [Member in keyof RouteKey]?: RouteKey[Member] | undefined } & { readonly origin?: ProviderOrigin | undefined };

/** A route known only by its provider and wire, read before a route entry is chosen (the model's kind, a builtin
 *  catalog's presentation). It carries no other member, so a row that names one never matches it. */
export type RouteScope = Pick<RouteKey, "provider" | "wire"> & { readonly [Member in Exclude<keyof RouteKey, "provider" | "wire">]?: never };
