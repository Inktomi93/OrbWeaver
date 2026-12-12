// A side generation's route question as chat asks it: the summarize window the memory build fits to and the arbiter's
// Utility route are asked with the params and names their call sends, and hand back the one word expansion it carries.

import type { RolePresetParams } from "@orb/contracts/preset";
import type { WordedIntent } from "@orb/inference";

/** What a side generation sends on the funder's Utility connection that can move the route it is sent on: its params,
 *  and the names a server's slop list must leave alone (`null`: the call states none, so it sends no slop list). */
export interface SideGenSend {
  readonly params: RolePresetParams;
  readonly names: readonly string[] | null;
}

/** The route a side generation is sent on, as its call reads it: the window it fits to, and the one expansion of its
 *  word lists the send carries as `words`. */
export interface SideGenRoute {
  readonly contextTokens: number;
  readonly words: WordedIntent;
}
