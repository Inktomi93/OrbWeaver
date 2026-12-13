// The labelled Select/option tables for the CHAT-owned appearance sections (avatars · message details &
// actions) — pure data, not JSX. Each `value` is pinned to the AppearanceSettings field
// union via `satisfies`/a total `Record`, so a typo'd value is a tsc error, not a silently-unselectable
// option.
//
// Split out of the settings feature's one `appearance-select-items.ts` at SET-SEAMS stage 1: the appearance
// pane decomposed into sections owned by their READERS, and these tables belong to the chat-owned half. The
// app-shell-owned half (elevation/surface texture/blur surfaces/background) lives at
// `features/app-shell/lib/appearance-select-items.ts` — two features, two tables, no shared drawer.
// `DENSITY_ITEMS` homes with app-shell, its one reader; `CHAT_STYLE_ITEMS` came back HERE when
// the theme editor's Message-style select was struck (TD/O-4) and chat became its only reader — a table
// homes with its reader (D114), and the shared floor is for vocabulary that is actually shared.

import type { AppearanceSettings } from "@orb/contracts/settings";
import { THEME_CHAT_STYLES } from "@orb/contracts/theme";
import type { SelectOption } from "@orb/ui/select/items";

const CHAT_STYLE_LABELS: Record<AppearanceSettings["chatStyle"], string> = {
  bubble: "Bubble",
  flat: "Flat",
  document: "Document",
  echo: "Echo",
  whisper: "Whisper",
  hush: "Hush",
  ripple: "Ripple",
  tide: "Tide",
};

/** One line per mode, rendered INSIDE its own option row (`SelectOption.description`).
 *
 *  These used to be two things, neither of which a reader could use at the moment of choosing: a
 *  parenthetical crammed into five of the eight LABELS ("Echo (bled portrait)"), and one legend
 *  paragraph on the field, which the popup covers the instant the select opens (side-eye 2026-08-16).
 *  A mode's gloss belongs on the row you are about to pick, so the label went back to being the mode's
 *  NAME and the explanation moved here. A `Record` over the union, so a ninth chatStyle fails tsc here
 *  until someone writes its line (spine §5.5). */
const CHAT_STYLE_DESCRIPTIONS: Record<AppearanceSettings["chatStyle"], string> = {
  bubble: "Each message sits in its own tinted bubble.",
  flat: "Unboxed messages in a centered reading column.",
  document: "One centered manuscript column.",
  echo: "The speaker's portrait bleeds into the edge of the bubble.",
  whisper: "Character art forms a wide banner above the message.",
  hush: "Each message sits in a quiet card marked with a short speaker-color tick.",
  ripple: "A tall portrait sticks beside the text as you scroll.",
  tide: "Every paragraph becomes its own small bubble.",
};

/** The message-row anatomy options — the viewer's own `appearance.chatStyle` setting (never card-forced). */
export const CHAT_STYLE_ITEMS: readonly SelectOption[] = THEME_CHAT_STYLES.map((value) => ({
  value,
  label: CHAT_STYLE_LABELS[value],
  description: CHAT_STYLE_DESCRIPTIONS[value],
}));

export const AVATAR_SIZE_ITEMS: readonly SelectOption[] = [
  { value: "sm", label: "Small" },
  { value: "md", label: "Medium" },
  { value: "lg", label: "Large" },
] satisfies readonly { value: AppearanceSettings["avatarSize"]; label: string }[];

/** Each avatar shape's option label. */
export const AVATAR_SHAPE_LABELS: Readonly<Record<AppearanceSettings["avatarShape"], string>> = {
  round: "Round",
  square: "Square",
  rounded: "Rounded",
};

/** Each avatar aspect's option label. */
export const AVATAR_ASPECT_LABELS: Readonly<Record<AppearanceSettings["avatarAspect"], string>> = {
  square: "Square",
  portrait: "Portrait (2:3)",
};

export const AVATAR_SHAPE_ITEMS: readonly SelectOption[] = [
  { value: "round", label: AVATAR_SHAPE_LABELS.round },
  { value: "square", label: AVATAR_SHAPE_LABELS.square },
  { value: "rounded", label: AVATAR_SHAPE_LABELS.rounded },
] satisfies readonly { value: AppearanceSettings["avatarShape"]; label: string }[];

export const AVATAR_ASPECT_ITEMS: readonly SelectOption[] = [
  { value: "square", label: AVATAR_ASPECT_LABELS.square },
  { value: "portrait", label: AVATAR_ASPECT_LABELS.portrait },
] satisfies readonly { value: AppearanceSettings["avatarAspect"]; label: string }[];

export const AVATAR_RING_ITEMS: readonly SelectOption[] = [
  { value: "none", label: "None" },
  { value: "accent", label: "Accent" },
] satisfies readonly { value: AppearanceSettings["avatarRing"]; label: string }[];

export const MESSAGE_ACTIONS_ITEMS: readonly SelectOption[] = [
  { value: "hover", label: "Reveal on hover, always shown on touch" },
  { value: "expanded", label: "Always visible" },
] satisfies readonly { value: AppearanceSettings["messageActions"]; label: string }[];
