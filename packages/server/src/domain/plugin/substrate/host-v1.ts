import type { UiProxyableHostFunction } from "@orb/contracts/plugin";
import { UI_PROXYABLE_HOST_FUNCTIONS } from "@orb/contracts/plugin";

/** Is this client-supplied string a proxyable host function? The FIRST of the two re-gates
 *  (`fn ∈ UI_PROXYABLE`); the second is `HOST_FUNCTION_CAPABILITY[fn] ∈ the caller's own stored grant`. Both
 *  run server-side per call — the client's view of either set is display-only. */
export function isUiProxyableHostFunction(fn: string): fn is UiProxyableHostFunction {
  return (UI_PROXYABLE_HOST_FUNCTIONS as readonly string[]).includes(fn);
}

/** The entries one plugin may own in one book through `worldInfo.upsertEntry`. Counted over the plugin's own title
 *  namespace, so other plugins' and human entries never spend it; updating an owned entry is not growth. */
export const PLUGIN_LORE_ENTRIES_PER_BOOK_MAX = 64;
