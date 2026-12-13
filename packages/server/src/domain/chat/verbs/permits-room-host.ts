// The host gate a restore overlay asks before it writes room state only the host may create. A re-import reaches its
// room through the importer's claim on a character, not through the host seat, so an ex-host still arrives with a
// handed-off room's id; every overlay on that path (the campaign, the memory strikes, the persona repair) asks this.
// The verdict is `can(principal, "host", …)` over the caller's present seat (Spine-Identity-and-Auth invariant 6); a
// non-member and a missing room both answer `false`, so the answer says nothing a non-member may not learn.

import type { PermitsRoomHost } from "@orb/contracts/chat";
import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { ChatContext } from "../contract/context.ts";
import { loadPresentRole } from "../persistence/participants-read.ts";
import { permitsHost } from "../substrate/auth/decide.ts";

export function createPermitsRoomHost(input: DbAssemblyInput<Pick<ChatContext, "db" | "can">>): PermitsRoomHost {
  const ctx = { ...input, db: databaseForOwner(input.db) };
  return async (principal, chatId) => {
    const role = await loadPresentRole(ctx.db, chatId, principal.userId);
    return role !== null && permitsHost(ctx.can, principal, role);
  };
}
