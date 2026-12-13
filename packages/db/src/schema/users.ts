// schema/users — the identity root. Every single-owned table FKs `users.id`; it is reserved
// cross-cutting (no single producing domain). The `role` enum DERIVES the canonical `USER_ROLES` tuple
// from `@orb/contracts/identity` (D17 — owner|admin|user); the column never re-spells the union, and a
// CHECK built from the same tuple enforces it at the SQL level (tests/db/schema/enum-tuples.suite.test.ts pins db === contracts).
//
// `users.id` is DELIBERATELY a PLAIN `Branded<"UserId">` nanoid, NOT a prefix-validated TypeID (Tier-1-DB.md
// esoteric #4): inbound `ownerId`/`userId` FKs inherit that plainness. It still carries a `.$type<UserId>()`
// brand (type-safety), the brand is just not a `prefix_…` TypeID.
//
// AGENT PRINCIPALS (D60; Spine-Identity-and-Auth.md §4 is the tree). `kind` (`human|agent`) + `ownerUserId`
// (self-FK CASCADE) carry a buddy's principal. `kind` defaults `'human'`, so every existing row stays a valid human.
// The agent flavor is loginless, unprivileged and owned BY DDL (`users_agent_shape`). Its only writer is the
// sessions domain's agent mint; the sessions sign-in reads and the admin reads select `kind = 'human'` only.

import { OWNER_ROLES, USER_KINDS, USER_ROLES } from "@orb/contracts/identity";
import type { ExternalId, Handle, HandleKey, UserId } from "@orb/kit/ids";
import { inArray, sql } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { nulFreeText } from "../custom-types/index.ts";
import { checkList } from "../query/check-list.ts";

// The default global role for a freshly-provisioned user (owner/admin are granted explicitly — D17).
const DEFAULT_ROLE = "user";
// CHECK list derived from the canonical tuple (NOT re-spelled): `role in ('owner', 'admin', 'user')`.
const ROLE_CHECK_LIST = checkList(USER_ROLES);
// CHECK list derived from the canonical KIND tuple (D60, NOT re-spelled): `kind in ('human', 'agent')`.
const KIND_CHECK_LIST = checkList(USER_KINDS);

/** The `external_issuer` value of a subject no identity provider verified: a proxy-asserted forward-header uid, or a
 *  subject the boot backfill found on a box whose sign-in verifies none. OIDC Core requires an https issuer, so no OIDC
 *  issuer equals it. */
export const UNVERIFIED_SUBJECT_ISSUER = "urn:orbweaver:unverified-subject";

export const users = sqliteTable(
  "users",
  {
    // PLAIN nanoid brand (not a TypeID) — see file header. App-minted; no DB default.
    id: nulFreeText("id").$type<UserId>().primaryKey(),
    handle: nulFreeText("handle").$type<Handle>().notNull(),
    // `handleKey(handle)` (`@orb/kit/handle-key`), written with every handle: the comparison key, never shown.
    // Its unique index makes a case variant or a confusable of a held handle a conflict (D257).
    handleKey: nulFreeText("handle_key").$type<HandleKey>().notNull(),
    // Stable SSO subject — nullable (the single-user / owner-fallback path has none); UNIQUE-when-set
    // via the partial index below.
    externalId: nulFreeText("external_id").$type<ExternalId>(),
    // The identity provider that issued `external_id`, written with it: the OIDC issuer or the signed forward-header
    // issuer. A subject no provider verified (a proxy-asserted uid) carries `UNVERIFIED_SUBJECT_ISSUER`, so NULL beside
    // a subject means only "bound before issuers were recorded", the state the boot issuer backfill resolves once.
    // Every subject comparison compares this column too, so a box that changes identity providers never reads an old
    // subject as the new provider's.
    externalIssuer: nulFreeText("external_issuer"),
    // MUTABLE contact attribute off the SSO `email` claim (or FORWARD_AUTH_EMAIL_HEADER) — re-derived on
    // each login, never wiped on a null (keep-on-null). NEVER an identity/join key (no UNIQUE): identity
    // stays keyed on `id` + `external_id`. Nullable — the single-user/owner-fallback + local paths carry none.
    email: nulFreeText("email"),
    role: text("role", { enum: USER_ROLES }).notNull().default(DEFAULT_ROLE),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    // Local-auth path only; null for SSO-only users.
    passwordHash: nulFreeText("password_hash"),
    // The principal-kind axis (D60). Defaults 'human'. The `users_agent_shape` CHECK (below) makes the agent
    // flavor loginless/unprivileged/owned by DDL.
    kind: text("kind", { enum: USER_KINDS }).notNull().default("human"),
    // The human responsible for an agent principal (D60). NULL for humans (CHECK-tied to `kind`). Self-FK
    // CASCADE: owner hard-delete → agent row deleted → (existing FKs) roster CASCADE + `messages.authorUserId`
    // SET NULL, with NO reaper (referential physics — D60). The explicit
    // `AnySQLiteColumn` return type is required for a self-reference (drizzle can't infer mid-definition).
    ownerUserId: nulFreeText("owner_user_id")
      .$type<UserId>()
      .references((): AnySQLiteColumn => users.id, { onDelete: "cascade" }),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("users_handle_unique").on(table.handle),
    uniqueIndex("users_handle_key_unique").on(table.handleKey),
    // UNIQUE-when-set: SQLite's UNIQUE ignores NULL rows, so multiple null-externalId users coexist.
    uniqueIndex("users_external_id_unique").on(table.externalId).where(sql`${table.externalId} is not null`),
    // D17/D40 "exactly one owner" enforcer: a partial unique index over `role` scoped to owner rows makes a
    // SECOND `role='owner'` row unrepresentable (the invariant `Principal`/D17 assert but nothing enforced —
    // D40 tracked it "open, needs its enforcer"). SQLite ignores non-owner rows (the WHERE), so admin/user
    // are unconstrained. The single owner is the immutable bootstrap identity; `admin.setRole` already
    // refuses to grant/revoke owner, so the only writers are boot `seed-owner` + SSO `provisionIdentity`
    // (both under the single-owner OWNER_HANDLES default) — this index is the DDL floor beneath them.
    // The owner rows come from OWNER_ROLES. Params are inlined because an index WHERE cannot hold a bound parameter.
    uniqueIndex("users_single_owner_unique").on(table.role).where(inArray(table.role, OWNER_ROLES).inlineParams()),
    // The agent-principal self-FK's CASCADE parent scan (D60: an owner hard-delete deletes their agent
    // rows) + "list my agents". SQLite auto-indexes no child FK, self-referential included
    // (FK-index test).
    index("users_owner_user_idx").on(table.ownerUserId),
    check("users_role_check", sql.raw(`role in (${ROLE_CHECK_LIST})`)),
    check("users_kind_check", sql.raw(`kind in (${KIND_CHECK_LIST})`)),
    // The structural no-login core (D60): an agent is loginless (no
    // `password_hash` to verify), unlinkable-by-SSO (no `external_id` can ever match), unprivileged
    // (`role='user'` — never satisfies requireAdmin/requireOwner), and owned. Unrepresentable, not just refused.
    check("users_agent_shape", sql.raw("kind <> 'agent' OR (role = 'user' AND password_hash IS NULL AND external_id IS NULL AND owner_user_id IS NOT NULL)")),
    // An issuer names the provider of a subject, so it never stands alone.
    check("users_external_issuer_shape", sql.raw("external_issuer IS NULL OR external_id IS NOT NULL")),
    // A human never carries an owner link — the kind axis is coherent both ways.
    check("users_human_shape", sql.raw("kind <> 'human' OR owner_user_id IS NULL")),
  ],
);
