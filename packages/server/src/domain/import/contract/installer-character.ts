import type { Principal } from "@orb/contracts/identity";
import type { PluginId, UserId } from "@orb/kit/ids";
import type { ResolveHostPrincipalOp } from "#src/ports/assets.ts";
import type { ImportCharacterResult } from "./results.ts";
import type { ImportContext } from "./service.ts";

export interface InstallerCharacterImportDeps {
  readonly resolvePrincipal: ResolveHostPrincipalOp;
  /** The import context for `principal`, whose writes carry `automationDepth` on their events. */
  readonly contextFor: (principal: Principal, automationDepth: number) => ImportContext;
}
/** `automationDepth` is the child depth of the plugin invocation that asked for the import. */
export type RunInstallerCharacterImport = (
  installerUserId: UserId,
  bytes: Uint8Array,
  pluginId: PluginId | null,
  automationDepth: number,
) => Promise<Pick<ImportCharacterResult, "characterId" | "created">>;
