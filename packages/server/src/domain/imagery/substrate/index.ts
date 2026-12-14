import type { ProseSlotId } from "@orb/contracts";
import type { ExtractionMode, MultimodalCaptionMode } from "@orb/contracts/imagery";
import { IMAGERY_CAPTION_SLOT_IDS, IMAGERY_PROSE_SLOTS, IMAGERY_TEMPLATE_SLOT_IDS } from "@orb/contracts/imagery";
import type { ProseOverrides } from "@orb/contracts/prose";
import { resolveProseText } from "@orb/contracts/prose";

/** The negative-prompt base slot — the ONE id both the resolver and the editor read. */
export const IMAGERY_NEGATIVE_SLOT_ID: ProseSlotId = "imagery.negative.base";

/** The registry name of the model's image tool: its wire `function.name` and the name a turn attaches it by. */
export const IMAGERY_GENERATE_IMAGE_TOOL_NAME = "generate_image";

/** Registration has no user context, so it uses the canonical slot's default (`rpg.reminder.steeringLicense` precedent). */
export const IMAGERY_GENERATE_IMAGE_TOOL_DESCRIPTION = IMAGERY_PROSE_SLOTS["imagery.tool.generateImageDescription"].text;

/** Resolve the extraction instruction for a mode: the user's `prose` override ⊕ the shipped `@orb/contracts/imagery`
 *  catalog default. Unset ⇒ byte-identical to the shipped default. */
export function resolveImageryTemplate(prose: ProseOverrides, mode: ExtractionMode): string {
  return resolveProseText(IMAGERY_TEMPLATE_SLOT_IDS[mode], prose);
}

/** Resolve the multimodal caption instruction for a mode: the user's `prose` override ⊕ the shipped catalog default. */
export function resolveImageryCaption(prose: ProseOverrides, mode: MultimodalCaptionMode): string {
  return resolveProseText(IMAGERY_CAPTION_SLOT_IDS[mode], prose);
}
