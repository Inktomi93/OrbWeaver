// features/buddy — the buddy's Den (D362, D364): its console, its Workshop and its inbox, open to the buddy's own user.
// The door exports the section factory and the hatch prompt the app root mounts; the approval screen the Den shows is the
// plugin feature's, handed in at compose.

export { BuddyHatchPrompt } from "./anchors/hatch-prompt-dialog.tsx";
export { makeDenSection } from "./lib/den-section.tsx";
