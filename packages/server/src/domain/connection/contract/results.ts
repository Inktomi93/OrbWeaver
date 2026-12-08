// domain/connection/contract/results — verb result shapes. The row shapes themselves are the cross-boundary
// `UserConnection` / `ConnectionBinding` (`@orb/contracts/inference` — secret-free by construction: a row names
// its credential by id). What this file adds is the pane's DERIVED reads. Each strict schema is its procedure's tRPC
// output parser: an extra key fails the call instead of reaching the browser.

import type {
  CachePolicy,
  Capability,
  CapabilityFacts,
  OwnServerFeature,
  ProviderId,
  ResolvedWarning,
  RoutableTask,
  RouteKey,
  Task,
} from "@orb/contracts/inference";
import {
  cachePolicySchema,
  capabilityFactsSchema,
  capabilitySchema,
  emittedWarningSchema,
  OWN_SERVER_FEATURES,
  providerIdSchema,
  routeKeySchema,
  taskSchema,
} from "@orb/contracts/inference";
import { z } from "zod";

/** The capability read for one row (`runtime.capabilities.for`): the descriptor + the cache plan + the tasks. */
export interface ConnectionCapabilityRead {
  readonly state: "read";
  readonly cache: CachePolicy;
  readonly cacheWarnings: readonly ResolvedWarning[];
  /** What the capability fold says about its own evidence: a declared field that overrides a dated measurement. */
  readonly warnings: readonly ResolvedWarning[];
  readonly capability: Capability;
  /** Every leaf of `capability` with the attempts that decided it. */
  readonly facts: CapabilityFacts;
  /** The route the read resolved on, which the editor opens its route-scoped statements on. */
  readonly route: RouteKey;
  /** The same evidence fold with this row's declaration omitted. */
  readonly baseline: Capability;
  readonly tasks: readonly Task[];
  /** The built-in row this row's server was detected as (`features.detectServer`); absent when it reads as itself. */
  readonly detectedProviderId?: ProviderId | undefined;
  /** The own-server features this connection can use: the editor offers these and no other. */
  readonly ownServerFeatures: readonly OwnServerFeature[];
}

/** A row whose HTTP route names no server URL: nothing about its model can be read until its provider row names one. */
export interface ConnectionNoServerUrl {
  readonly state: "no-server-url";
}

/** The capability answer for one row: its read, or the state that keeps it from being read. */
export type ConnectionCapabilityView = ConnectionCapabilityRead | ConnectionNoServerUrl;

const connectionCapabilityReadSchema = z.strictObject({
  state: z.literal("read"),
  cache: cachePolicySchema,
  cacheWarnings: z.array(emittedWarningSchema).readonly(),
  warnings: z.array(emittedWarningSchema).readonly(),
  capability: capabilitySchema,
  facts: capabilityFactsSchema,
  route: routeKeySchema,
  baseline: capabilitySchema,
  tasks: z.array(taskSchema).readonly(),
  detectedProviderId: providerIdSchema.optional(),
  ownServerFeatures: z.array(z.enum(OWN_SERVER_FEATURES)).readonly(),
});

export const connectionCapabilityViewSchema: z.ZodType<ConnectionCapabilityView> = z.discriminatedUnion("state", [
  connectionCapabilityReadSchema,
  z.strictObject({ state: z.literal("no-server-url") }),
]);

export interface EmbedSpace {
  readonly fingerprint: string;
  readonly dim: number;
}

/** The embed-space trigger's CONDITION: concrete encoder identity and served output width, with
 *  `null` where nothing resolves (unbound / unservable / unfundable — a task with no vectors to strand).
 *  PARTIAL by construction: `substrate/embed-space.ts` fills exactly the VECTOR tasks, so a lookup for any
 *  other routable task is `undefined` rather than a lie about a space it never resolved. */
export type EmbedSpaces = Readonly<Partial<Record<RoutableTask, EmbedSpace | null>>>;

/** What one local-light seed wrote: the connection rows it inserted and the tasks it newly bound. */
export interface LocalLightSeedResult {
  readonly inserted: number;
  readonly boundTasks: readonly RoutableTask[];
}
