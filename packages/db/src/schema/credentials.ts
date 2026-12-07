// schema/credentials — the per-user encrypted credential store (producer: domain/credentials), and the documents a
// server parsed under each key. A row is a sealed secret with a label; which key a turn uses is the connection's
// `credentialId`, so a row carries no active flag.
//
// AES-256-GCM AAD invariant (load-bearing): the at-rest ciphertext is bound to `${userId}|${provider}`, byte-identical.
// The AAD is a domain concern (`packages/server/src/domain/credentials/persistence/aad.ts`, never a column), but the
// `provider` column is its binding half, so a respelled provider id fails the GCM decrypt. The secret material lives in
// `ciphertext`/`iv`/`tag`; `CredentialView` never exposes them.

import { CRED_REVOKED_REASONS } from "@orb/contracts/credentials";
import type { ProviderId } from "@orb/contracts/inference";
import { DOCUMENT_PARSE_PURPOSES } from "@orb/contracts/inference";
import type { UserCredentialId, UserId } from "@orb/kit/ids";
import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { nulFreeText, stampColumn } from "../custom-types/index.ts";
import { checkList } from "../query/check-list.ts";
import { users } from "./users.ts";

export const userCredentials = sqliteTable(
  "user_credentials",
  {
    id: nulFreeText("id").$type<UserCredentialId>().primaryKey(),
    // The owning user (D23 — KEEP ownerId; credentials are single-owned). Hard-deleting the user
    // takes their secrets with them.
    ownerId: nulFreeText("owner_id")
      .$type<UserId>()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // The provider REGISTRY id (`ProviderId`, inference program §5.3c class 2) — validated at the domain against
    // the registry, CHECK-free because plugin rows are runtime data. It is HALF THE AAD, so a respelling
    // orphans the ciphertext by construction.
    provider: nulFreeText("provider").$type<ProviderId>().notNull(),
    // AES-256-GCM at-rest secret material (AAD = `${userId}|${provider}`, supplied by the domain).
    ciphertext: nulFreeText("ciphertext").notNull(),
    iv: nulFreeText("iv").notNull(),
    tag: nulFreeText("tag").notNull(),
    // Set when the credential is revoked; null = live. THE POLICY (wired end to end — adapter
    // `ProviderErrorKind` → post-generation hook → this row → the Connections pane): ONE provider
    // `auth_failed` revokes (there is no strike COUNTER on this table and none is wanted — a key the
    // provider has rejected is dead now, not on the third try); the health probe's 3-strike UNREACHABLE
    // limit and an explicit user revoke are the other two writers. No `rate_limit`/`billing`/`moderation`/
    // `forbidden`/network/server failure ever revokes.
    revokedAt: integer("revoked_at"),
    // WHICH of those wrote `revoked_at`, so the pane can say "the provider rejected it" vs "you revoked it"
    // instead of a bare Revoked chip. Derives `CRED_REVOKED_REASONS` (never re-spelled). Written in the same
    // statement as `revokedAt` and cleared with it (`setRevokedById` requires it; `CLEARED_REVOCATION` nulls
    // the pair at every clear site) — the pairing is a property of the writer SET, enforced by tsc (`pnpm typecheck`).
    revokedReason: text("revoked_reason", { enum: CRED_REVOKED_REASONS }),
    // User-facing label (also the seam API tokens reuse).
    label: nulFreeText("label"),
    createdAt: stampColumn("created_at"),
    updatedAt: stampColumn("updated_at"),
  },
  (table) => [
    // Owner-scoped reads (fetchOwned / list).
    index("user_credentials_owner_idx").on(table.ownerId),
    // One slot per label: two concurrent adds that both read a label as free cannot both store it, so the
    // later insert collides and `add` takes the next free label.
    uniqueIndex("user_credentials_owner_provider_label_unique").on(table.ownerId, table.provider, table.label),
    // The tuple is CHECK-bound like every other closed enum column (D34 form); the TS
    // `enum:` alone never reached SQLite, and the schema pin that asserted a refusal passed on nothing.
    check("user_credentials_revoked_reason_check", sql.raw(`revoked_reason is null or revoked_reason in (${checkList(CRED_REVOKED_REASONS)})`)),
  ],
);

// document_uploads — one document a server parsed at upload, under the key that uploaded it (producer: domain/credentials,
// injected into the inference runtime). The server bills the parse once per upload and serves the parsed text to any
// request that names the returned file id, so a turn that sends the same bytes on the same key reads the stored id
// instead of paying again, after a restart too. The file belongs to the key's account: CASCADE drops the rows with a
// deleted key, and replacing a key's secret drops them too, because the new secret may sign in to another account.
export const documentUploads = sqliteTable(
  "document_uploads",
  {
    credentialId: nulFreeText("credential_id")
      .$type<UserCredentialId>()
      .notNull()
      .references(() => userCredentials.id, { onDelete: "cascade" }),
    // The sha-256 hex of the document's bytes.
    contentHash: nulFreeText("content_hash").notNull(),
    // How the server parsed it: one document parsed two ways is two files.
    purpose: text("purpose", { enum: DOCUMENT_PARSE_PURPOSES }).notNull(),
    // The server's own id for the parsed file, which a chat part references.
    fileId: nulFreeText("file_id").notNull(),
    createdAt: stampColumn("created_at"),
  },
  (table) => [
    primaryKey({ columns: [table.credentialId, table.contentHash, table.purpose] }),
    check("document_uploads_purpose_check", sql.raw(`purpose in (${checkList(DOCUMENT_PARSE_PURPOSES)})`)),
  ],
);
