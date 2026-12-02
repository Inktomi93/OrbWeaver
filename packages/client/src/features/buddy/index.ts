// features/buddy — the familiar's Den (D362, D364) on the shell's panes, and its Familiar settings group, open to its own user.
// The door exports the section factory and the hatch prompt the app root mounts; the approval screen the Den shows is the
// plugin feature's, handed in at compose.

export { BuddyHatchPrompt } from "./anchors/hatch-prompt-dialog.tsx";
export { denPaletteSource } from "./lib/den-palette-source.ts";
export { makeDenSection } from "./lib/den-section.tsx";
export { familiarGroup, familiarSections } from "./lib/familiar-group.tsx";
