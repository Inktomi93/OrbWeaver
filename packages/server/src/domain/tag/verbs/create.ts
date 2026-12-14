// verb: createTag — mint a new owner-scoped tag. The name is canonicalized through normalizeTagName
// before insert, so a manual create dedupes identically to import/seeder. TOCTOU-safe: the (ownerId,
// lower(name)) functional unique index surfaces a race as a constraint violation, classified into a
// DomainConflictError.

import { tags } from "@orb/db";
import { isConstraintViolation } from "@orb/db/query";
import { DomainConflictError, DomainOperationError } from "@orb/kit/errors";
import { normalizeTagName } from "@orb/kit/tag";
import type { CreateTagParams } from "../contract/params.ts";
import type { TagContext, TagService } from "../contract/service.ts";
import { toTagView } from "../persistence/queries.ts";
import { TAG_REFUSAL_CODE } from "../substrate/index.ts";

export function createCreate(ctx: TagContext): TagService["createTag"] {
  return async (params: CreateTagParams) => {
    const ownerId = params.principal.userId;
    const { input } = params;
    const name = normalizeTagName(input.name);
    if (name.length === 0) {
      throw new DomainOperationError(TAG_REFUSAL_CODE.nameEmpty, "a tag name cannot be empty/whitespace-only");
    }
    try {
      const inserted = await ctx.db
        .insert(tags)
        .values({
          id: ctx.newTagId(),
          ownerId,
          name,
          source: "manual",
          createdAt: ctx.now(),
        })
        .returning();
      const row = inserted[0];
      if (row === undefined) {
        throw new DomainOperationError(TAG_REFUSAL_CODE.insertFailed, "tag insert returned no row");
      }
      await ctx.audit({
        actorUserId: ownerId,
        action: "tag.create",
        entityType: "tag",
        entityId: row.id,
        metadata: { name },
      });
      ctx.emitUserEvent(ownerId, { type: "tagsChanged" });
      return toTagView(row);
    } catch (err) {
      if (isConstraintViolation(err)?.kind === "unique") {
        const dup = new DomainConflictError(`a tag named "${name}" already exists`);
        dup.cause = err;
        throw dup;
      }
      throw err;
    }
  };
}
