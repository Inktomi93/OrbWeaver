// The rename table of the owner-CSS theme contract. A hook that leaves `owner-css-surface.ts` needs a row here
// or `surface:build` refuses to regenerate. The injection path rewrites each `name` to `to` before a theme's CSS
// reaches the document, so a theme written against the old name keeps working. Keep `to` on a current name:
// chains are not followed. A row with no `to` only warns, because the old value has no one-to-one new form.
import { APPEARANCE_CHANNEL_ROWS, appearanceChannelName } from "@orb/kit/appearance-manifest";
import type { OwnerCssRename } from "./hook.ts";

type AppearanceKey = Parameters<typeof appearanceChannelName>[0];

// The root custom properties the appearance channel replaced, each with the setting that now carries it.
const RETIRED_PROPERTIES = [
  ["--font-scale", "fontScale"],
  ["--reading-line-height", "readingLineHeight"],
  ["--reading-letter-spacing", "readingLetterSpacing"],
  ["--reading-body-scale", "readingBodyScale"],
] as const satisfies readonly (readonly [string, AppearanceKey])[];

// The root attributes the channel replaced. The old form was presence or `"true"`, the new one is a value, so a
// name swap alone would change what the selector matches.
const RETIRED_ATTRIBUTES = [
  ["data-blur-panels", "blurSurfaces"],
  ["data-blur-composer", "blurSurfaces"],
  ["data-blur-messages", "blurSurfaces"],
  ["data-blur-modals", "blurSurfaces"],
  ["data-justify-body-text", "justifyBodyText"],
  ["data-theme-colorization", "enableThemeColorization"],
  ["data-texture", "surfaceTexture"],
  ["data-reduced-motion", "reducedMotion"],
] as const satisfies readonly (readonly [string, AppearanceKey])[];

// A registered property is a unitless number; the old one carried its unit, so only a unitless setting is a drop-in.
function propertyRename([name, key]: readonly [string, AppearanceKey]): OwnerCssRename {
  const successor = appearanceChannelName(key);
  const unitless = APPEARANCE_CHANNEL_ROWS.find((row) => row.key === key)?.unit === "";
  return unitless ? { kind: "token", name, to: successor } : { kind: "token", name, to: null, see: successor };
}

export const OWNER_CSS_RENAMES: readonly OwnerCssRename[] = [
  { kind: "slot", name: "origin", to: null },
  { kind: "slot", name: "transcript-history", to: null, see: "message-list-leading" },
  { kind: "slot", name: "connection-editor-header", to: "config-drill-header" },
  { kind: "slot", name: "message-metadata-edited", to: null, see: "message-metadata-timestamp" },
  { kind: "slot", name: "drawer-tap-guard", to: null },
  { kind: "slot", name: "character-spoiler-field", to: null, see: "spoiler" },
  { kind: "slot", name: "persona-row-expand", to: null, see: "list-row-body" },
  { kind: "slot", name: "persona-row-name", to: null, see: "list-row-title" },
  { kind: "slot", name: "chat-style-stripe", to: "chat-style-tick" },
  { kind: "slot", name: "labels-control-row", to: null, see: "list-search" },
  // A plain card's own hint gave way to one notice under the whole row, which also carries a control.
  { kind: "slot", name: "inert-card-hint", to: null, see: "plain-notice" },
  // The empty library's line moved from the finder band into the rows, drawn by the shared empty state.
  { kind: "slot", name: "labels-finder-empty", to: null, see: "empty-state-root" },
  // The scene's ground band became its room's floor surface, one slot among the layers.
  { kind: "slot", name: "pixel-scene-ground", to: null, see: "pixel-scene-slot" },
  { kind: "slot", name: "stat-figure-delta", to: null },
  { kind: "slot", name: "stat-figure-sparkline", to: null },
  { kind: "slot", name: "compare-block-accept", to: null },
  { kind: "slot", name: "compare-blocks-accept-all", to: null },
  { kind: "slot", name: "table-select-cell", to: null },
  { kind: "slot", name: "table-select-header", to: null },
  // The shared error block replaced it on every read, so a one-to-one rename would restyle every failed read.
  { kind: "slot", name: "provenance-error", to: null, see: "query-error" },
  // Every dialog's failure line is one shared owner now, so a one-to-one rename would restyle every dialog's failure.
  { kind: "slot", name: "confirm-dialog-failure", to: null, see: "dialog-failure" },
  // The journal mark and pack list rows became shared list rows, so a one-to-one rename would restyle every list row.
  { kind: "slot", name: "rpg-mark-row", to: null, see: "list-row-root" },
  { kind: "slot", name: "rpg-mark-trigger", to: null, see: "list-row-subtitle" },
  { kind: "slot", name: "rpg-pack-row", to: null, see: "list-row-root" },
  // Every status box is one shared notice now, so a one-to-one rename would restyle every notice.
  { kind: "slot", name: "prompt-cache-warning", to: null, see: "notice" },
  // Every inline empty line of a list is one shared owner now, so a one-to-one rename would restyle every such line.
  { kind: "slot", name: "rpg-doorway-line", to: null, see: "muted-line" },
  { kind: "slot", name: "rpg-veiled-log-unreadable", to: null, see: "muted-line" },
  { kind: "slot", name: "wire-params-unrecorded", to: null, see: "muted-line" },
  { kind: "slot", name: "regex-on-screen-stop-reason", to: "regex-stop-reason" },
  // No list band carries a back control: a scoped band no section opens had the only writer.
  { kind: "slot", name: "list-pane-back", to: null },
  { kind: "slot", name: "character-editor-sections", to: null },
  { kind: "slot", name: "sandbox-frame-skeleton", to: null },
  // The paid settled-cost reveal is gone: the recorded cost is the one cost a message row shows.
  { kind: "slot", name: "message-metadata-cost", to: null },
  { kind: "slot", name: "message-metadata-cost-trigger", to: null },
  // The download is one cause among several now. A card target shows it as `search-keyword-fallback[data-cause="downloading"]`
  // over its text matches, and a target with no keyword index as `search-paused[data-cause="downloading"]`; a row names one.
  { kind: "slot", name: "search-model-downloading", to: null, see: "search-keyword-fallback" },
  { kind: "token", name: "--breakpoint-shell-short", to: null },
  { kind: "token", name: "--stroke-width-icon-hairline", to: null },
  { kind: "token", name: "--height-picker-art-square", to: null },
  // A container query cannot read a variable, so the step was only ever a value; its one query now reads `--container-cq-7`.
  { kind: "token", name: "--container-cq-6", to: null, see: "--container-cq-7" },
  { kind: "token", name: "--border-width-accent", to: "--border-width-rule" },
  // One share sizes a fallback's initials at every box now, so the banner's own 70% has no one-to-one successor.
  { kind: "token", name: "--immersive-band-initial-cqmin", to: null, see: "--immersive-initial-cqmin" },
  { kind: "token", name: "--text-band-initial", to: null, see: "--text-art-initial" },
  // Tailwind read both once, at build time, so an override never moved a border; the weight they pointed at is the knob.
  { kind: "token", name: "--default-border-width", to: "--border-width-default" },
  { kind: "token", name: "--default-ring-width", to: "--border-width-default" },
  // Settings that became derived or automatic, so no setting carries their value any more: the glass blur radius is a
  // token, paragraph gaps follow the line spacing, speaker names follow the message size, text over a wallpaper takes
  // the shell's over-art halo while a bubble keeps its own fill, and the glass always follows the device's
  // reduced-transparency setting.
  { kind: "token", name: "--blur-strength", to: null },
  { kind: "token", name: "--appearance-blur-strength", to: null },
  { kind: "token", name: "--reading-paragraph-spacing", to: null, see: appearanceChannelName("readingLineHeight") },
  { kind: "token", name: "--appearance-reading-paragraph-spacing", to: null, see: appearanceChannelName("readingLineHeight") },
  { kind: "token", name: "--reading-name-scale", to: null, see: appearanceChannelName("readingBodyScale") },
  { kind: "token", name: "--appearance-reading-name-scale", to: null, see: appearanceChannelName("readingBodyScale") },
  { kind: "token", name: "--shadow-prose", to: null, see: "--shadow-shell-over-art" },
  { kind: "appearance-attribute", name: "data-shadow", to: null },
  { kind: "appearance-attribute", name: "data-appearance-shadow-effects", to: null },
  { kind: "appearance-attribute", name: "data-appearance-reduced-transparency", to: null },
  ...RETIRED_PROPERTIES.map(propertyRename),
  ...RETIRED_ATTRIBUTES.map(([name, key]): OwnerCssRename => ({ kind: "appearance-attribute", name, to: null, see: appearanceChannelName(key) })),
];
