// The user's connection row and the per-actor binding row as they cross the boundary: the pane renders them, the
// runtime's `ConnectionStore` and `BindingStore` ports carry them, and the tables in `packages/db/src/schema/connection.ts`
// mirror them. Secrets never ride here: a row references its credential by id; the runtime resolves the secret through
// its own port at call time.

// Strip mode: these schemas also read stored rows, which can carry keys this release does not declare; the wire parses a strict form (`strictTwin` or a `.strict()` view).
import type { ModelId } from "@orb/kit/ids";
import { brandedId, ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { nextFreeLabel } from "@orb/kit/strings";
import { z } from "zod";
import { chatApiSchema } from "./apis.ts";
import { declaredCapabilitySchema } from "./capability/override.ts";
import type { BindingActorKind } from "./connection-ref.ts";
import { BINDING_ACTOR_KINDS } from "./connection-ref.ts";
import { modelIdSchema } from "./model-schema.ts";
import { promptCacheSettingsSchema } from "./prompt-cache.ts";
import { providerIdSchema } from "./provider-id.ts";
import type { ProviderDef } from "./provider-schema.ts";
import { CONNECTION_LABEL_SEPARATOR, providerConnectionName } from "./providers.ts";
import { routableTaskSchema } from "./tasks.ts";

/** A custom endpoint's request and response transforms that hold for every route of its server: a closed object, one
 *  owner, never queried by field. Shown only on `auth: endpoint` rows. The request-body pair is one route's
 *  (`declared.routes[].transport`), because a body field one protocol reads is noise on another. */
const responseMapSchema = z
  .object({
    contentPath: z.string().optional(),
    reasoningPath: z.string().optional(),
    finishReasonPath: z.string().optional(),
    promptTokensPath: z.string().optional(),
    completionTokensPath: z.string().optional(),
    errorMessagePath: z.string().optional(),
    errorCodePath: z.string().optional(),
    toolCallsPath: z.string().optional(),
  })
  .strip();

export const connectionTransportSchema = z
  .object({
    headers: z.record(z.string(), z.string()).optional(),
    responseMap: responseMapSchema.optional(),
  })
  .strip();
export type ConnectionTransportDoc = z.infer<typeof connectionTransportSchema>;

/** The connection api that leaves the route choice to the route selector. */
export const CONNECTION_API_AUTO = "auto";

/** {@link CONNECTION_API_AUTO} ⇒ the route selector's choice; anything else must be one of the provider row's apis (the domain validates it). */
export const connectionApiSchema = z.union([chatApiSchema, z.literal(CONNECTION_API_AUTO)]);
export type ConnectionApi = z.infer<typeof connectionApiSchema>;

/** What the provider's list says about a connection's `model`. `listed` and `unlisted` are the answer of a list
 *  read that succeeded; `unchecked` is a model no list has answered for yet, and a failed read changes nothing. */
export const MODEL_CHECKS = ["listed", "unlisted", "unchecked"] as const;
export type ModelCheck = (typeof MODEL_CHECKS)[number];
export const modelCheckSchema = z.enum(MODEL_CHECKS) satisfies z.ZodType<ModelCheck>;

/** The label a new connection is filed under: the typed one, else `<provider label> · <model>`, suffixed ` (2)`,
 *  ` (3)`… until it collides with none of the owner's `taken` labels. */
export function mintConnectionLabel(
  provider: Pick<ProviderDef, "id" | "label" | "baseUrl">,
  model: ModelId,
  taken: readonly string[],
  explicit: string | undefined,
): string {
  const typed = explicit?.trim() ?? "";
  return nextFreeLabel(typed === "" ? `${providerConnectionName(provider)}${CONNECTION_LABEL_SEPARATOR}${model}` : typed, taken);
}

export const userConnectionSchema = z
  .object({
    id: typeIdSchema(ID_PREFIX.userConnection),
    ownerId: brandedId("UserId"),
    label: z.string().min(1),
    providerId: providerIdSchema,
    credentialId: typeIdSchema(ID_PREFIX.userCredential).nullable(),
    /** For `auth: endpoint` providers; `null` when the provider row fixes it. */
    baseUrl: z.url().nullable(),
    /** The picked model id — NEVER defaulted; the picker is the only way it gets set. */
    model: modelIdSchema,
    api: connectionApiSchema,
    /** The model profile, the server-level features and what the connection states per route: its api features, price,
     *  extra body fields and body transforms (`declared.routes`). */
    declared: declaredCapabilitySchema.nullable(),
    transport: connectionTransportSchema.nullable(),
    modelCheck: modelCheckSchema,
    /** May a `spend: "background"` task (summaries, captions, digests) run on this row unattended? */
    allowBackground: z.boolean(),
    /** The prompt-cache settings (`prompt-cache.ts`); `null` ⇒ the shipped behavior (`SHIPPED_PROMPT_CACHE`). */
    promptCache: promptCacheSettingsSchema.nullable(),
    createdAt: z.int(),
    updatedAt: z.int(),
  })
  .strip();
export type UserConnection = z.infer<typeof userConnectionSchema>;

/** The one refusal text a foreign or absent connection id is answered with, by the runtime's id-taking reads
 *  (`packages/inference/src/resolve/resolve-task.ts`) and by the connection domain's door alike. The two facts it stands for ("that row is
 *  someone else's" and "there is no such row") must be one indistinguishable answer, or the pair is an existence oracle
 *  for any id a caller can type. The error kind is already collapsed, but `invalid` is the one kind the transport lets
 *  carry its own message to the caller (`packages/server/src/transport/trpc/error-mapping.ts`), so the words are half
 *  of the answer. The distinction survives inward, in the `securityEvent` the owner-mismatch arm records. The caller's
 *  tag mints the sentence: `String.raw` for plain text, or a brand's own-words mint where the reader takes one. */
export function connectionNotFoundMessage<Text>(
  connectionId: UserConnection["id"],
  words: (sentence: TemplateStringsArray, id: UserConnection["id"]) => Text,
): Text {
  return words`connection ${connectionId} not found`;
}

/** One actor's pick of a connection for ONE routable task. Exactly one of the three actor ids is set,
 *  matching `actorKind` (the `chat_participants` kind-shape idiom); `connectionId` is `null` after the row it
 *  pointed at was deleted (SET NULL) — the binding survives as `no-connection`, never a dangling id. */
const connectionBindingFields = z.strictObject({
  id: typeIdSchema(ID_PREFIX.connectionBinding),
  task: routableTaskSchema,
  connectionId: typeIdSchema(ID_PREFIX.userConnection).nullable(),
});
const connectionBindingSchemas = {
  user: connectionBindingFields.extend({ actorKind: z.literal(BINDING_ACTOR_KINDS[0]), userId: brandedId("UserId"), ruleId: z.null(), pluginId: z.null() }),
  "automation-rule": connectionBindingFields.extend({
    actorKind: z.literal(BINDING_ACTOR_KINDS[1]),
    userId: z.null(),
    ruleId: typeIdSchema(ID_PREFIX.automationRule),
    pluginId: z.null(),
  }),
  "plugin-grant": connectionBindingFields.extend({
    actorKind: z.literal(BINDING_ACTOR_KINDS[2]),
    userId: z.null(),
    ruleId: z.null(),
    pluginId: typeIdSchema(ID_PREFIX.plugin),
  }),
} satisfies { [K in BindingActorKind]: z.ZodType<{ readonly actorKind: K }> };
const { user: userBindingSchema, ...otherBindingSchemas } = connectionBindingSchemas;
export const connectionBindingSchema = z.discriminatedUnion("actorKind", [userBindingSchema, ...Object.values(otherBindingSchemas)]);
export type ConnectionBinding = z.infer<typeof connectionBindingSchema>;

/** The connection verbs' refusal codes, carried on a tRPC error's `data.reason`. Here rather than in the
 *  server domain because the client keys on them (a URL refusal lands on the Server URL field). Every
 *  refusal is a bad WRITE or a missing row — HTTP 400-shaped — except `notFound`, which collapses not-owned
 *  and not-found on purpose so a 404 never leaks that a row exists for someone else. */
export const CONNECTION_OP_CODES = {
  notFound: "connection_not_found",
  /** A label patch is empty after trimming; a row keeps a non-empty label (create mints one for a blank label). */
  labelEmpty: "connection_label_empty",
  /** The `providerId` is not in the registry (built-ins ∪ runtime rows). */
  providerUnknown: "connection_provider_unknown",
  /** The `api` is not one the provider row lists. */
  apiIncoherent: "connection_api_incoherent",
  /** A declared route entry names a route the provider row lacks, or states a route a second time. */
  declaredRouteIncoherent: "connection_declared_route_incoherent",
  /** A declared server parameter names a body key another owner holds: a knob, the planner or the wire. */
  declaredParamRefused: "connection_declared_param_refused",
  /** A knob's sent-as name is a body key another owner holds: another knob, a declared parameter, the planner or the wire. */
  samplerKeyRefused: "connection_sampler_key_refused",
  /** An `auth: endpoint` provider needs a `baseUrl`; a hosted provider must not carry one. */
  baseUrlShape: "connection_base_url_shape",
  /** The `baseUrl` did not parse as an http(s) URL. */
  baseUrlInvalid: "connection_base_url_invalid",
  /** The `baseUrl` resolves to a private/loopback host the deployment allowlist does not admit. */
  baseUrlRefused: "connection_base_url_refused",
  /** A `builtin` catalog is the closed set the in-process runtime can load; the model id is not in it. */
  modelNotInCatalog: "connection_model_not_in_catalog",
  /** A `local-light` model id is not a Hugging Face `owner/repo` id (`isHubModelId`); a path or URL never loads. */
  modelIdShape: "connection_model_id_shape",
  /** The named credential is not the caller's (or does not exist — collapsed, no existence oracle). */
  credentialForeign: "connection_credential_foreign",
  /** The named credential was saved for another provider; its secret is sealed to that provider and opens for no other. */
  credentialProviderMismatch: "connection_credential_provider_mismatch",
  /** The task's `spend` is `background` and the row's `allowBackground` is off (`canFund`). */
  backgroundRefused: "connection_background_refused",
  /** The binding's actor (a rule, a plugin) is not the caller's. */
  actorForeign: "connection_actor_foreign",
  /** A plugin-grant binding names a task none of the plugin's declared capabilities routes (`pluginGrantTasks`). */
  actorTaskUnrouted: "connection_actor_task_unrouted",
  /** The row cannot serve the task (`connectionTasks` — one connection = one model = one kind). */
  taskUnservable: "connection_task_unservable",
  /** The buddy role is bound while the instance switch (`EffectiveAppConfig.buddyEnabled`) is off. */
  buddyDisabled: "connection_buddy_disabled",
  /** The buddy role is bound while its user has the buddy turned off (D60's agent switch). */
  buddyOff: "connection_buddy_off",
  /** The buddy role is bound before its user hatched a buddy (D362: no role binding before the hatch). */
  buddyNotHatched: "connection_buddy_not_hatched",
  /** The buddy role's model has no context window that its server or the connection states, so the resolver's fallback
   *  guess would size the familiar's whole run. */
  windowGuessed: "connection_window_guessed",
  /** The embedder does not make vectors as wide as its connection states; the write that would rebuild the index
   *  on it is undone. The refusal's detail carries {@link EmbedWidthRefusalDetail}. */
  embedWidthUnmakeable: "connection_embed_width_unmakeable",
  /** The embedder did not answer the width probe, so the width it makes is unknown; the write that would rebuild the
   *  index on it is undone rather than accepted unchecked. */
  embedUnreachable: "connection_embed_unreachable",
  /** The embedder's server refused the row's key on the width probe; the write is undone, as for an unreachable one. */
  embedAuth: "connection_embed_auth",
  /** A role read found no usable connection: none is bound for the role, or the bound row is gone. */
  roleModelUnset: "connection_role_model_unset",
  /** An admin provider id is a built-in's, or sits in the `plugin:` namespace plugin manifests own. */
  providerIdReserved: "connection_provider_id_reserved",
  /** The deployment already has an admin provider row with this id. */
  providerIdTaken: "connection_provider_id_taken",
  /** A user's connection or saved key still names this id. Both carry only the id, so they would follow it to the new
   *  definition's base URL (Tier-3b-Providers §11.12). */
  providerIdInUse: "connection_provider_id_in_use",
  /** The id names no admin provider row: it is missing, built-in, or a plugin's. */
  providerNotAdminRow: "connection_provider_not_admin_row",
  /** An edited admin provider row fails the provider schema (an api or task its wire does not serve). */
  providerRowInvalid: "connection_provider_row_invalid",
  /** An admin provider edit names a route the row no longer holds: the row changed after the editor read it. */
  providerRouteMissing: "connection_provider_route_missing",
  /** An admin provider label holds {@link CONNECTION_LABEL_SEPARATOR}, so it could place a host of its own before the
   *  host `providerDisplayLabel` appends. */
  providerLabelSeparator: "connection_provider_label_separator",
} as const;

/** The two widths an `embedWidthUnmakeable` refusal names: what the connection states, and what the model made. */
const embedWidthRefusalDetailSchema = z.strictObject({
  stated: z.int().positive(),
  measured: z.int().nonnegative(),
  truncatable: z.boolean(),
  assumed: z.boolean(),
});
export type EmbedWidthRefusalDetail = z.infer<typeof embedWidthRefusalDetailSchema>;

/** Why a write that would move the owner's index was refused before anything moved. */
export const embedTargetRefusalSchema = z.discriminatedUnion("kind", [
  embedWidthRefusalDetailSchema.extend({ kind: z.literal("width") }),
  z.strictObject({ kind: z.literal("unreachable") }),
  z.strictObject({ kind: z.literal("auth") }),
]);
export type EmbedTargetRefusal = z.infer<typeof embedTargetRefusalSchema>;
