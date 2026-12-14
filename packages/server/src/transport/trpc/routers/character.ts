// transport/trpc/routers/character — the character-card surface (docs/law/Tier-4-Transport.md). authed; owner-scoped.
// Thin: validate → `ctx.services.character.<verb>` → map errors. Input shapes derive from
// `@orb/contracts/character`. The two synthetic group-character ops are chat-injected internals (act on a
// resolved room `ownerId`, not a request principal) — NOT exposed here.

import {
  characterAvatarNamesResultSchema,
  characterBulkResultSchema,
  characterCensusInputSchema,
  characterDetailSchema,
  characterListInputSchema,
  createCharacterSchema,
  listCharactersResultSchema,
  snapshotRefSchema,
  snapshotSummarySchema,
  snapshotViewSchema,
  updateCharacterSchema,
} from "@orb/contracts/character";
import { GREETING_TRANSFORM_IDS } from "@orb/contracts/preset";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { reportedTimeZoneSchema } from "@orb/kit/time";
import { strictTwin } from "@orb/kit/zod-schema";
import { z } from "zod";
import { characterAvatarNamesInputSchema, generatedGreetingSchema, listCharacterTagGroupsResultSchema } from "#domain/character";
import { authedProcedure, procedureSignal, t } from "../trpc.ts";

/** The greeting studio's picked transform KINDS — DERIVED from the catalog's id tuple, never re-spelled. */
const greetingTransformIds = z.array(z.enum(GREETING_TRANSFORM_IDS));

export const characterRouter = t.router({
  create: authedProcedure
    .output(strictTwin(characterDetailSchema))
    .input(strictTwin(z.strictObject({ input: createCharacterSchema })))
    .mutation(({ ctx, input }) => ctx.services.character.create({ principal: ctx.auth, input: input.input })),

  get: authedProcedure
    .output(strictTwin(characterDetailSchema))
    .input(z.strictObject({ characterId: typeIdSchema(ID_PREFIX.character) }))
    .query(({ ctx, input }) => ctx.services.character.get({ principal: ctx.auth, characterId: input.characterId })),

  // Keyset-paged (docs/law/Tier-4-Transport.md thin pass-through; docs/law/Spine-Testing.md). `sort` + `cursor` derive
  // from `@orb/contracts/character` (never re-spelled here). `cursor` rides as ONE sort-discriminated object
  // field — tRPC's `infiniteQueryOptions` threads exactly one `cursor` field through as the page param,
  // overwriting it wholesale on every next-page fetch (a sibling would go stale). `sort` is a separate
  // top-level input (part of the query key), so changing it resets the infinite query's pages.
  list: authedProcedure
    .output(strictTwin(listCharactersResultSchema))
    .input(characterListInputSchema)
    .query(({ ctx, input }) =>
      ctx.services.character.list({
        principal: ctx.auth,
        ...(input?.sort !== undefined ? { sort: input.sort } : {}),
        ...(input?.cursor !== undefined ? { cursor: input.cursor } : {}),
        ...(input?.limit !== undefined ? { limit: input.limit } : {}),
        ...(input?.search !== undefined ? { search: input.search } : {}),
        ...(input?.starred !== undefined ? { starred: input.starred } : {}),
        ...(input?.archived !== undefined ? { archived: input.archived } : {}),
        ...(input?.includeTagIds !== undefined ? { includeTagIds: input.includeTagIds } : {}),
        ...(input?.excludeTagIds !== undefined ? { excludeTagIds: input.excludeTagIds } : {}),
      }),
    ),

  count: authedProcedure
    .output(z.int().nonnegative())
    .input(characterCensusInputSchema.optional())
    .query(({ ctx, input }) =>
      ctx.services.character.count({
        principal: ctx.auth,
        ...(input?.search !== undefined ? { search: input.search } : {}),
        ...(input?.starred !== undefined ? { starred: input.starred } : {}),
        ...(input?.archived !== undefined ? { archived: input.archived } : {}),
        ...(input?.includeTagIds !== undefined ? { includeTagIds: input.includeTagIds } : {}),
        ...(input?.excludeTagIds !== undefined ? { excludeTagIds: input.excludeTagIds } : {}),
      }),
    ),

  namesByAvatarAssets: authedProcedure
    .output(characterAvatarNamesResultSchema)
    .input(characterAvatarNamesInputSchema)
    .query(({ ctx, input }) => ctx.services.character.namesByAvatarAssets({ principal: ctx.auth, assetIds: input.assetIds })),

  // The GROUP-BY-TAG CENSUS — the same LENS axes `list` takes and none of its paging ones. A census
  // that could be sorted, cursored or limited would be window-dependent again, which is exactly the defect
  // it exists to close, so those three are not in the shape at all.
  listTagGroups: authedProcedure
    .output(listCharacterTagGroupsResultSchema)
    .input(characterCensusInputSchema.optional())
    .query(({ ctx, input }) =>
      ctx.services.character.listTagGroups({
        principal: ctx.auth,
        ...(input?.search !== undefined ? { search: input.search } : {}),
        ...(input?.starred !== undefined ? { starred: input.starred } : {}),
        ...(input?.archived !== undefined ? { archived: input.archived } : {}),
        ...(input?.includeTagIds !== undefined ? { includeTagIds: input.includeTagIds } : {}),
        ...(input?.excludeTagIds !== undefined ? { excludeTagIds: input.excludeTagIds } : {}),
      }),
    ),

  update: authedProcedure
    .output(strictTwin(characterDetailSchema))
    .input(strictTwin(z.strictObject({ characterId: typeIdSchema(ID_PREFIX.character), input: updateCharacterSchema })))
    .mutation(({ ctx, input, signal }) =>
      ctx.services.character.update({
        principal: ctx.auth,
        characterId: input.characterId,
        input: input.input,
        signal: procedureSignal(signal),
      }),
    ),

  remove: authedProcedure
    .output(z.void())
    .input(z.strictObject({ characterId: typeIdSchema(ID_PREFIX.character) }))
    .mutation(({ ctx, input }) => ctx.services.character.remove({ principal: ctx.auth, characterId: input.characterId })),

  duplicate: authedProcedure
    .output(strictTwin(characterDetailSchema))
    .input(z.strictObject({ characterId: typeIdSchema(ID_PREFIX.character) }))
    .mutation(({ ctx, input }) => ctx.services.character.duplicate({ principal: ctx.auth, characterId: input.characterId })),

  bulkRemove: authedProcedure
    .output(characterBulkResultSchema)
    .input(z.strictObject({ characterIds: z.array(typeIdSchema(ID_PREFIX.character)).min(1) }))
    .mutation(({ ctx, input }) => ctx.services.character.bulkRemove({ principal: ctx.auth, characterIds: input.characterIds })),

  bulkArchive: authedProcedure
    .output(z.void())
    .input(z.strictObject({ characterIds: z.array(typeIdSchema(ID_PREFIX.character)).min(1), archived: z.boolean() }))
    .mutation(({ ctx, input }) =>
      ctx.services.character.bulkArchive({
        principal: ctx.auth,
        characterIds: input.characterIds,
        archived: input.archived,
      }),
    ),

  bulkAddCardTag: authedProcedure
    .input(
      z.strictObject({
        tagName: z.string().min(1),
        characterIds: z.array(typeIdSchema(ID_PREFIX.character)).min(1),
      }),
    )
    .output(characterBulkResultSchema)
    .mutation(({ ctx, input }) =>
      ctx.services.character.bulkAddCardTag({
        principal: ctx.auth,
        tagName: input.tagName,
        characterIds: input.characterIds,
      }),
    ),

  bulkRemoveCardTag: authedProcedure
    .input(
      z.strictObject({
        tagName: z.string().min(1),
        characterIds: z.array(typeIdSchema(ID_PREFIX.character)).min(1),
      }),
    )
    .output(characterBulkResultSchema)
    .mutation(({ ctx, input }) =>
      ctx.services.character.bulkRemoveCardTag({
        principal: ctx.auth,
        tagName: input.tagName,
        characterIds: input.characterIds,
      }),
    ),

  snapshot: authedProcedure
    .output(snapshotRefSchema)
    .input(z.strictObject({ characterId: typeIdSchema(ID_PREFIX.character), label: z.string().nullish() }))
    .mutation(({ ctx, input }) =>
      ctx.services.character.snapshot({
        principal: ctx.auth,
        characterId: input.characterId,
        ...(input.label !== undefined ? { label: input.label } : {}),
      }),
    ),

  listSnapshots: authedProcedure
    .output(z.array(snapshotSummarySchema))
    .input(z.strictObject({ characterId: typeIdSchema(ID_PREFIX.character) }))
    .query(({ ctx, input }) => ctx.services.character.listSnapshots({ principal: ctx.auth, characterId: input.characterId })),

  getSnapshot: authedProcedure
    .output(snapshotViewSchema)
    .input(z.strictObject({ characterId: typeIdSchema(ID_PREFIX.character), snapshotId: typeIdSchema(ID_PREFIX.characterSnapshot) }))
    .query(({ ctx, input }) => ctx.services.character.getSnapshot({ principal: ctx.auth, characterId: input.characterId, snapshotId: input.snapshotId })),

  restore: authedProcedure
    .output(strictTwin(characterDetailSchema))
    .input(
      z.strictObject({
        characterId: typeIdSchema(ID_PREFIX.character),
        snapshotId: typeIdSchema(ID_PREFIX.characterSnapshot),
      }),
    )
    .mutation(({ ctx, input }) =>
      ctx.services.character.restore({
        principal: ctx.auth,
        characterId: input.characterId,
        snapshotId: input.snapshotId,
      }),
    ),

  // Greeting studio: owner-gated bounded completions that RETURN text and NEVER write — the
  // client appends the accepted result to `characters.greetings` via `character.update`. Honest wire schemas
  // (no z.any): branded id + plain strings (the host's free-text steer +, for rewrite, the base greeting
  // text) + the picked transform KINDS. `transforms` is ENUM-validated, never prompt text: the fragment
  // bytes are `preset.greetingTransform.*` prose slots the verb resolves from the caller's preset (the
  // templating fork, ARM B — owner ruling), the same doctrine `guidedSteerSchema.gameSteer` states.
  rewriteGreeting: authedProcedure
    .output(generatedGreetingSchema)
    .input(
      z.strictObject({
        characterId: typeIdSchema(ID_PREFIX.character),
        greeting: z.string(),
        steer: z.string(),
        transforms: greetingTransformIds.optional(),
        timeZone: reportedTimeZoneSchema,
      }),
    )
    .mutation(({ ctx, input, signal }) =>
      ctx.services.character.rewriteGreeting({
        principal: ctx.auth,
        characterId: input.characterId,
        greeting: input.greeting,
        steer: input.steer,
        ...(input.transforms === undefined ? {} : { transforms: input.transforms }),
        timeZone: input.timeZone,
        signal: procedureSignal(signal),
      }),
    ),

  generateGreeting: authedProcedure
    .output(generatedGreetingSchema)
    .input(
      z.strictObject({
        characterId: typeIdSchema(ID_PREFIX.character),
        steer: z.string(),
        transforms: greetingTransformIds.optional(),
        timeZone: reportedTimeZoneSchema,
      }),
    )
    .mutation(({ ctx, input, signal }) =>
      ctx.services.character.generateGreeting({
        principal: ctx.auth,
        characterId: input.characterId,
        steer: input.steer,
        ...(input.transforms === undefined ? {} : { transforms: input.transforms }),
        timeZone: input.timeZone,
        signal: procedureSignal(signal),
      }),
    ),
});
