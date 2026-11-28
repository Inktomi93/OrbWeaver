// domain/admin/persistence/queries — the admin read surface over `users`. admin is one of the two
// sanctioned direct `users` readers because every read is gated first. userCols omits passwordHash so a
// secret column can never leak into AdminUserData. The owner-immutability write clause lives in the verbs.

import type { UserKind, UserRole } from "@orb/contracts/identity";
import type { Db } from "@orb/db";
import { users } from "@orb/db";
import type { UserId } from "@orb/kit/ids";
import { eq } from "drizzle-orm";
import { captureUserRole } from "#primitives/role-data";
import type { AdminUserData } from "../contract/views.ts";

const LIMIT_ONE = 1;

export const userCols = {
  id: users.id,
  handle: users.handle,
  externalId: users.externalId,
  role: users.role,
  enabled: users.enabled,
  createdAt: users.createdAt,
} as const;

export async function loadUser(db: Db, userId: UserId): Promise<AdminUserData | undefined> {
  const rows = await db.select(userCols).from(users).where(eq(users.id, userId)).limit(LIMIT_ONE);
  return rows[0] === undefined ? undefined : toAdminUserData(rows[0]);
}

/** `kind` filters by principal kind (D60); absent = all. */
export async function listUsers(db: Db, kind?: UserKind): Promise<AdminUserData[]> {
  const base = db.select(userCols).from(users);
  const rows = await (kind === undefined ? base : base.where(eq(users.kind, kind)));
  return rows.map(toAdminUserData);
}

/** The wire/storage role string stops at the resolved target-data boundary. */
export function toAdminUserData(row: Omit<AdminUserData, "role"> & { readonly role: UserRole }): AdminUserData {
  return { ...row, role: captureUserRole(row.role) };
}
