// Shared by live generation and portable execution history without an index-barrel cycle.
import { z } from "zod";

export const PROMPT_TEMPLATE_MODES = ["free", "character", "face", "scenario", "background", "character_multimodal", "face_multimodal"] as const;
export const promptTemplateModeSchema = z.enum(PROMPT_TEMPLATE_MODES);
export type PromptTemplateMode = z.infer<typeof promptTemplateModeSchema>;

/** The purpose of a user's drawn buddy sheet; the buddy's drawings list finds the sheets by it. */
export const BUDDY_PET_SHEET_PURPOSE = "buddy-pet-sheet";

/** What a caller made a picture for, stored on its provenance row. A reader finds a caller's own pictures by this tag, never by
 *  the prompt's wording. A picture made for no named purpose carries none. */
export const IMAGERY_PURPOSES = [BUDDY_PET_SHEET_PURPOSE] as const;
export const imageryPurposeSchema = z.enum(IMAGERY_PURPOSES);
export type ImageryPurpose = z.infer<typeof imageryPurposeSchema>;
