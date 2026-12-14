// @orb/contracts — public barrel (placeholder; unused — every consumer imports contracts modules directly)
export { CARD_FACE_LIMITS } from "./card-face/index.ts";
export type { ProseHome, ProseOverride, ProseOverrides, ProseSlotId } from "./prose-slot/index.ts";
export {
  hasProseToken,
  isProseSlotId,
  PROSE_MAX_CHARS,
  PROSE_SLOT_IDS,
  proseOverrideFromLegacy,
  proseSlotIdSchema,
  resolveProseFrom,
  spliceProseTokens,
} from "./prose-slot/index.ts";
