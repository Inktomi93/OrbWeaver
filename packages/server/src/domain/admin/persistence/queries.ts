// domain/admin/persistence/queries — the admin read surface over `users`. admin is one of the two
// sanctioned direct `users` readers because every read is gated first. userCols omits passwordHash so a
// secret column can never leak into AdminUserData. The owner-immutability write clause lives in the verbs.
//
// SECURITY (D60): both reads select humans only. An agent principal belongs to its human alone, so it never
// appears in the admin table, and every admin verb that loads its target first answers not-found for one.

import type { UserRole } from "@orb/contracts/identity";
import type { Db } from "@orb/db";
import { users } from "@orb/db";
import type { UserId } from "@orb/kit/ids";
import { and, eq } from "drizzle-orm";
import { captureUserRole } from "#primitives/role-data";
import type { AdminUserData } from "../contract/views.ts";

const LIMIT_ONE = 1;
const isHuman = eq(users.kind, "human");

export const userCols = {
  id: users.id,
  handle: users.handle,
  externalId: users.externalId,
  role: users.role,
  enabled: users.enabled,
  createdAt: users.createdAt,
} as const;

export async function loadUser(db: Db, userId: UserId): Promise<AdminUserData | undefined> {
  const rows = await db
    .select(userCols)
    .from(users)
    .where(and(eq(users.id, userId), isHuman))
    .limit(LIMIT_ONE);
  return rows[0] === undefined ? undefined : toAdminUserData(rows[0]);
}

export async function listUsers(db: Db): Promise<AdminUserData[]> {
  const rows = await db.select(userCols).from(users).where(isHuman);
  return rows.map(toAdminUserData);
}

/** The wire/storage role string stops at the resolved target-data boundary. */
export function toAdminUserData(row: Omit<AdminUserData, "role"> & { readonly role: UserRole }): AdminUserData {
  return { ...row, role: captureUserRole(row.role) };
}
