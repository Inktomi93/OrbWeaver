import type { PromptTemplateMode } from "@orb/contracts/imagery";

/** Trigger word → mode, for the `/imagine` surface (client autocomplete AND the automation arm parse read
 *  ONE map — engine-vs-data: helpers are substrate, the DATA is contracts). `you`→character card,
 *  `face`→a portrait, `scene`→the current scenario, `background`→a backdrop. */
export const MODE_TRIGGERS = {
  you: "character",
  face: "face",
  scene: "scenario",
  background: "background",
} as const satisfies Record<string, PromptTemplateMode>;
