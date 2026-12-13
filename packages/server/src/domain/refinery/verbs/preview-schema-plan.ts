// verb: previewSchemaPlan — what the caller's bound Utility model would do with a draft schema, before any run uses
// it. The draft goes through the same belt and projection a run sends (`test-schema.ts`), so the plan judges the bytes
// a refinery call would carry. A draft the belt refuses has no plan: the editor shows that refusal itself.

import { ownFunderOf } from "@orb/contracts/identity";
import { refinerySchemaDocumentSchema } from "@orb/contracts/refinery";
import { liftJsonSchema, projectJsonSchema } from "@orb/kit/json-schema";
import type { RefineryContext, RefineryService } from "../contract/service.ts";

export function createPreviewSchemaPlan(ctx: RefineryContext): RefineryService["previewSchemaPlan"] {
  return async ({ principal, schema, stage, signal }) => {
    const doc = refinerySchemaDocumentSchema.safeParse({ name: "draft_preview", description: "", stage, schema });
    if (!doc.success) {
      return null;
    }
    return await ctx.planSchema(ownFunderOf(principal), projectJsonSchema(liftJsonSchema(doc.data.schema)), signal);
  };
}
