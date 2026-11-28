import type { Principal } from "@orb/contracts/identity";
import type { UserId } from "@orb/kit/ids";
import type { AdminService } from "../contract/service.ts";

/** Every enabled account's id, read through the acting administrator's enumeration gate. A disabled account signs
 *  nobody in, so no live channel of its own is open to hear an announcement. */
export function createEnabledUserIds(admin: Pick<AdminService, "listUsers">): (caller: Principal) => Promise<readonly UserId[]> {
  return async (caller) => (await admin.listUsers({ principal: caller })).filter((row) => row.enabled).map((row) => row.id);
}
