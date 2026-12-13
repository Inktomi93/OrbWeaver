import { CARD_FACE_LIMITS } from "@orb/contracts";

/** Grapheme-safe truncation for `name` (`initialsFor`'s `Intl.Segmenter` idiom, kept local rather than shared
 *  with `kit` — this clamp is CARD-bound-shaped, not a generic string primitive). */
const NAME_CLAMP_SEGMENTER = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const NAME_CLAMP_ELLIPSIS = "…";

/** THE actor-identity → card-name BOUND (the handle bound's class applied to `name`).
 *  `rpgActorIdentitySchema.name` is `min(1)` with NO max — it is MODEL-AUTHORED at the extraction boundary
 *  (`update_scene.presentUpsert[].name`, folded onto the identity plane by `tools/apply.ts`'s
 *  `mergeNpcIdentity`) — while `promoteActor` hands that name straight to `cardFaceFields.name`
 *  (`CARD_FACE_LIMITS.nameMax` = 200). An over-length NPC name would therefore mint a card the character wire
 *  refuses, dropping a model-authored actor from canon over a name.
 *
 *  CLAMP, never refuse — a refusal is a worse answer than a shortened
 *  card name the host can rename. The bound is DERIVED from `CARD_FACE_LIMITS.nameMax` (one home in
 *  `contracts/card-face`, never a second literal) and the cut lands on a GRAPHEME boundary (never a torn
 *  surrogate/combining-mark pair) with a trailing ellipsis marking the cut as lossy. This is a PURE function,
 *  not a schema transform: `rpgActorIdentitySchema.name` stays unbounded (an identity's display name is not
 *  itself a card — only a PROMOTED one becomes one, so the bound belongs on the
 *  RECEIVING side's terms, applied at the mint by `promoteActor`, not baked into every npc's stored identity). */
export function clampActorCardName(name: string): string {
  if (name.length <= CARD_FACE_LIMITS.nameMax) {
    return name;
  }
  const budget = CARD_FACE_LIMITS.nameMax - NAME_CLAMP_ELLIPSIS.length;
  let out = "";
  for (const { segment } of NAME_CLAMP_SEGMENTER.segment(name)) {
    if (out.length + segment.length > budget) {
      break;
    }
    out += segment;
  }
  return `${out}${NAME_CLAMP_ELLIPSIS}`;
}
