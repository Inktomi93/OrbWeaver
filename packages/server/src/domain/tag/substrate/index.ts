import { tagStatusSchema, tagTargetRefSchema } from "@orb/contracts/tag";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

export const attachTagInputSchema = tagTargetRefSchema.and(z.strictObject({ tagId: typeIdSchema(ID_PREFIX.tag), status: tagStatusSchema.optional() }));
export const detachTagInputSchema = tagTargetRefSchema.and(z.strictObject({ tagId: typeIdSchema(ID_PREFIX.tag) }));

/** Reach is a bounded preview; totals remain in the adopted usage rollup. */
export const TAG_REACH_PREVIEW_LIMIT = 20;

/** Why a tag write was refused: a blank name, a merge into itself, an order that is not the whole set, an unreadable
 *  library file, or a write that found no row after it. */
export const TAG_REFUSAL_CODE = {
  insertFailed: "tag_insert_failed",
  libraryUnparseable: "tag_library_unparseable",
  mergeSelf: "tag_merge_self",
  nameEmpty: "tag_name_empty",
  orderNotPermutation: "tag_order_not_permutation",
  resolveFailed: "tag_resolve_failed",
} as const;
