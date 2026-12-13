import type { UserKind, UserRole } from "@orb/contracts/identity";
import { OWNER_ROLES } from "@orb/contracts/identity";
import type { Db } from "@orb/db";
import { UNVERIFIED_SUBJECT_ISSUER, users } from "@orb/db";
import type { AwaitableBatchStmt } from "@orb/db/query";
import type { BootDatabaseHandle, DatabaseHandle } from "@orb/db/wiring";
import { bootDatabaseForOwner, databaseForOwner } from "@orb/db/wiring-owner";
import { handleKey } from "@orb/kit/handle-key";
import type { ExternalId, Handle, UserId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import { and, eq, inArray, isNotNull, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { ProvisionCandidate, SsoSubject } from "../contract/results.ts";

const agentOwner = alias(users, "agent_owner");

// The `users`-row resolution queries. Lookups for `ensureUser` (by handle) + `provisionIdentity` (by
// subject and its issuer, then handle). Race-tolerant inserts via `onConflictDoNothing`. Timestamps arrive as params.

/** A fresh users row (the verb mints the id + derives the role). `enabled` defaults true at the schema. */
interface UserInsert {
  id: UserId;
  handle: Handle;
  subject: SsoSubject | null;
  email: string | null;
  role: UserRole;
  enabled: boolean;
  createdAt: number;
}

/** The provision-UPDATE patch: rename `handle`, link a newly-seen subject, refresh `email`, re-derive
 *  `role` (only under the re-derive policy). `enabled` is NEVER patched (a disabled user can't re-enable by
 *  login). */
interface UserPatch {
  handle?: Handle;
  subject?: SsoSubject;
  email?: string;
  role?: UserRole;
}

// SECURITY: a subject is the pair of its id and the provider that issued it. Every write stores both and every
// match compares both, so a box that changes identity providers never reads an old subject as the new provider's,
// and a proxy-asserted uid never equals a verified subject of the same text.
function storedIssuer(issuer: SsoSubject["externalIssuer"]): string {
  return issuer ?? UNVERIFIED_SUBJECT_ISSUER;
}

function subjectColumns(subject: SsoSubject): { externalId: ExternalId; externalIssuer: string } {
  return { externalId: subject.externalId, externalIssuer: storedIssuer(subject.externalIssuer) };
}

/** The one subject match: the id and its issuer. A row bound before issuers were recorded holds NULL and matches
 *  nothing; the boot issuer backfill leaves no such row. */
export function holdsSubject(subject: SsoSubject): SQL {
  return sql`${users.externalId} = ${subject.externalId} and ${users.externalIssuer} = ${storedIssuer(subject.externalIssuer)}`;
}

// A matched row with its stored issuer read back: the unverified marker reads as no provider.
function candidateOf(row: ProvisionCandidate | undefined): ProvisionCandidate | undefined {
  return row === undefined ? undefined : { ...row, externalIssuer: row.externalIssuer === UNVERIFIED_SUBJECT_ISSUER ? null : row.externalIssuer };
}

const PROVISION_COLS = {
  id: users.id,
  handle: users.handle,
  externalId: users.externalId,
  externalIssuer: users.externalIssuer,
  email: users.email,
  role: users.role,
  enabled: users.enabled,
  kind: users.kind,
} as const;

// SECURITY (D60): a handle reaches these lookups from a login form, a proxy header or an IdP claim, and an agent
// principal's row holds a handle too. Matching only humans keeps every handle-keyed sign-in, provisioning and
// invite lookup from resolving to an agent, so no request path can mint a `Principal` for one. The handle-key
// collision reads stay unfiltered on purpose: an agent's handle still blocks a human look-alike.
function signsInByHandle(handle: Handle): SQL | undefined {
  return and(eq(users.handle, handle), eq(users.kind, "human"));
}

/** Trusted boot convenience seeding covers every human account, disabled ones included. An agent row (D60) is never a
 *  `Principal`, so no one could use the connections a seed would write for it. */
export function createListSeedAccountIds(input: BootDatabaseHandle): () => Promise<readonly UserId[]> {
  const db = bootDatabaseForOwner(input);
  return async () => (await db.select({ id: users.id }).from(users).where(eq(users.kind, "human"))).map((row) => row.id);
}

/** Any account's password depends on the current pepper, not merely the owner's credential. */
export async function hasSessionSecretPasswordDependents(db: Db): Promise<boolean> {
  const rows = await db.select({ id: users.id }).from(users).where(isNotNull(users.passwordHash)).limit(1);
  return rows.length > 0;
}

/** The boot seed reconciles the singleton's trusted environment handle before ensuring that handle. */
export async function selectBootstrapOwner(db: Db): Promise<Pick<typeof users.$inferSelect, "id" | "handle"> | undefined> {
  const rows = await db.select({ id: users.id, handle: users.handle }).from(users).where(inArray(users.role, OWNER_ROLES)).limit(1);
  return rows.at(0);
}

/** A boot seed-key move may not take another account's handle, including a confusable equivalent. */
export async function selectBootstrapHandleConflict(db: Db, handle: Handle, ownerId: UserId): Promise<UserId | undefined> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.handleKey, handleKey(handle)), ne(users.id, ownerId)))
    .limit(1);
  return rows.at(0)?.id;
}

/** Only trusted boot repairs the owner role or a disabled owner; a healthy seeded row is unchanged. */
export async function backfillBootstrapOwner(db: Db, userId: UserId): Promise<void> {
  await db
    .update(users)
    .set({ role: "owner", enabled: true })
    .where(and(eq(users.id, userId), or(notInArray(users.role, [...OWNER_ROLES]), eq(users.enabled, false))));
}

/** Avoid hashing the optional boot password again after the credential was claimed. */
export async function selectBootstrapPasswordHash(db: Db, userId: UserId): Promise<string | null | undefined> {
  const rows = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, userId)).limit(1);
  return rows.at(0)?.passwordHash;
}

/** A later self-rotated password cannot be overwritten by a reboot or a concurrent first claim. */
export async function claimBootstrapPassword(db: Db, userId: UserId, passwordHash: string): Promise<boolean> {
  const result = await db
    .update(users)
    .set({ passwordHash })
    .where(and(eq(users.id, userId), isNull(users.passwordHash)));
  return result.rowsAffected > 0;
}

/** `authenticate` lookup: the local-login credential row for a handle. `passwordHash` is null for
 *  an SSO-only row (fails verification against the dummy hash — never a fast reject). */
export async function selectAuthByHandle(db: Db, handle: Handle): Promise<{ id: UserId; passwordHash: string | null; enabled: boolean } | undefined> {
  const rows = await db.select({ id: users.id, passwordHash: users.passwordHash, enabled: users.enabled }).from(users).where(signsInByHandle(handle)).limit(1);
  return rows.at(0);
}

/** `loadUserById` lookup: the live row for a bare user id. */
export async function selectForProvisionById(db: Db, id: UserId): Promise<ProvisionCandidate | undefined> {
  const rows = await db.select(PROVISION_COLS).from(users).where(eq(users.id, id)).limit(1);
  return candidateOf(rows.at(0));
}

/** A user's account handle, or null for a gone id — the display fallback the persona domain's user-publics
 *  op reads through an injected op (sessions owns the `users` read). */
export async function selectHandleById(input: DatabaseHandle, id: UserId): Promise<Handle | null> {
  const db = databaseForOwner(input);
  const rows = await db.select({ handle: users.handle }).from(users).where(eq(users.id, id)).limit(1);
  return rows.at(0)?.handle ?? null;
}

/** The account handles of `ids` in one read; a gone id is absent. Empty input asks nothing. */
export async function selectHandlesByIds(input: DatabaseHandle, ids: readonly UserId[]): Promise<{ readonly id: UserId; readonly handle: Handle }[]> {
  const db = databaseForOwner(input);
  return ids.length === 0
    ? []
    : await db
        .select({ id: users.id, handle: users.handle })
        .from(users)
        .where(inArray(users.id, [...ids]));
}

/** `ensureUser` lookup by handle. */
export async function selectIdByHandle(db: Db, handle: Handle): Promise<UserId | undefined> {
  const rows = await db.select({ id: users.id }).from(users).where(signsInByHandle(handle)).limit(1);
  return rows.at(0)?.id;
}

/** The current owner's id, or `undefined` if none exists yet. `provisionIdentity` reads this to enforce the
 *  "exactly one owner" singleton before a policy-matching second login writes `role=owner`. */
export async function selectOwnerUserId(db: Db): Promise<UserId | undefined> {
  const rows = await db.select({ id: users.id }).from(users).where(inArray(users.role, OWNER_ROLES)).limit(1);
  return rows.at(0)?.id;
}

/** `provisionIdentity` lookup by the stable SSO subject (the rename-safe key) and the provider that issued it. */
export async function selectForProvisionBySubject(db: Db, subject: SsoSubject): Promise<ProvisionCandidate | undefined> {
  const rows = await db.select(PROVISION_COLS).from(users).where(holdsSubject(subject)).limit(1);
  return candidateOf(rows.at(0));
}

/** The row holding this subject id under any issuer: the holder `users_external_id_unique` names when a bind
 *  conflicts. A diagnosis read only; it never decides which account a login is. */
export async function selectIdByExternalId(db: Db, externalId: ExternalId): Promise<UserId | undefined> {
  const rows = await db.select({ id: users.id }).from(users).where(eq(users.externalId, externalId)).limit(1);
  return rows.at(0)?.id;
}

/** `provisionIdentity` / `ensureUser` lookup by handle (single-user rows / first SSO login of an existing
 *  handle). */
export async function selectForProvisionByHandle(db: Db, handle: Handle): Promise<ProvisionCandidate | undefined> {
  const rows = await db.select(PROVISION_COLS).from(users).where(signsInByHandle(handle)).limit(1);
  return candidateOf(rows.at(0));
}

/** MS-W1 collision detection: does any existing row already carry this email? `email` is a MUTABLE, non-key
 *  attribute (no UNIQUE) — this read is used ONLY to HARD-DENY a colliding JIT (never to LINK by email, which
 *  is the OpenWebUI W1 takeover). Returns the first matching row id, or undefined. */
export async function selectUserIdByEmail(db: Db, email: string): Promise<UserId | undefined> {
  const rows = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  return rows.at(0)?.id;
}

/** Race-tolerant insert: `onConflictDoNothing` on any unique column (handle, its key, externalId) absorbs a
 *  concurrent first-login loser; the verb re-reads to return the canonical row. The key is derived here, so
 *  no caller writes a handle without it. */
export async function insertUser(db: Db, { subject, ...row }: UserInsert): Promise<void> {
  await db
    .insert(users)
    .values({ ...row, ...(subject === null ? {} : subjectColumns(subject)), handleKey: handleKey(row.handle) })
    .onConflictDoNothing();
}

// D257 — the one handle-key match: the pre-checks below and both signup inserts' NOT EXISTS read it, so
// the read and the race guard compare the same key.
function holdsHandleKeyOf(handle: Handle): SQL {
  return sql`${users.handleKey} = ${handleKey(handle)}`;
}

/** D257 — does any row carry this handle's key (any case, any confusable)? The local signup route's check
 *  before any password hashing and the pending-join confirm's check before it plans; each account insert
 *  repeats it inside the batch. */
export async function selectHandleKeyTaken(db: Db, handle: Handle): Promise<boolean> {
  return (await selectIdByHandleKey(db, handle)) !== undefined;
}

/** The kind of the row holding this handle's key, if any: a first-login insert that missed names an agent holder apart. */
export async function selectHandleKeyHolderKind(db: Db, handle: Handle): Promise<UserKind | undefined> {
  const rows = await db.select({ kind: users.kind }).from(users).where(holdsHandleKeyOf(handle)).limit(1);
  return rows.at(0)?.kind;
}

/** The row holding this handle's key, if any: `provisionIdentity` refuses to rename a row onto another's key. */
export async function selectIdByHandleKey(db: Db, handle: Handle): Promise<UserId | undefined> {
  const rows = await db.select({ id: users.id }).from(users).where(holdsHandleKeyOf(handle)).limit(1);
  return rows.at(0)?.id;
}

/**
 * D259 — the signup account insert, UNEXECUTED, for the caller's batch. It writes a `user`-role human with the
 * password hash only where `admission` holds and no row carries the handle's key. There is no
 * `onConflictDoNothing`: a key race throws and rolls the whole batch back, never a silent no-op a
 * later statement could misread. The values are positional over the table's declared column order (the
 * `buildAuditStatementIfPrecedingWrote` precedent), so a new `users` column is a loud column-count error.
 */
export function insertSignupUserStatement(
  db: Db,
  row: { readonly id: UserId; readonly handle: Handle; readonly passwordHash: string; readonly at: number },
  admission: SQL,
): AwaitableBatchStmt<{ id: UserId }[]> {
  return db
    .insert(users)
    .select(
      sql`select ${row.id}, ${row.handle}, ${handleKey(row.handle)}, null, null, null, 'user', 1, ${row.passwordHash}, 'human', null, ${row.at} where ${admission} and not exists (select 1 from ${users} where ${holdsHandleKeyOf(row.handle)})`,
    )
    .returning({ id: users.id });
}

/** The SSO signup account a pending-join confirm writes (D259). */
interface PendingSignupAccount {
  readonly id: UserId;
  readonly handle: Handle;
  readonly subject: SsoSubject;
  readonly email: string | null;
  readonly role: UserRole;
  readonly enabled: boolean;
  readonly at: number;
}

/**
 * D259 — the OIDC pending-join confirm's account insert, UNEXECUTED, for chat's batch. It binds the subject on
 * a NEW row only, decided by `decideProvision` (the verb keeps only an insert), and writes only where the
 * pending take before it deleted a row (`changes() > 0`), `admission` (chat's opaque invite predicate) holds,
 * no row carries the handle's key (so a stranger's handle is never a case variant or look-alike of a member's)
 * and no row carries the email. Handle, key, subject and owner races are the unique indexes' job: there is no
 * `onConflictDoNothing`, so a race throws and rolls the batch back.
 * Positional over the declared column order, like {@link insertSignupUserStatement}.
 */
export function insertPendingSignupUserStatement(db: Db, row: PendingSignupAccount, admission: SQL): AwaitableBatchStmt<{ id: UserId }[]> {
  const emailFree = row.email === null ? sql`1 = 1` : sql`not exists (select 1 from ${users} where ${users.email} = ${row.email})`;
  return db
    .insert(users)
    .select(
      sql`select ${row.id}, ${row.handle}, ${handleKey(row.handle)}, ${row.subject.externalId}, ${storedIssuer(row.subject.externalIssuer)}, ${row.email}, ${row.role}, ${row.enabled ? 1 : 0}, null, 'human', null, ${row.at} where changes() > 0 and ${admission} and not exists (select 1 from ${users} where ${holdsHandleKeyOf(row.handle)}) and ${emailFree}`,
    )
    .returning({ id: users.id });
}

/** D257 — admin's local-account mint, UNEXECUTED, for its audited batch: a human with a password hash and the
 *  handle's key. No `onConflictDoNothing`: a handle or key race throws, and admin names it `user_exists`. */
export function insertLocalUserStatement(
  db: Db,
  row: { readonly id: UserId; readonly handle: Handle; readonly role: UserRole; readonly passwordHash: string; readonly at: number },
): AwaitableBatchStmt<{ id: UserId }[]> {
  return db
    .insert(users)
    .values({
      id: row.id,
      handle: row.handle,
      handleKey: handleKey(row.handle),
      role: row.role,
      kind: "human",
      passwordHash: row.passwordHash,
      createdAt: row.at,
    })
    .returning({ id: users.id });
}

/**
 * D60 — the agent principal mint: a loginless `kind='agent'` row owned by `ownerUserId`, written only where the
 * owner is an enabled human and owns no agent yet. SQLite serializes writers, so of two concurrent mints the
 * second meets the first's row in its own `NOT EXISTS` and writes nothing; the verb then reads the winner.
 * `users_agent_shape` holds the loginless shape below this statement. There is no `onConflictDoNothing`: a
 * handle-key collision throws instead of reading as a lost race. Positional over the declared column order,
 * like {@link insertSignupUserStatement}.
 */
export async function insertAgentPrincipal(
  db: Db,
  row: { readonly id: UserId; readonly handle: Handle; readonly ownerUserId: UserId; readonly at: number },
): Promise<void> {
  await db
    .insert(users)
    .select(
      sql`select ${row.id}, ${row.handle}, ${handleKey(row.handle)}, null, null, null, 'user', 1, null, 'agent', ${row.ownerUserId}, ${row.at} where exists (select 1 from ${users} where ${users.id} = ${row.ownerUserId} and ${users.kind} = 'human' and ${users.enabled} = 1) and not exists (select 1 from ${users} where ${users.ownerUserId} = ${row.ownerUserId} and ${users.kind} = 'agent')`,
    );
}

/** D60 — the id of the agent principal `ownerUserId` owns, while that owner is an enabled human. A disabled owner's
 *  agent row stays, and this read hides it, as the mint's insert guard does. */
export async function selectAgentPrincipalId(db: Db, ownerUserId: UserId): Promise<UserId | undefined> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .innerJoin(agentOwner, eq(agentOwner.id, users.ownerUserId))
    .where(and(eq(users.ownerUserId, ownerUserId), eq(users.kind, "agent"), eq(agentOwner.kind, "human"), eq(agentOwner.enabled, true)))
    .limit(1);
  return rows.at(0)?.id;
}

/** D60 — delete the agent row `ownerUserId` owns, whatever the owner's standing; its grants cascade by FK. */
export async function deleteAgentPrincipalRow(db: Db, ownerUserId: UserId): Promise<UserId | undefined> {
  const rows = await db
    .delete(users)
    .where(and(eq(users.ownerUserId, ownerUserId), eq(users.kind, "agent")))
    .returning({ id: users.id });
  return rows.at(0)?.id;
}

/** D60 — set `users.enabled` on the agent row `ownerUserId` owns, and nothing else. Keyed on the owner and the
 *  `agent` kind, so no human row is ever reached. */
export async function updateAgentPrincipalEnabled(db: Db, ownerUserId: UserId, enabled: boolean): Promise<UserId | undefined> {
  const rows = await db
    .update(users)
    .set({ enabled })
    .where(and(eq(users.ownerUserId, ownerUserId), eq(users.kind, "agent")))
    .returning({ id: users.id });
  return rows.at(0)?.id;
}

/** The provision UPDATE — only the supplied keys change (`enabled` is never among them). A handle change
 *  writes its key with it. */
export async function updateUser(db: Db, id: UserId, { subject, ...patch }: UserPatch): Promise<void> {
  await db
    .update(users)
    .set({
      ...patch,
      ...(patch.handle === undefined ? {} : { handleKey: handleKey(patch.handle) }),
      ...(subject === undefined ? {} : subjectColumns(subject)),
    })
    .where(eq(users.id, id));
}

/** THE ONE atomic externalId claim (U1 — both sanctioned capabilities bind through this single statement).
 *  The unbound test rides INSIDE the UPDATE (`WHERE id = ? AND external_id IS NULL`), so a concurrent rebind
 *  cannot slip between a read and the write; `users_external_id_unique` arbitrates claims by DIFFERENT rows.
 *  EMPTY rows back means this call did not bind — the row is gone, already carries a subject, or another
 *  writer won it — and the caller settles WHY from durable state.
 *
 *  UNEXECUTED and awaitable ({@link AwaitableBatchStmt}, the `revokeAllForUserStatement` shape): `await` it
 *  to run it standalone (`provisionIdentity`'s owner-flip bind), or hand it to a `db.batch` so the bind
 *  commits with its caller's other statements (the admin link's audit row). One statement either way
 *  — never a second spelling of the claim. */
export function claimExternalIdIfUnbound(db: Db, id: UserId, subject: SsoSubject): AwaitableBatchStmt<{ id: UserId }[]> {
  return db
    .update(users)
    .set(subjectColumns(subject))
    .where(and(eq(users.id, id), isNull(users.externalId)))
    .returning({ id: users.id });
}

/**
 * The boot issuer backfill: record `issuer`, the provider this box's sign-in verifies, on every subject bound before
 * issuers were recorded, and the unverified marker when the box verifies none. Every later write records an issuer,
 * so this labels only rows from before the column and is a no-op on every boot after the first. Returns how many rows
 * it labelled.
 */
export async function backfillSubjectIssuers(input: BootDatabaseHandle, issuer: SsoSubject["externalIssuer"]): Promise<number> {
  const result = await bootDatabaseForOwner(input)
    .update(users)
    .set({ externalIssuer: storedIssuer(issuer) })
    .where(and(isNotNull(users.externalId), isNull(users.externalIssuer)));
  return result.rowsAffected;
}

/** B4 first-run: the owner row's password state — whether the singleton `role='owner'` row already carries
 *  a local password. `undefined` when there is no owner row (pre-seed). Drives the `localFirstRun` config
 *  flag: `hasPassword === false` ⇒ a fresh local box awaiting its in-app owner-password setup. */
export async function selectOwnerPasswordState(db: Db): Promise<{ hasPassword: boolean } | undefined> {
  const rows = await db.select({ passwordHash: users.passwordHash }).from(users).where(inArray(users.role, OWNER_ROLES)).limit(1);
  const row = rows.at(0);
  if (row === undefined) {
    return;
  }
  return { hasPassword: row.passwordHash !== null };
}

/** B4 first-run: ONE-SHOT owner-password claim. Atomically writes the hash onto the owner row ONLY when its
 *  `password_hash IS NULL` (`WHERE role='owner' AND password_hash IS NULL RETURNING id`), so it can never
 *  overwrite an already-set owner credential (that is `admin.resetPassword`'s owner-gated job) and two
 *  concurrent first-run POSTs can never both win. Returns the owner `UserId` iff this call set the password,
 *  else `undefined` (already claimed / no owner row). */
export async function claimOwnerPasswordIfUnset(db: Db, passwordHash: string): Promise<UserId | undefined> {
  const updated = await db
    .update(users)
    .set({ passwordHash })
    .where(and(inArray(users.role, OWNER_ROLES), isNull(users.passwordHash)))
    .returning({ id: users.id });
  return updated.at(0)?.id;
}

/** The UNEXECUTED operator reset of the owner row's local password: it matches only while `userId` still holds the
 *  owner role, so the batch's `changes()`-guarded audit row records a write that happened. */
export function setOwnerPasswordStatement(db: Db, userId: UserId, passwordHash: string): AwaitableBatchStmt<{ id: UserId }[]> {
  return db
    .update(users)
    .set({ passwordHash })
    .where(and(eq(users.id, userId), inArray(users.role, OWNER_ROLES)))
    .returning({ id: users.id });
}
