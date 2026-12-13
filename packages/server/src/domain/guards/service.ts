// domain/guards — composition root: the guard seam's decisions as one service (zero logic). The seam is pure, so the
// service closes over nothing.

import type { GuardsService } from "./contract/service.ts";
import { can, canAgent, isAdmin, isBootstrapOwnerRole, isBootstrapOwnerRoleCode, isOwner, requireAdmin, requireOwner } from "./guard.ts";

export function createGuardsService(): GuardsService {
  return { can, canAgent, requireAdmin, requireOwner, isAdmin, isOwner, isBootstrapOwnerRole, isBootstrapOwnerRoleCode };
}
