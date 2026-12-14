// The typed surface of the guard seam: the privilege decisions every gating domain receives as injected ops.

import type { IsAdmin, IsBootstrapOwnerRole, IsBootstrapOwnerRoleCode, IsOwner, RequireAdmin, RequireOwner } from "#src/ports/admin.needs.ts";
import type { Can, CanAgent } from "#src/ports/guards.ts";

export interface GuardsService {
  readonly can: Can;
  readonly canAgent: CanAgent;
  readonly requireAdmin: RequireAdmin;
  readonly requireOwner: RequireOwner;
  readonly isAdmin: IsAdmin;
  readonly isOwner: IsOwner;
  readonly isBootstrapOwnerRole: IsBootstrapOwnerRole;
  readonly isBootstrapOwnerRoleCode: IsBootstrapOwnerRoleCode;
}
