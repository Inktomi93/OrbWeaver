// Browser-session views, not agent-SDK prompt-cache lineage, and the ops other domains take from sessions. Tokens,
// token hashes, sealed OIDC credentials and a session's owning user id never cross this boundary. A login identity
// names how an account signs in and carries no credential.

import { withinHandleLength } from "@orb/kit/handle-key";
import type { ExternalId, Handle, SessionId, UserId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import type { UserKind, UserRoleState } from "#identity";
import { externalIdSchema, handleSchema } from "#identity";

/** One browser-session row as exposed to the admin device list. `revokedAt` is `null` while the device
 *  is live. Deliberately secret-free: no `tokenHash`/token/pepper/`userId`, and no `oidcIdToken*` column
 *  (that sealed blob has exactly ONE reader — the logout revoke — and is never projected). */
export interface SessionView {
  id: SessionId;
  lastSeenAt: number;
  expiresAt: number;
  revokedAt: number | null;
  userAgent: string | null;
}

// `.readonly()` keeps the wire type's readonly fields: the device list narrows `revokedAt` through a const alias,
// which TypeScript honours only on a readonly property.
export const sessionViewSchema = z
  .strictObject({
    id: typeIdSchema(ID_PREFIX.session),
    expiresAt: z.number(),
    lastSeenAt: z.number(),
    revokedAt: z.number().nullable(),
    userAgent: z.string().nullable(),
  })
  .readonly() satisfies z.ZodType<Readonly<SessionView>>;

/** Why a link claim bound nothing, read from settled durable state after the fact. `already-linked` = the row
 *  already carried exactly this subject (idempotent no-op); `not-found` = no such row; `target-bound` = the row
 *  is already bound to a DIFFERENT stable subject (bind-once refusal, never rebound); `subject-taken` = the
 *  subject already lives on another row. There is no `linked` arm: a bind that landed is reported by the claim
 *  statement's own non-empty `RETURNING`, never by a settlement read. */
export type UnclaimedLinkOutcome =
  | { readonly outcome: "already-linked" }
  | { readonly outcome: "not-found" }
  | { readonly outcome: "target-bound" }
  | { readonly outcome: "subject-taken" };

/** The sessions op that names a link refusal from settled state. It rethrows `failure` when durable state does
 *  not explain it, so a broken audit insert in the same batch surfaces as itself. */
export type SettleUnclaimedLink = (userId: UserId, externalId: ExternalId, failure?: unknown) => Promise<UnclaimedLinkOutcome>;

/** The current owner's id, or `undefined` before the first owner row exists. */
export type GetOwnerUserId = () => Promise<UserId | undefined>;

/** Is this a fresh local box whose owner row has no password yet (first-run setup pending)? */
export type OwnerNeedsPassword = () => Promise<boolean>;

/** A user's sessions for the admin device list. */
export type ListSessionsForUserOp = (userId: UserId) => Promise<SessionView[]>;

/** Revoke one session by id → WHOSE it was, or `null` if it was already revoked. The owner is what the entry tier
 *  evicts live sockets by. */
export type RevokeSessionOp = (sessionId: SessionId) => Promise<UserId | null>;

/** Revoke all of a user's live sessions → count revoked. */
export type RevokeAllSessionsForUserOp = (userId: UserId) => Promise<number>;

/** A `users` row's live principal-fields. `enabled` is a REPORT, not a gate: the caller decides what a disabled row means.
 *  `kind` is the one exception every caller shares: an `agent` row never becomes a `Principal` (D60). */
export interface UserPrincipalFields {
  role: UserRoleState;
  handle: Handle;
  externalId: ExternalId | null;
  enabled: boolean;
  kind: UserKind;
}

/** Resolve a bare row id → its live principal-fields, or `null` for an unknown id. */
export type LoadUserByIdOp = (userId: UserId) => Promise<UserPrincipalFields | null>;

/** Is this handle an `OWNER_HANDLES` seed key or a look-alike of one? No signup or admin mint may hold it. */
export type IsReservedSignupHandleOp = (handle: Handle) => boolean;

/** Mint or find the one agent principal a human owns (D60): a loginless `kind='agent'` row whose owner is
 *  `ownerUserId`, idempotent per owner. `null` when `ownerUserId` names no enabled human row, including an owner
 *  disabled after the mint. */
export type ProvisionAgentPrincipalOp = (ownerUserId: UserId) => Promise<UserId | null>;

/** The agent principal a human owns, minting none (D60). `null` when there is none, or the owner is no enabled human. */
export type FindAgentPrincipalOp = (ownerUserId: UserId) => Promise<UserId | null>;

/** Delete the agent principal a human owns, and its grants with it (D60). The deleted id, or `null` when there was none. */
export type DeleteAgentPrincipalOp = (ownerUserId: UserId) => Promise<UserId | null>;

/** Turn the agent principal a human owns on or off: its own `users.enabled`, D60's third switch. Only the owner's
 *  buddy toggle calls it. The agent's id, or `null` when the owner holds none. */
export type SetAgentPrincipalEnabledOp = (ownerUserId: UserId, enabled: boolean) => Promise<UserId | null>;

/** How an account signs in, as a backup names its maker: `sso` for an account bound to a stable SSO subject, `local`
 *  for every other account, which signs in by its handle. */
export const LOGIN_PROVIDERS = ["sso", "local"] as const;
export type LoginProvider = (typeof LOGIN_PROVIDERS)[number];

/** An account's login identity: its SSO subject and the identity provider that issued it, or its handle when it has no
 *  subject. Never a secret, a token or an email. `issuer` is the one the account recorded when its subject was bound,
 *  absent when no provider verified that subject. The handle is bounded before anyone computes its key (D257). */
export const loginIdentitySchema = z.discriminatedUnion("provider", [
  z.strictObject({ provider: z.literal("sso" satisfies LoginProvider), issuer: z.string().min(1).optional(), subject: externalIdSchema }),
  z.strictObject({ provider: z.literal("local" satisfies LoginProvider), handle: handleSchema.refine(withinHandleLength) }),
]);
export type LoginIdentity = z.infer<typeof loginIdentitySchema>;

/** The account a file says made it: its id on the box that wrote it, and its login identity, or `null` for a file
 *  written before files carried one. */
export interface RecordedAccount {
  readonly userId: UserId;
  readonly identity: LoginIdentity | null;
}

/** Why a file's recorded account is not the caller:
 *  - `id-held`: its id names another account on this box.
 *  - `no-identity`: the file carries no login identity to match by.
 *  - `made-by-sso-account`: the file's account signed in through SSO, and the caller signs in by handle.
 *  - `made-by-local-account`: the file's account signed in by handle, and the caller signs in through SSO.
 *  - `other-issuer`: the subject is the caller's, but another identity provider issued it.
 *  - `issuer-unknown`: the subject is the caller's, but no identity provider verified the caller's own subject.
 *  - `other-identity`: another subject or another handle. */
export const RECORDED_ACCOUNT_REFUSALS = [
  "id-held",
  "no-identity",
  "made-by-sso-account",
  "made-by-local-account",
  "other-issuer",
  "issuer-unknown",
  "other-identity",
] as const;
export type RecordedAccountRefusal = (typeof RECORDED_ACCOUNT_REFUSALS)[number];

export type RecordedAccountMatch = { readonly match: true } | { readonly match: false; readonly refusal: RecordedAccountRefusal };

/** The login identity of a human account on this box, or `null` for an unknown id or an agent row (D60). */
export type LoadLoginIdentityOp = (userId: UserId) => Promise<LoginIdentity | null>;

/** Whether `recorded` names the account `userId`: by id first, then by login identity. */
export type MatchRecordedAccountOp = (userId: UserId, recorded: RecordedAccount) => Promise<RecordedAccountMatch>;
