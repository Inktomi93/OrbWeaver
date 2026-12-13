import { CARD_FACE_LIMITS } from "@orb/contracts";
import type { RpgActorIdentity, RpgNpcGuideField } from "@orb/contracts/rpg";
import { RPG_NPC_GUIDE_FIELDS } from "@orb/contracts/rpg";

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

/** The reader-facing label each standing guide carries into a PROMOTED NPC's card description. Named
 *  beside the tuple it is keyed by, so a guide added to {@link RPG_NPC_GUIDE_FIELDS} fails `tsc` here rather
 *  than silently vanishing from every card promotion mints. */
const NPC_GUIDE_CARD_LABEL: Readonly<Record<RpgNpcGuideField, string>> = {
  appearance: "Appearance",
  outfit: "Outfit",
  thoughts: "Inner life",
};

/** PROMOTION'S IDENTITY CARRY — the standing guides an NPC accumulated, rendered as the card description
 *  her freshly-minted character card is born with.
 *
 *  Promotion RE-KEYS the actor row from `npc:<slug>` to `character:<id>`, and a participant actor carries NO
 *  identity half ({@link rpgActorIdentitySchema}) — her name is chat's and her standing prose the
 *  sheet's. So the identity row does not survive the re-key, and everything on it that has a DURABLE home must
 *  be carried there in the same gesture or it is destroyed: the display `name` becomes the card's `name`, and
 *  the three standing guides — the persistent look/dress/inner-life the story spent the whole acquaintance
 *  writing — become the card's description, which is exactly the prose a card exists to hold.
 *
 *  What deliberately does NOT carry: `mood` (a per-beat observation, not a standing fact) and `relationship`
 *  (ruled a NPC actor's datum — a participant's stance toward the player is the story's, not a tracked
 *  plane's). The promotion door SAYS SO to the host rather than letting them discover it; this function is the
 *  one home for what the carry contains, so the copy and the behavior cannot drift.
 *
 *  `""` when the story wrote no guides at all — the caller then mints a card with an empty description rather
 *  than a fabricated one (`createCharacterSchema.description` accepts it; an invented biography would be a lie
 *  the model then plays). */
export function rpgPromotedCardDescription(identity: RpgActorIdentity): string {
  const lines: string[] = [];
  for (const field of RPG_NPC_GUIDE_FIELDS) {
    const text = identity[field]?.trim() ?? "";
    if (text !== "") {
      lines.push(`${NPC_GUIDE_CARD_LABEL[field]}: ${text}`);
    }
  }
  return lines.join("\n");
}
