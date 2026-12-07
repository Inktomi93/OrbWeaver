// All db access for `user_credentials` (queries only). SecretBox seal/open happens in the verbs; this slot
// stores/reads the sealed bytes. `toCredentialView` is the only projection to the wire shape — it drops
// `ciphertext`/`iv`/`tag`.

import type { CredentialView, CredRevokedReason } from "@orb/contracts/credentials";
import type { ProviderId } from "@orb/contracts/inference";
import type { Db } from "@orb/db";
import { documentUploads, userCredentials } from "@orb/db";
import type { BatchStmt } from "@orb/db/query";
import { batchMany, fetchOwned } from "@orb/db/query";
import type { UserCredentialId, UserId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Sealed } from "#infra/crypto";
import type { CapturedCredentialExecution, CredentialExecutionStrike } from "../contract/execution-witness.ts";

type CredentialRow = typeof userCredentials.$inferSelect;

/** The revocation columns every un-revoke path nulls TOGETHER — a live row carrying a stale reason would tell
 *  the Connections pane a key was rejected when it currently works. Three writers spread it: the fresh insert,
 *  `replace`'s rotation (a new key voids the old rejection) and the explicit clear. */
const CLEARED_REVOCATION = { revokedAt: null, revokedReason: null } as const;

/** Owner-scoped fetch of one credential by id — `undefined` if missing/not-owned. */
export function fetchOwnedCredential(db: Db, ownerId: UserId, credentialId: UserCredentialId): Promise<CredentialRow | undefined> {
  return fetchOwned(db, userCredentials, credentialId, ownerId);
}

/** Every credential the user owns, ordered `(provider, createdAt)` for a stable list view. */
export function listOwnedCredentials(db: Db, ownerId: UserId): Promise<CredentialRow[]> {
  return db.select().from(userCredentials).where(eq(userCredentials.ownerId, ownerId)).orderBy(asc(userCredentials.provider), asc(userCredentials.createdAt));
}

/** The labels the owner already holds on this provider — `add` picks the next free one from them, so a new
 *  key never lands on an existing row. */
export async function listProviderLabels(db: Db, ownerId: UserId, provider: ProviderId): Promise<string[]> {
  const rows = await db
    .select({ label: userCredentials.label })
    .from(userCredentials)
    .where(and(eq(userCredentials.ownerId, ownerId), eq(userCredentials.provider, provider)));
  return rows.flatMap((row) => (row.label === null ? [] : [row.label]));
}

/** Whether any owner holds a key on this provider id. */
// an admin provider create asks whether any owner's sealed key still rides this id; only the boolean leaves, never a
// row, an owner or a count. Ends if a non-admin door calls this or the answer starts carrying a row.
export async function anyCredentialNamesProvider(db: Db, provider: ProviderId): Promise<boolean> {
  const rows = await db.select({ id: userCredentials.id }).from(userCredentials).where(eq(userCredentials.provider, provider)).limit(1);
  return rows.length > 0;
}

/** Rotate the sealed secret in place (preserve id; CLEAR revocation — a fresh key voids it). OWNER-SCOPED:
 *  the credentialId is caller-supplied (`replace`), so the owner is a query predicate and a foreign id
 *  matches no row. */
export function rotateSealed(
  db: Db,
  args: {
    readonly ownerId: UserId;
    readonly credentialId: UserCredentialId;
    readonly sealed: Sealed;
    readonly now: number;
  },
): Promise<unknown> {
  const owned = and(eq(userCredentials.id, args.credentialId), eq(userCredentials.ownerId, args.ownerId));
  // A new secret may belong to another account, which cannot read the old account's uploaded documents, so the stored
  // file ids go in the same write; a turn after the rotation uploads under the new key.
  return db.batch(
    batchMany([
      db
        .update(userCredentials)
        .set({ ciphertext: args.sealed.ciphertext, iv: args.sealed.iv, tag: args.sealed.tag, ...CLEARED_REVOCATION, updatedAt: args.now })
        .where(owned),
      // The verb read the row as the owner's before the rotation, and a credential id names one row.
      db.delete(documentUploads).where(eq(documentUploads.credentialId, args.credentialId)),
    ]),
  );
}

/** Keep a parsed upload's file id only while the credential still holds the material that uploaded it. One statement, so
 *  a replace that lands first (and drops the credential's ids) leaves the late id unwritten rather than under a key that
 *  may sign in to another account. */
export function insertUploadHoldingMaterial(
  db: Db,
  captured: CapturedCredentialExecution,
  upload: Pick<typeof documentUploads.$inferInsert, "contentHash" | "purpose" | "fileId" | "createdAt">,
): BatchStmt {
  return db
    .insert(documentUploads)
    .select(
      db
        .select({
          credentialId: userCredentials.id,
          contentHash: sql<string>`${upload.contentHash}`.as("content_hash"),
          purpose: sql<typeof upload.purpose>`${upload.purpose}`.as("purpose"),
          fileId: sql<string>`${upload.fileId}`.as("file_id"),
          createdAt: sql<number>`${upload.createdAt}`.as("created_at"),
        })
        .from(userCredentials)
        .where(and(eq(userCredentials.id, captured.credentialId), eq(userCredentials.ownerId, captured.ownerId), holdsMaterial(captured.sealed))),
    )
    .onConflictDoNothing();
}

/** Insert a fresh sealed credential row. Throws the driver's constraint error when the label's slot is taken
 *  (`user_credentials_owner_provider_label_unique`, the loser of two concurrent adds); `add` classifies it
 *  via `isConstraintViolation`. */
export function insertSealed(
  db: Db,
  args: {
    readonly id: UserCredentialId;
    readonly ownerId: UserId;
    readonly provider: ProviderId;
    readonly label: string;
    readonly sealed: Sealed;
    readonly now: number;
  },
): Promise<unknown> {
  return db.insert(userCredentials).values({
    id: args.id,
    ownerId: args.ownerId,
    provider: args.provider,
    label: args.label,
    ciphertext: args.sealed.ciphertext,
    iv: args.sealed.iv,
    tag: args.sealed.tag,
    ...CLEARED_REVOCATION,
    createdAt: args.now,
    updatedAt: args.now,
  });
}

/** Set one credential's label (owner-scoped). */
export function setLabelOwned(
  db: Db,
  args: { readonly ownerId: UserId; readonly credentialId: UserCredentialId; readonly label: string; readonly now: number },
): Promise<unknown> {
  return db
    .update(userCredentials)
    .set({ label: args.label, updatedAt: args.now })
    .where(and(eq(userCredentials.id, args.credentialId), eq(userCredentials.ownerId, args.ownerId)));
}

/** Delete a credential (owner-scoped). `user_connections.credential_id` SET-NULLs (the connection survives
 *  as `no-connection` until re-keyed). */
export function deleteOwnedCredential(db: Db, ownerId: UserId, credentialId: UserCredentialId): Promise<unknown> {
  return db.delete(userCredentials).where(and(eq(userCredentials.id, credentialId), eq(userCredentials.ownerId, ownerId)));
}

/** Mark a credential revoked — OWNER-SCOPED, every revoke path. Idempotent (a re-revoke re-stamps).
 *
 *  The scope is a QUERY PREDICATE, not a claim about today's callers: a claim about call sites is one the next
 *  wiring inherits nothing of (`injected-op-caller-param`), while a credentialId the owner does not hold matches
 *  zero rows whoever calls.
 *
 *  RETURNS THE MATCHED IDS so a caller that did NOT pre-prove ownership can tell "revoked" from "matched
 *  nothing" (the strike-out reports the miss; the pre-fetching callers ignore it).
 *
 *  `reason` is REQUIRED, not optional: `revoked_at` and `revoked_reason` are written in one statement at every
 *  call site, so "revoked with no reason" is unrepresentable rather than merely discouraged (the writer-set
 *  discipline a stated column biconditional actually needs — a convention the next `.set()` can forget is
 *  worth nothing). Its inverse is {@link CLEARED_REVOCATION}. */
export function setRevokedById(
  db: Db,
  args: { readonly ownerId: UserId; readonly credentialId: UserCredentialId; readonly revokedAt: number; readonly reason: CredRevokedReason },
): Promise<{ id: UserCredentialId }[]> {
  return db
    .update(userCredentials)
    .set({ revokedAt: args.revokedAt, revokedReason: args.reason, updatedAt: args.revokedAt })
    .where(and(eq(userCredentials.id, args.credentialId), eq(userCredentials.ownerId, args.ownerId)))
    .returning({ id: userCredentials.id });
}

// The row still holds the sealed material an execution sent; a replace re-seals under a fresh IV, so it never matches.
function holdsMaterial(sealed: Readonly<Sealed>): SQL | undefined {
  return and(eq(userCredentials.ciphertext, sealed.ciphertext), eq(userCredentials.iv, sealed.iv), eq(userCredentials.tag, sealed.tag));
}

/** Apply rejection only to the dispatched material; a same-id replacement remains untouched atomically. */
export function strikeCredentialExecution(db: Db, captured: CapturedCredentialExecution, revokedAt: number): Promise<CredentialExecutionStrike[]> {
  const sameMaterial = holdsMaterial(captured.sealed);
  return db
    .update(userCredentials)
    .set({
      revokedAt: sql`case when ${sameMaterial} then ${revokedAt} else ${userCredentials.revokedAt} end`,
      revokedReason: sql`case when ${sameMaterial} then ${"auth_failed" satisfies CredRevokedReason} else ${userCredentials.revokedReason} end`,
      updatedAt: sql`case when ${sameMaterial} then ${revokedAt} else ${userCredentials.updatedAt} end`,
    })
    .where(and(eq(userCredentials.id, captured.credentialId), eq(userCredentials.ownerId, captured.ownerId)))
    .returning({ applied: sql`case when ${sameMaterial} then 1 else 0 end`.mapWith(Boolean) });
}

/** Clear a revocation only while the row holds the material an accepted execution sent: an answer about a replaced key
 *  says nothing about its replacement. Returns the row it cleared, none when the key changed first. */
export function clearRevokedExecution(db: Db, captured: CapturedCredentialExecution, now: number): Promise<{ id: UserCredentialId }[]> {
  return db
    .update(userCredentials)
    .set({ ...CLEARED_REVOCATION, updatedAt: now })
    .where(and(eq(userCredentials.id, captured.credentialId), eq(userCredentials.ownerId, captured.ownerId), holdsMaterial(captured.sealed)))
    .returning({ id: userCredentials.id });
}

/** Whether a fetched row still holds the material an execution sent. */
export function holdsExecutionMaterial(row: Pick<CredentialRow, "ciphertext" | "iv" | "tag">, captured: CapturedCredentialExecution): boolean {
  return row.ciphertext === captured.sealed.ciphertext && row.iv === captured.sealed.iv && row.tag === captured.sealed.tag;
}

/** Clear a revocation (owner-scoped) — the user knows the key is good again. */
export function clearRevokedOwned(db: Db, ownerId: UserId, credentialId: UserCredentialId, now: number): Promise<unknown> {
  return db
    .update(userCredentials)
    .set({ ...CLEARED_REVOCATION, updatedAt: now })
    .where(and(eq(userCredentials.id, credentialId), eq(userCredentials.ownerId, ownerId)));
}

/** Project a row to the wire-shape `CredentialView` — drops every secret field. */
export function toCredentialView(row: CredentialRow): CredentialView {
  return {
    id: row.id,
    provider: row.provider,
    label: row.label,
    revokedAt: row.revokedAt,
    revokedReason: row.revokedReason,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
