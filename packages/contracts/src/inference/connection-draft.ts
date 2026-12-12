// The connection create door's field schema, and the non-secret draft of a new connection an agent may propose.
//
// SECURITY: a draft holds no credential and no field that can carry one. `credentialId`, `transport` (its headers), a
// declared route's `extras` and `transport` (body fields) and the consent and server-state columns are absent, and the
// draft parses through the door's deep-strict twin, so a draft naming any of them is refused, never stripped. A drafted
// base URL is untrusted: it is printable ASCII (a look-alike Unicode host cannot pose as a known one), and it carries no
// userinfo, query or fragment, so no part of it is a place for a key. The card shows it as written.

import type { ModelId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { strictTwin } from "@orb/kit/zod-schema";
import { z } from "zod";
import type { ChatApi } from "./apis.ts";
import { EMBED_SPACE_FIELDS } from "./capability/embedding.ts";
import { declaredCapabilityWriteSchema, declaredRouteWriteSchema } from "./capability/override.ts";
import { connectionApiSchema, connectionTransportSchema, modelCheckSchema } from "./connection.ts";
import { modelIdSchema } from "./model-schema.ts";
import { promptCacheSettingsSchema } from "./prompt-cache.ts";
import { providerIdSchema } from "./provider-id.ts";
import type { ProviderAuth, ProviderDef } from "./provider-schema.ts";
import type { Task } from "./tasks.ts";
import { parseUrl } from "./url-parse.ts";

// A label is a short user-facing name (the pane auto-mints `<provider> · <model>`).
const CONNECTION_LABEL_MAX_CHARS = 120;

// The create door's base URL is text: the connection domain's admission rule judges its shape and address, so a bad
// one is refused with that rule's own code rather than a parse error.
const doorBaseUrlTextSchema = z.string().min(1);

/** The writable fields of a connection row: the create door takes them whole, the update door a field-wise patch. */
export const connectionFieldsSchema = z.strictObject({
  label: z.string().min(1).max(CONNECTION_LABEL_MAX_CHARS).optional(),
  providerId: providerIdSchema,
  credentialId: typeIdSchema(ID_PREFIX.userCredential).nullable(),
  baseUrl: doorBaseUrlTextSchema.nullable(),
  model: modelIdSchema,
  api: connectionApiSchema.optional(),
  declared: declaredCapabilityWriteSchema.nullable().optional(),
  transport: connectionTransportSchema.nullable().optional(),
  modelCheck: modelCheckSchema.optional(),
  allowBackground: z.boolean().optional(),
  promptCache: promptCacheSettingsSchema.nullable().optional(),
});

/** A connection field a vector space's identity is derived from. */
export type SpaceIdentityField = (typeof EMBED_SPACE_FIELDS)[number];
type ResolutionField = Exclude<keyof z.input<typeof connectionFieldsSchema>, SpaceIdentityField>;
const SPACE_EFFECTS = ["resolves", "inert"] as const;
type SpaceEffect = (typeof SPACE_EFFECTS)[number];

/** Every writable field outside a space's identity, by whether its patch can change which encoder a vector task
 *  resolves. A field added to {@link connectionFieldsSchema} fails `tsc` here until it is classified.
 *
 *  @remarks A changed credential can make an unresolvable encoder resolve, and background work switched on funds a
 *  paused encoder again, so either can move a space the patch never named. */
export const CONNECTION_RESOLUTION_EFFECT = {
  label: "inert",
  credentialId: "resolves",
  modelCheck: "inert",
  allowBackground: "resolves",
  promptCache: "inert",
} as const satisfies Record<ResolutionField, SpaceEffect>;

/** The fields whose patch can move an owner's vector space, from a classification of every field the caller writes:
 *  the server derives its own over the verb's field type, so a field only the verb writes is classified too. */
export function spacePatchFieldsOf<Field extends string>(effects: Readonly<Record<Field, SpaceEffect>>): readonly (SpaceIdentityField | Field)[] {
  const isField = (key: string): key is Field => Object.hasOwn(effects, key);
  return [
    ...EMBED_SPACE_FIELDS,
    ...Object.keys(effects)
      .filter(isField)
      .filter((field) => effects[field] === "resolves"),
  ];
}

/** The connection fields whose patch can move an owner's vector space: a write naming one asks the rebuild preview
 *  first, runs in the owner's write queue and settles the space it may have moved. */
export const SPACE_PATCH_FIELDS = spacePatchFieldsOf(CONNECTION_RESOLUTION_EFFECT);

type ResolvingField = {
  [Field in keyof typeof CONNECTION_RESOLUTION_EFFECT]: (typeof CONNECTION_RESOLUTION_EFFECT)[Field] extends "resolves" ? Field : never;
}[keyof typeof CONNECTION_RESOLUTION_EFFECT];

/** A field whose patch can move an owner's vector space: a member of {@link SPACE_PATCH_FIELDS}. */
export type SpacePatchField = SpaceIdentityField | ResolvingField;

const PRINTABLE_ASCII = /^[\x21-\x7e]+$/u;

/** Why a drafted base URL is refused, or `undefined` for one a draft may carry. */
function draftBaseUrlIssue(raw: string): string | undefined {
  if (!PRINTABLE_ASCII.test(raw)) {
    return "a drafted base URL is printable ASCII with no spaces; write an international host in its xn-- form";
  }
  const url = parseUrl(raw);
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) {
    return "a drafted base URL is an http(s) URL";
  }
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    return "a drafted base URL carries no user name, password, query or fragment; a key goes in the app's own key form";
  }
  return undefined;
}

const draftBaseUrlSchema = z
  .string()
  .min(1)
  .superRefine((raw, ctx) => {
    const issue = draftBaseUrlIssue(raw);
    if (issue !== undefined) {
      ctx.addIssue({ code: "custom", message: issue });
    }
  });

/** A drafted declaration: every fact the door takes, with no route's body fields or body transforms. */
const draftDeclaredSchema = declaredCapabilityWriteSchema.extend({
  routes: z.array(declaredRouteWriteSchema.omit({ extras: true, transport: true })).optional(),
});

/** The fields an agent's draft may fill: the door's own schemas for each, and nothing that holds or routes a secret. */
const connectionDraftObjectSchema = strictTwin(
  connectionFieldsSchema
    .pick({ label: true, providerId: true, model: true, api: true })
    .extend({ declared: draftDeclaredSchema.nullable().optional(), baseUrl: draftBaseUrlSchema.nullable() }),
);
export interface ConnectionDraft extends z.infer<typeof connectionDraftObjectSchema> {}
export const connectionDraftSchema: z.ZodType<ConnectionDraft> = connectionDraftObjectSchema;

const KEY_NEEDS = ["required", "optional", "none"] as const;
/** Whether the provider takes a key: `required` for a hosted key or token, `optional` for a user's own server, `none`
 *  for an in-process runtime. */
export type KeyNeed = (typeof KEY_NEEDS)[number];

const KEY_NEED: Readonly<Record<ProviderAuth, KeyNeed>> = { apiKey: "required", oauthToken: "required", endpoint: "optional", none: "none" };

export function keyNeedOf(provider: Pick<ProviderDef, "auth">): KeyNeed {
  return KEY_NEED[provider.auth];
}

/** A draft the connection door's own rules admit, as the card shows it. `endpoint` is where the connection's requests
 *  and any key would go: the draft's base URL as written, else the provider row's fixed URL. */
export type ConnectionDraftCheck =
  | {
      readonly admitted: true;
      readonly draft: ConnectionDraft;
      readonly providerLabel: string;
      readonly endpoint: string | null;
      readonly keyNeed: KeyNeed;
    }
  | { readonly admitted: false; readonly issues: readonly string[] };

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

/** One provider an agent may draft a connection on, with no per-user state. */
export interface AgentProviderEntry {
  readonly id: ProviderDef["id"];
  readonly label: string;
  readonly auth: ProviderDef["auth"];
  readonly keyNeed: KeyNeed;
  /** The provider's fixed URL, or `null` when each connection names its own server. */
  readonly endpoint: string | null;
  /** Every api the provider's routes speak, in row order. */
  readonly apis: readonly ChatApi[];
  /** Every task the provider's routes serve, in row order. */
  readonly serves: readonly Task[];
  readonly metered: boolean;
  readonly docsUrl: string | null;
  readonly available: boolean;
}

/** One of the user's connections as an agent may see it: no label, key, header, body field, listing or test result. */
export interface AgentConnectionEntry {
  readonly providerId: ProviderDef["id"];
  readonly providerLabel: string;
  readonly model: ModelId;
  /** The base URL's scheme, host and port only, or `null` when the provider fixes it. */
  readonly origin: string | null;
}

/** What an agent may read of the connection catalog: the providers its user may use, and the user's connections. */
export interface AgentConnectionCatalog {
  readonly providers: readonly AgentProviderEntry[];
  readonly connections: readonly AgentConnectionEntry[];
}
