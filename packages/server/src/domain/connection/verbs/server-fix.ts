// verb: applyServerFix — save the fix a refused turn offered on the connection it names. The fix is computed over the
// connection's folded capability at the moment of the write (`withServerFix`), so a stated set that replaces whole is
// stated from what the connection reads now, and only the field the fix names changes. The write is the ordinary
// `update`, so admission, the owner queue and the refusal of a foreign or missing id are that verb's. A fix the
// connection already states writes nothing.

import type { ConnectionView } from "@orb/contracts/inference";
import { CONNECTION_OP_CODES } from "@orb/contracts/inference";
import { DomainOperationError } from "@orb/kit/errors";
import type { ConnectionService } from "../contract/service.ts";
import { withServerFix } from "../substrate/server-fact.ts";

export function createApplyServerFix(verbs: Pick<ConnectionService, "capabilities" | "get" | "update">): ConnectionService["applyServerFix"] {
  return async ({ principal, connectionId, fix, signal }): Promise<ConnectionView> => {
    const read = await verbs.capabilities({ principal, connectionId, signal, reach: "held" });
    const row = await verbs.get({ principal, connectionId });
    // With no server URL there is no capability to fold the fix over, so it cannot be stated.
    if (read.state === "no-server-url") {
      throw new DomainOperationError(CONNECTION_OP_CODES.baseUrlShape, `${row.label}'s provider names no server URL, so its fix cannot be saved.`);
    }
    const { capability } = read;
    const declared = capability.kind === "generation" ? withServerFix(row.declared ?? null, capability.generation, fix) : null;
    return declared === null ? row : await verbs.update({ principal, connectionId, patch: { declared } });
  };
}
