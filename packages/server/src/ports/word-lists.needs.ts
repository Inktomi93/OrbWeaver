import type { WordListPresetUse } from "@orb/contracts/word-lists";
import type { UserId } from "@orb/kit/ids";

/** The owner's presets that name the list `listName`, oldest first. */
export type PresetsNamingWordListOp = (ownerId: UserId, listName: string) => Promise<readonly WordListPresetUse[]>;
