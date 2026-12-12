// The credential cross-boundary wire surface — home of the provider-source axis and the
// brand-protected `ResolvedCredential` the `infra/providers` runners consume.
// Two axes: CredentialSource is the DISPATCH axis (resolver+runner arm); CredentialProvider is the
// broader STORAGE axis (a row may persist with no resolver arm yet).
// AES-256-GCM AAD invariant: at-rest ciphertext is bound to `${userId}|${provider}`, so CRED_PROVIDERS
// must stay byte-stable. The BYO model profile is the flat `model`/`contextWindow` metadata pair (no
// nested `CustomModelProfile` type — the runner reads the resolved `ModelCapability`, never a
// baked profile object); the per-endpoint request/response transforms are `includeBody`/`excludeBody`/
// `responseMap`.

import type { UserCredentialId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import type { Principal } from "#identity";
import type { UnavailableCause } from "#inference";
import { providerIdSchema } from "#inference";

/** Result of a credential health probe; `throttled` is a domain-only state the provider can't see.
 *
 *  `ok` is an EARNED green — it means a probe went out and the credential was accepted, nothing else.
 *  `unchecked` is the honest answer when no such probe happened or its answer did not classify: a provider
 *  with no probe arm, a row with no usable endpoint metadata, or a reachable endpoint answering a non-auth
 *  non-2xx. `unchecked` carries NO revocation/strike side-effect — it is not a failure, it is the absence of
 *  a verdict, and it must never be rendered as a pass. */
export type CredentialHealth =
  | { status: "ok"; checkedAt: number }
  | { status: "revoked"; checkedAt: number; reason: string }
  /** `httpStatus` = the server answered with a non-auth HTTP error (a wrong path's 404, a proxy's 502) rather than not at all. */
  | { status: "unreachable"; checkedAt: number; reason: string; httpStatus?: number | undefined }
  | { status: "throttled"; checkedAt: number }
  | { status: "unchecked"; checkedAt: number; reason: string };
export const credentialHealthSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("ok"), checkedAt: z.number() }),
  z.strictObject({ status: z.literal("revoked"), checkedAt: z.number(), reason: z.string() }),
  z.strictObject({ status: z.literal("unreachable"), checkedAt: z.number(), reason: z.string(), httpStatus: z.int().optional() }),
  z.strictObject({ status: z.literal("throttled"), checkedAt: z.number() }),
  z.strictObject({ status: z.literal("unchecked"), checkedAt: z.number(), reason: z.string() }),
]) satisfies z.ZodType<CredentialHealth>;

/** The ROW half of a connection probe. `result` is the diagnostic's verdict (the connection domain dialled);
 *  `localEndpoint` answers whether the dialled host is loopback/LAN — an offline box there is a REACHABILITY fact, never
 *  a credential problem, so it must not feed the auto-revoke strike counter (owner ruling). It is asked only for a
 *  verdict that would strike, because judging a host name can resolve it. `credential` is the key the probe sent, with the
 *  opaque evidence of its material, so a verdict lands only on that material. */
export interface RecordProbeOutcomeParams {
  readonly principal: Principal;
  readonly credential: KeyedExecutionEvidence;
  readonly result: CredentialHealth;
  readonly localEndpoint: () => Promise<boolean>;
}

/** The credentials domain's row half of a probe, injected into the connection domain that dials. */
export type RecordProbeOutcomeOp = (params: RecordProbeOutcomeParams) => Promise<CredentialHealth>;

/** Follow a connection's rename: the key labelled `from` takes `to`. A key carrying any other label keeps it. */
export interface RelabelCredentialParams {
  readonly principal: Principal;
  readonly credentialId: UserCredentialId;
  readonly from: string;
  readonly to: string;
}

/** Rename the caller's key to follow its connection's rename; answered by credentials, asked by connection. */
export type RelabelCredentialOp = (params: RelabelCredentialParams) => Promise<void>;

/** WHY a credential is revoked — the ONE home of the vocabulary (`user_credentials.revoked_reason` derives
 *  its enum from this tuple, and `CredentialView` carries the member to the Connections pane). Read together
 *  with `revokedAt`: a null reason on a live row is "not revoked", never "revoked for an unknown cause" —
 *  every writer of `revokedAt` names its reason in the same statement (`setRevokedById` takes it as a
 *  required argument, so tsc enumerates the writer set).
 *
 *  The members are the three DISTINCT facts the user is owed, and they must not be collapsed: an
 *  `auth_failed` says the provider looked at the key and rejected it; `unreachable` says the endpoint never
 *  answered (the health probe's strike limit — evidence about a box being off, NOT about the key); `user`
 *  says the owner revoked it themselves. Telling someone "the provider rejected your key" when nothing ever
 *  answered is the exact product lie the honest `unchecked` health arm already exists to prevent. */
export const CRED_REVOKED_REASONS = ["auth_failed", "unreachable", "user"] as const;
export type CredRevokedReason = (typeof CRED_REVOKED_REASONS)[number];

/** The availability cause a bound row reads while its key is revoked, one per reason, so every surface says why. */
export const REVOKED_KEY_CAUSES = {
  ["auth_failed"]: "key-rejected",
  unreachable: "key-revoked-unreachable",
  user: "key-revoked-by-user",
} as const satisfies Record<CredRevokedReason, UnavailableCause>;
export type RevokedKeyCause = (typeof REVOKED_KEY_CAUSES)[CredRevokedReason];

const credRevokedReasonSchema = z.enum(CRED_REVOKED_REASONS);

/** The cause for a key revoked for `reason`. A stored reason this build cannot read, or none (a row that is not the
 *  caller's), names no cause it cannot prove: the row is `unavailable`. */
export function revokedKeyCause(reason: string | null): RevokedKeyCause | "unavailable" {
  const parsed = credRevokedReasonSchema.safeParse(reason);
  return parsed.success ? REVOKED_KEY_CAUSES[parsed.data] : "unavailable";
}

/** The credential read-model the `credentials.list`/`credentials.add` procedures return. It never carries a
 *  secret column (`ciphertext`/`iv`/`tag`) or the plaintext key; `toCredentialView` in the credentials domain
 *  is its only producer. STRICT, and installed as those procedures' tRPC output parser: an extra key fails the
 *  call as an internal error instead of reaching the browser or being stripped without a trace. */
export const credentialViewSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.userCredential),
  /** The provider REGISTRY id the key was sealed for (half the AAD). */
  provider: providerIdSchema,
  /** Nullable at the column; add always writes one (default "default"). */
  label: z.string().nullable(),
  revokedAt: z.number().nullable(),
  /** WHY it was revoked, so the Connections pane can say which of the three things happened instead of a
   *  bare Revoked chip. Non-null exactly when `revokedAt` is (both are written in one statement and cleared
   *  together) — a null here on a revoked row means a writer bypassed `setRevokedById`, and the surface
   *  renders NOTHING rather than guessing a cause. */
  revokedReason: z.enum(CRED_REVOKED_REASONS).nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type CredentialView = z.infer<typeof credentialViewSchema>;

/** The DEPLOYMENT's credential-storage capability (`storageStatus`) — `false` when no `CREDENTIALS_KEY` is
 *  configured, in which case every write verb refuses (`credentials_disabled`) and the UI must refuse the
 *  INPUT rather than collect a live secret into a form that cannot keep it. An object, not a bare boolean, so
 *  a future reason/remedy field is additive. */
export interface CredentialStorageStatus {
  readonly enabled: boolean;
}

export const credentialStorageStatusSchema = z.strictObject({ enabled: z.boolean() }) satisfies z.ZodType<CredentialStorageStatus>;

// Phantom `unique symbol` brand: an arbitrary `{ source, ... }` literal can't satisfy it, so the ONLY
// way to produce a `ResolvedCredential` is the domain `resolve.ts` factory's encapsulated cast.
declare const secretBrand: unique symbol;

declare const executionWitnessBrand: unique symbol;

/** Opaque evidence of the sealed credential admitted for one execution; only its owner can inspect it. */
export interface CredentialExecutionWitness {
  readonly [executionWitnessBrand]: true;
}

/** Keyless executions carry no credential evidence; keyed executions always carry both fields. */
export type CredentialExecutionEvidence =
  | { readonly credentialId: null; readonly executionWitness: null }
  | { readonly credentialId: UserCredentialId; readonly executionWitness: CredentialExecutionWitness };

/** The evidence of one keyed execution: a stored key and the material it sent. */
export type KeyedExecutionEvidence = Extract<CredentialExecutionEvidence, { credentialId: UserCredentialId }>;

/** Decrypted authority minted by the credentials domain after ownership and AAD verification. It carries no secret
 *  kind: whether the key is an API key, a setup token or a bearer is the provider row's `auth`, its one home. */
export type ResolvedSecret = { readonly [secretBrand]: true } & (
  | (Extract<CredentialExecutionEvidence, { credentialId: null }> & { readonly secret: null })
  | (KeyedExecutionEvidence & { readonly secret: string })
);

/** Project dispatched-key evidence without forwarding decrypted material to the strike-out operation. */
export function credentialExecutionEvidenceOf(secret: ResolvedSecret): CredentialExecutionEvidence {
  return secret.credentialId === null
    ? { credentialId: null, executionWitness: null }
    : { credentialId: secret.credentialId, executionWitness: secret.executionWitness };
}
