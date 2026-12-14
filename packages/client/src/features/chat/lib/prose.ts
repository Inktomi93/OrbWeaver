import type { ProseSlotId } from "@orb/contracts";
import { PROSE_SLOT_IDS } from "@orb/contracts";
import { PROSE_SLOTS } from "@orb/contracts/prose";

/** The slots a host edits in the Prose settings section — every `home:"user"` slot, each stored in
 *  `UserSettings.prose`, the image-prompt instructions included. DERIVED from the registry, never hand-listed: a
 *  new user-home slot table row reaches the editor the same commit it lands, so a slot can never be authored but
 *  unreachable from the client. */
export const USER_PROSE_SLOT_IDS: readonly ProseSlotId[] = PROSE_SLOT_IDS.filter((id) => PROSE_SLOTS[id].home === "user");
