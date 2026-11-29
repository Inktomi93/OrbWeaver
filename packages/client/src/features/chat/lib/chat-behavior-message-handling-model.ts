// The "Chat & message handling" chat-behavior SECTION MODEL (SET-SEAMS §6, stage 2) — the section's non-JSX
// facts: the ONE `ConfigSubcategory` shared by the contribution def and the section body's `<Section>`
// anchor stamp (split out so neither imports the other), the `OWNS` key tuple, and the form↔patch
// projection. The `(anchor, subId)` pair is byte-identical to the pre-split pane's own subcategory (§7.1).
//
// The stored `chat` section nests `autoSwipe` and carries two free `string[]` list fields
// (autoSwipe.blacklist + customStoppingStrings); the bound field fleet has no free string-array editor, so
// the form FLATTENS the nest and edits both lists as newline-delimited text. That is why this section
// projects by hand instead of `pickKeys` (the appearance sections' shape): the form value is not a subset of
// `ChatSettings`. Minimality is still tsc-forced — {@link ChatMessageHandlingPatch} is DERIVED from the
// `OWNS` tuple, so a patch field this section does not own does not typecheck.
//
// `tempChatTtlHours` is not literally "message handling", but the chat-behavior pane's other section is
// Streaming (reveal pacing), and a chat's retention is a chat BEHAVIOR the same way auto-continue is; it lands
// beside them rather than forking a third section.

import type { ChatSettings } from "@orb/contracts/settings";
import { CONFIG_CATALOG, MESSAGE_HANDLING_CONFIG_SUB } from "@orb/contracts/settings-catalog";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const CHAT_MESSAGE_HANDLING_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG["chat-behavior"], MESSAGE_HANDLING_CONFIG_SUB);

/** The `chat` keys this section — and ONLY this section — WRITES (SET-SEAMS §2.3 S1/S2). ONE spelling,
 *  three consumers: the {@link ChatMessageHandlingPatch} type, the seeded defaults/serverValues projection,
 *  and the contribution's `owns` claim — so "the patch names only the keys this section owns" is true by
 *  construction, and the door's `assertSettingsKeyPartition` proves the namespace stays a partition.
 *  `autoSwipe` is claimed at the TOP-level key (§2.3): every one of its leaves has a control here. */
export const CHAT_MESSAGE_HANDLING_KEYS = [
  "enterSends",
  "emptyEnterReplies",
  "autoContinueRounds",
  "autoSwipe",
  "customStoppingStrings",
  "tempChatTtlHours",
  // B1 — the per-user DEFAULT offer-choices posture a room inherits when its own key is absent. Lands in
  // this section for the `tempChatTtlHours` reason spelled in the header: it is not literally "message
  // handling" either, but the pane's only other section is Streaming (reveal pacing), and a chat's default
  // storytelling posture is a chat BEHAVIOR the same way auto-continue is. Forking a third section for one
  // switch would cost a nav row and a save footer to say less.
  "offerChoices",
  // B7 — the two per-user reaction DEFAULTS a room inherits when its own key is absent (the offerChoices
  // twins, same section for the same reason). Opposite default directions BY DESIGN: `reactionsEnabled`
  // ships ON (B6 is live; the knob makes it disableable), `charactersCanReact` ships OFF (an autonomous AI
  // reacting is opt-in — owner requirement).
  "reactionsEnabled",
  "charactersCanReact",
  // The viewer's consent to run card scripts in their own browser, honored at the card-frame mint. A chat
  // behavior for the `offerChoices` reason above; this pane is where a chat's per-user knobs live.
  "runCardScripts",
] as const;

export const AUTO_SWIPE_MIN_LENGTH_MIN = 0;

/** The flat form shape — one field per bound control; the two `string[]`s are newline-joined text. */
export interface ChatMessageHandlingForm {
  readonly enterSends: boolean;
  readonly emptyEnterReplies: boolean;
  readonly autoContinueRounds: number;
  readonly autoSwipeEnabled: boolean;
  readonly autoSwipeMinLength: number;
  readonly autoSwipeBlacklist: string;
  readonly customStoppingStrings: string;
  readonly tempChatTtlHours: number;
  readonly offerChoices: boolean;
  readonly reactionsEnabled: boolean;
  readonly charactersCanReact: boolean;
  readonly runCardScripts: boolean;
}

/** The section's WRITE shape, DERIVED from the `OWNS` tuple: exactly the owned keys. Kept a local ALIAS (not
 *  exported): §7.4 reserves exported type aliases for the type homes. */
type ChatMessageHandlingPatch = Pick<ChatSettings, (typeof CHAT_MESSAGE_HANDLING_KEYS)[number]>;

/** One phrase per line — split, trim, drop blanks (the stored list never carries empty entries). */
function linesToList(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function projectMessageHandlingForm(chat: ChatSettings): ChatMessageHandlingForm {
  return {
    enterSends: chat.enterSends,
    emptyEnterReplies: chat.emptyEnterReplies,
    autoContinueRounds: chat.autoContinueRounds,
    autoSwipeEnabled: chat.autoSwipe.enabled,
    autoSwipeMinLength: chat.autoSwipe.minLength,
    autoSwipeBlacklist: chat.autoSwipe.blacklist.join("\n"),
    customStoppingStrings: chat.customStoppingStrings.join("\n"),
    tempChatTtlHours: chat.tempChatTtlHours,
    offerChoices: chat.offerChoices,
    reactionsEnabled: chat.reactionsEnabled,
    charactersCanReact: chat.charactersCanReact,
    runCardScripts: chat.runCardScripts,
  };
}

export function toMessageHandlingPatch(form: ChatMessageHandlingForm): ChatMessageHandlingPatch {
  return {
    enterSends: form.enterSends,
    emptyEnterReplies: form.emptyEnterReplies,
    autoContinueRounds: form.autoContinueRounds,
    autoSwipe: {
      enabled: form.autoSwipeEnabled,
      minLength: form.autoSwipeMinLength,
      blacklist: linesToList(form.autoSwipeBlacklist),
    },
    customStoppingStrings: linesToList(form.customStoppingStrings),
    tempChatTtlHours: form.tempChatTtlHours,
    offerChoices: form.offerChoices,
    reactionsEnabled: form.reactionsEnabled,
    charactersCanReact: form.charactersCanReact,
    runCardScripts: form.runCardScripts,
  };
}
