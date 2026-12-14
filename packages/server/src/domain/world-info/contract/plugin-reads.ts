import type { ResolveHostPrincipalOp } from "#src/ports/assets.ts";
import type { WorldInfoService } from "./service.ts";

export interface PluginWorldInfoReadDeps {
  readonly worldInfo: Pick<WorldInfoService, "listForChat" | "listEntryIndex" | "listEntries">;
  readonly resolveOwnerPrincipal: ResolveHostPrincipalOp;
}
