// domain/guards — front door. The base-tier guard seam: every privilege decision, pure, over the Principal and the
// resource data the caller passes in. The entry composition injects these ops into each domain that gates; transport
// and the auth seam, which no domain composes, read the decisions here directly.

export type { GuardsService } from "./contract/service.ts";
export { can, canAgent, isAdmin, isOwner, requireAdmin, requireOwner } from "./guard.ts";
export { createGuardsService } from "./service.ts";
