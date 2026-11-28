// verb: listMacros — the caller's OWN enabled plugins' registered macros, the `listCommands` twin: `listOwned`
// scopes to the caller, and a disabled plugin has no resident instance. Names come from `pluginMacroName`.

import type { PluginMacroView } from "@orb/contracts/plugin";
import type { ListMacrosParams } from "../contract/params.ts";
import type { PluginContext, PluginRegistry, PluginService } from "../contract/service.ts";
import { listOwned } from "../persistence/plugins.ts";
import { legacyAliases, pluginMacroLegacyName, pluginMacroName } from "../substrate/plugin-macros.ts";

export function createListMacros(ctx: PluginContext, registry: PluginRegistry): PluginService["listMacros"] {
  return async ({ caller }: ListMacrosParams) => {
    const rows = await listOwned(ctx.db, caller.userId);
    const macros = rows.flatMap((row) => {
      const resident = registry.get(row.id);
      return (resident?.instance.macros ?? []).map((macro) => ({
        pluginId: row.id,
        pluginName: row.name,
        name: pluginMacroName(row.slug, macro.name),
        legacyName: pluginMacroLegacyName(row.slug, macro.name),
        description: macro.description,
      }));
    });
    // The same fold the turn resolves by, over the same set: a spelling the turn answers to is one the author may type.
    const aliasOf = new Map(legacyAliases(macros).map(({ macro, name }) => [macro, name]));
    return macros.map((macro): PluginMacroView => {
      const alias = aliasOf.get(macro);
      return {
        pluginId: macro.pluginId,
        pluginName: macro.pluginName,
        name: macro.name,
        description: macro.description,
        aliases: alias === undefined ? [] : [alias],
      };
    });
  };
}
