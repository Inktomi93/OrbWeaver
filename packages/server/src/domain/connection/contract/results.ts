// domain/connection/contract/results — verb result shapes. The row shapes themselves are the cross-boundary
// `UserConnection` / `ConnectionBinding` (`@orb/contracts/inference` — secret-free by construction: a row names
// its credential by id). What this file adds is the pane's DERIVED reads. Each strict schema is its procedure's tRPC
// output parser: an extra key fails the call instead of reaching the browser.

import type {
  AdminProviderView,
  BehavedAs,
  CachePolicy,
  Capability,
  CapabilityExplanation,
  CapabilityFacts,
  ConnectionDraftCheck,
  OwnServerFeature,
  ProviderDef,
  ProviderDefInput,
  ResolvedWarning,
  RoutableTask,
  RouteKey,
  Task,
} from "@orb/contracts/inference";
import {
  ADMIN_PROVIDER_LABEL_MAX_CHARS,
  adminProviderViewObjectSchema,
  behavedAsSchema,
  cachePolicySchema,
  capabilityFactsSchema,
  capabilitySchema,
  connectionDraftSchema,
  emittedWarningSchema,
  KEY_NEEDS,
  modelIdSchema,
  OWN_SERVER_FEATURES,
  providerDefSchema,
  routeKeySchema,
  taskSchema,
  UNMEASURED_CAUSES,
} from "@orb/contracts/inference";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { TOKEN_COUNT_MECHANISMS } from "@orb/kit/tokens";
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
  /** The built-in row this connection reads its server facts from, picked by the user or detected; absent when it reads as itself. */
  readonly behavedAs?: BehavedAs | undefined;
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
  behavedAs: behavedAsSchema.optional(),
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

/** A row as an admin create sends it: either authored spelling, with its label bounded. The editor drafts a routed
 *  document, one entry per route, so one server, one credential and several wires is reachable through the one door. The
 *  bound is a `too_big` string issue, the code the pane's refusal reads. */
export const adminProviderCreateSchema: z.ZodType<ProviderDef, ProviderDefInput> = providerDefSchema.superRefine((row, ctx) => {
  if (row.label.length > ADMIN_PROVIDER_LABEL_MAX_CHARS) {
    ctx.addIssue({
      code: "too_big",
      origin: "string",
      maximum: ADMIN_PROVIDER_LABEL_MAX_CHARS,
      inclusive: true,
      path: ["label"],
      message: `an admin provider label carries at most ${ADMIN_PROVIDER_LABEL_MAX_CHARS} characters`,
    });
  }
});

export const adminProviderViewSchema: z.ZodType<AdminProviderView> = adminProviderViewObjectSchema;

export const capabilityExplanationSchema: z.ZodType<CapabilityExplanation> = z.strictObject({
  model: modelIdSchema,
  capability: capabilitySchema,
  countMechanism: z.enum(TOKEN_COUNT_MECHANISMS),
  unmeasured: z.array(z.enum(UNMEASURED_CAUSES)),
  route: routeKeySchema,
  facts: capabilityFactsSchema,
});

/** The wire form of {@link ConnectionDraftCheck}: what a host-rendered card reads. */
export const connectionDraftCheckSchema = z.discriminatedUnion("admitted", [
  z.strictObject({
    admitted: z.literal(true),
    draft: connectionDraftSchema,
    providerLabel: z.string(),
    endpoint: z.string().nullable(),
    keyNeed: z.enum(KEY_NEEDS),
  }),
  z.strictObject({ admitted: z.literal(false), issues: z.array(z.string()).readonly() }),
]) satisfies z.ZodType<ConnectionDraftCheck>;

export const connectionRefSchema = z.strictObject({ connectionId: typeIdSchema(ID_PREFIX.userConnection) });

/** The most words one editor read may ask about; the editor sends one bias list at a time. */
export const TOKENIZE_WORDS_MAX = 64;

/** The longest word or phrase one lookup takes; a bias phrase is a few tokens, never a passage. */
export const TOKENIZE_WORD_CHARS_MAX = 64;
