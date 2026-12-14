import type { BackgroundEntryId } from "@orb/contracts/settings/appearance";

/** The one mint of a {@link BackgroundEntryId}, injected wherever a library row is created. */
export type NewBackgroundEntryId = () => BackgroundEntryId;
