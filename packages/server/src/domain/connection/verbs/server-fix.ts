// verb: applyServerFix — save the fix a refused turn offered on the connection it names. The fix is computed over the
// connection's folded capability at the moment of the write (`withServerFix`), so a stated set that replaces whole is
// stated from what the connection reads now, and only the field the fix names changes. The write is the ordinary
// `update`, so admission, the owner queue and the refusal of a foreign or missing id are that verb's. A fix the
// connection already states writes nothing.

import type { ConnectionView } from "@orb/contracts/inference";
import { withServerFix } from "@orb/contracts/inference";
import type { ConnectionService } from "../contract/service.ts";

export function createApplyServerFix(verbs: Pick<ConnectionService, "capabilities" | "get" | "update">): ConnectionService["applyServerFix"] {
  return async ({ principal, connectionId, fix, signal }): Promise<ConnectionView> => {
    const { capability } = await verbs.capabilities({ principal, connectionId, signal, reach: "held" });
    const row = await verbs.get({ principal, connectionId });
    const declared = capability.kind === "generation" ? withServerFix(row.declared ?? null, capability.generation, fix) : null;
    return declared === null ? row : await verbs.update({ principal, connectionId, patch: { declared } });
  };
}
