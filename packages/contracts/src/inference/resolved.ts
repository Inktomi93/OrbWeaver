// The credential-FREE projection of a resolved connection — what `connection.resolveChatCapability` hands
// the client and what every domain reads. The full `Resolved<Task>` (credential, base URL, folded
// features, extras, transport) lives in `@orb/inference`'s contract: it carries a secret, and this module
// must stay importable by a bus contract (D16 fences the secret-bearing shapes to `#credentials`).

import type { ModelId, UserConnectionId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import type { ChatApi } from "./apis.ts";
import { chatApiSchema } from "./apis.ts";
import { capabilitySchema } from "./capability/capability.ts";
import type { CapabilityFacts } from "./capability/facts.ts";
import { capabilityFactsSchema } from "./capability/facts.ts";
import type { Capability, RequirementVerdict } from "./capability/index.ts";
import { requirementVerdictSchema } from "./capability/reads.ts";
import { modelIdSchema } from "./model-schema.ts";
import type { ProviderId } from "./provider-id.ts";
import { providerIdSchema } from "./provider-id.ts";
import type { ProviderDef } from "./provider-schema.ts";
import { providerDefSchema } from "./provider-schema.ts";
import type { RouteKey } from "./route-key.ts";
import { routeKeySchema } from "./route-key.ts";
import type { Task } from "./tasks.ts";
import { taskSchema } from "./tasks.ts";
import type { Wire } from "./wires.ts";
import { wireSchema } from "./wires.ts";

export interface ResolvedConnectionView {
  readonly task: Task;
  readonly connectionId: UserConnectionId;
  readonly providerId: ProviderId;
  readonly wire: Wire;
  /** The chat protocol the turn is addressed by; `null` for a non-chat kind (embedding/rerank rows have none). */
  readonly api: ChatApi | null;
  /** The route the resolve selected, as a structured key: what every route-scoped fact was read under. */
  readonly route: RouteKey;
  readonly model: ModelId;
  readonly capability: Capability;
  /** Every leaf of `capability` with the attempts that decided it: a reader asks a leaf's winner where a value came from. */
  readonly facts: CapabilityFacts;
  /** Whether the task's `requires` clause holds on this row — a verdict, never a throw. */
  readonly requirement: RequirementVerdict;
}

/** Strict: installed as the tRPC output parser of the procedures that return a resolved view. */
export const resolvedConnectionViewSchema: z.ZodType<ResolvedConnectionView> = z.strictObject({
  task: taskSchema,
  connectionId: typeIdSchema(ID_PREFIX.userConnection),
  providerId: providerIdSchema,
  wire: wireSchema,
  api: chatApiSchema.nullable(),
  route: routeKeySchema,
  model: modelIdSchema,
  capability: capabilitySchema,
  facts: capabilityFactsSchema,
  requirement: requirementVerdictSchema,
});

// Why a task cannot be served deterministically right now — the composer's pre-send verdict, the
//  picker's row state. `no-connection` = no binding in the fold or the bound row was deleted/unset;
//  `endpoint-unreachable` = reachability says down or a wake timed out;
//  `runtime-missing` = the wire's runtime is absent on this box (the bundled `claude` executable does not
//  resolve); `background-refused` = a background task on a row whose
//  `allowBackground` is off (`canFund`); `requirement-unmet` = the row's model cannot do the task;
//  `unavailable` = the wire's backend is not wired (an operator error); `model-load-failed` = the in-process
//  model's latest load failed (the next call retries it). A revoked key on the bound row reads by why it was revoked,
//  one cause per `CredRevokedReason` (`REVOKED_KEY_CAUSES` in packages/contracts/src/credentials/index.ts):
//  `key-rejected` = the provider rejected it, `key-revoked-unreachable` = its endpoint stopped responding,
//  `key-revoked-by-user` = the owner revoked it. A row with no binding is `no-connection` like every other
//  absence.
const UNAVAILABLE_CAUSES = [
  "no-connection",
  "key-rejected",
  "key-revoked-unreachable",
  "key-revoked-by-user",
  "endpoint-unreachable",
  "runtime-missing",
  "background-refused",
  "requirement-unmet",
  "unavailable",
  "model-load-failed",
] as const;
export type UnavailableCause = (typeof UNAVAILABLE_CAUSES)[number];
export const unavailableCauseSchema = z.enum(UNAVAILABLE_CAUSES) satisfies z.ZodType<UnavailableCause>;

export type SendAvailability = { readonly available: true } | { readonly available: false; readonly cause: UnavailableCause };

/** What the picker may OFFER, per provider row (§3.3 `providers.available`): a row on a wire whose backend is
 *  not built reads `unavailable`; an agent-sdk row with no `claude` executable reads `runtime-missing` and renders
 *  DISABLED with its reason (§5.3a). The picker never offers a source that is not wired. */
export interface ProviderAvailability {
  readonly provider: ProviderDef;
  readonly available: boolean;
  readonly cause?: Extract<UnavailableCause, "unavailable" | "runtime-missing"> | undefined;
}

export const providerAvailabilitySchema: z.ZodType<ProviderAvailability> = z.strictObject({
  provider: providerDefSchema,
  available: z.boolean(),
  cause: unavailableCauseSchema.extract(["unavailable", "runtime-missing"]).optional(),
});

export const sendAvailabilitySchema = z.discriminatedUnion("available", [
  z.strictObject({ available: z.literal(true) }),
  z.strictObject({ available: z.literal(false), cause: unavailableCauseSchema }),
]) satisfies z.ZodType<SendAvailability>;
