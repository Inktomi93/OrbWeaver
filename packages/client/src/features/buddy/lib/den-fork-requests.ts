// The list band's overflow item opens the fork dialog the band's inline button owns.

import { createOpenRequestChannel } from "#lib";

/** A request to open the Den's fork dialog. */
export const denForkRequests = createOpenRequestChannel();
