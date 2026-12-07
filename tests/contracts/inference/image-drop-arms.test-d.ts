// Every droppable image field has its arm in the emitted-warning union, so a field added to `IMAGE_DROP_FIELDS` cannot
// be refused at runtime for want of a schema.
// @subject packages/contracts/src/inference/warnings.ts
import type { emittedWarningSchema, ImageDropField, WARNING_CODE } from "@orb/contracts/inference";
import { expectTypeOf, test } from "vitest";
import type { z } from "zod";

type ImageDropArm = Extract<z.output<typeof emittedWarningSchema>, { readonly code: typeof WARNING_CODE.imageFeatureDropped }>;

test("the emitted image-drop warning names exactly the droppable fields", () => {
  expectTypeOf<ImageDropArm["field"]>().toEqualTypeOf<ImageDropField>();
});
