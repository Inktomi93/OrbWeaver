import type { PluginId } from "@orb/kit/ids";
import type { UserMacroDef } from "@orb/kit/macro";

/** A legacy hyphen spelling a macro still answers to: `name` resolves to the macro called `of`. */
export interface PluginMacroAlias {
  readonly name: string;
  readonly of: string;
}

/** One plugin's resolved macros for a turn: the plugin that registered them and their kit defs. The plugin domain
 *  produces it and the chat domain consumes it through an injected op, so neither imports the other. `defs` holds
 *  an alias as a def of its own, because it must resolve; `aliases` says which of those defs are second names. */
export interface PluginMacroDefs {
  readonly pluginId: PluginId;
  readonly defs: readonly UserMacroDef[];
  readonly aliases: readonly PluginMacroAlias[];
}

/** One plugin's registered macro names, with no guest run: what a preview lists while the turn alone resolves the
 *  values. `names` holds the live names only; the legacy hyphen spellings the turn resolves ride `aliases`. */
export interface PluginMacroNames {
  readonly pluginId: PluginId;
  readonly names: readonly string[];
  readonly aliases: readonly PluginMacroAlias[];
}
