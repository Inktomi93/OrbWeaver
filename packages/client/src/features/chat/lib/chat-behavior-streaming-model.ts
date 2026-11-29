// The "Streaming" chat-behavior SECTION MODEL (SET-SEAMS §6, stage 2) — the section's non-JSX facts: the ONE
// `ConfigSubcategory` shared by the contribution def and the section body's `<Section>` anchor stamp
// (split out so neither imports the other), the `OWNS` key tuple, and the scroll-mode Select options. The
// `(anchor, subId)` pair is byte-identical to the pre-split pane's own subcategory (§7.1).

import type { ChatSettings } from "@orb/contracts/settings";
import { STREAM_SCROLL_MODES } from "@orb/contracts/settings";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { SelectOption } from "@orb/ui/select/items";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

const STREAM_SCROLL_MODE_LABELS: Record<ChatSettings["streamScrollMode"], string> = {
  follow: "Follow the reply",
  "pin-prompt": "Pin my message to the top",
};

/** The scroll-mode Select options — pinned to the contract union so a typo'd value is a tsc error. */
export const STREAM_SCROLL_MODE_ITEMS: readonly SelectOption[] = STREAM_SCROLL_MODES.map((value) => ({
  value,
  label: STREAM_SCROLL_MODE_LABELS[value],
}));

export const CHAT_STREAMING_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG["chat-behavior"], "streaming", {
  leaves: { "stream-follow": { options: STREAM_SCROLL_MODE_ITEMS } },
});

/** The `chat` keys this section — and ONLY this section — WRITES (SET-SEAMS §2.3 S1/S2). ONE spelling,
 *  four consumers: the body's `pickKeys` projection + seeded defaults, its `Pick`-derived form type, and the
 *  contribution's `owns` claim. */
export const CHAT_STREAMING_KEYS = ["streamScrollMode", "smoothStreamCps", "reasoningAutoCollapse"] as const;
