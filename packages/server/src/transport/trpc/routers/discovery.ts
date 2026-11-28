// transport/trpc/routers/discovery — the read-side discovery analytics (docs/law/Tier-4-Transport.md; the corpus→
// discovery rename). authed; reads take a positional `userId` = the resolved `Principal.userId` (no
// caller-supplied owner). The `compute*` passes are workload-driven (the jobs runners), NOT tRPC. Thin:
// validate → `ctx.services.discovery.<verb>` → map errors. The `level` axis derives from `THEME_LEVELS`.
//
// "Map errors" is the domain-error MIDDLEWARE's job, never a procedure body: every read verb here refuses by
// RETURNING (null / []), and the one mutation (`suggestCharacterTags`) THROWS — `DomainNotFoundError` for a
// foreign/missing card (leak-free NOT_FOUND, the cross-tenant sweep's bar), `CardNotDistillableError` when
// the card is name-only (BAD_REQUEST + `data.reason: card_not_distillable`, which the editor's toast keys on
// — the caller's fix is to write the card, not to retry) and `DistillFailedError` when the summarizer
// produced nothing usable (SERVICE_UNAVAILABLE, retryable). `classifyDomainError` maps all three, and the
// content verdicts are ordered AFTER the ownership belt so neither is an existence oracle.

import {
  archetypeMemberSchema,
  archetypeSchema,
  askCardAnswerSchema,
  browseCharactersPageSchema,
  browseCursorSchema,
  browseSortSchema,
  catalogStatsSchema,
  characterComparisonDeepSchema,
  characterComparisonSchema,
  characterDossierSchema,
  characterFacetsSchema,
  characterSummaryViewSchema,
  corpusPointSchema,
  DISCOVERY_GRAPH_MAX_NODES,
  DISCOVERY_LIST_MAX_LIMIT,
  distillStatsSchema,
  duplicateCharacterPairSchema,
  duplicateChatPairSchema,
  duplicateRelationSchema,
  forgottenGemSchema,
  homeViewSchema,
  imageDuplicatePairSchema,
  imageFacetMemberSchema,
  imageFacetsSchema,
  imageSkipSchema,
  keywordCountSchema,
  modelRoutingRowSchema,
  portraitAlignmentReportSchema,
  similarChatSchema,
  similarityGraphSchema,
  swipeHotspotSchema,
  THEME_LEVELS,
  themeDetailSchema,
  themeDriftBucketSchema,
  visualArchetypeSchema,
} from "@orb/contracts/discovery";
import { pageDirectionShape } from "@orb/contracts/rpc";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import { IMAGE_FACET_KEYS } from "#domain/discovery";
import { authedProcedure, procedureSignal, t } from "../trpc.ts";

export const discoveryRouter = t.router({
  // write-half, on-demand: distill ONE owned character into `character_summaries` + staged `pending`
  // tag suggestions (the editor "Suggest tags" button). Owner-scoped — `ownerId` is the resolved principal
  // (no caller-supplied owner), so a foreign or missing character answers NOT_FOUND and never writes across owners.
  // The whole-library batch is the `distill-characters` workload (not tRPC). Returns the pass summary.
  suggestCharacterTags: authedProcedure
    .output(distillStatsSchema)
    .input(z.strictObject({ characterId: typeIdSchema(ID_PREFIX.character) }))
    .mutation(({ ctx, input, signal }) =>
      ctx.services.discovery.distillCharacters({
        characterId: input.characterId,
        ownerId: ctx.auth.userId,
        funderUserId: ctx.auth.userId,
        signal: procedureSignal(signal),
      }),
    ),

  duplicateCharacters: authedProcedure
    .output(z.array(duplicateCharacterPairSchema))
    .input(
      z
        .strictObject({
          limit: z.int().positive().max(DISCOVERY_LIST_MAX_LIMIT).optional(),
          minScore: z.number().optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) =>
      ctx.services.discovery.duplicateCharacters(ctx.auth.userId, {
        ...(input?.limit !== undefined ? { limit: input.limit } : {}),
        ...(input?.minScore !== undefined ? { minScore: input.minScore } : {}),
      }),
    ),

  // chat near-dup arm: the owner's near-duplicate CHAT pairs (Jaccard + fork relation). Self-scoped.
  duplicateChats: authedProcedure
    .output(z.array(duplicateChatPairSchema))
    .input(
      z
        .strictObject({
          limit: z.int().positive().max(DISCOVERY_LIST_MAX_LIMIT).optional(),
          minScore: z.number().optional(),
          relation: duplicateRelationSchema.optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) =>
      ctx.services.discovery.duplicateChats(ctx.auth.userId, {
        ...(input?.limit !== undefined ? { limit: input.limit } : {}),
        ...(input?.minScore !== undefined ? { minScore: input.minScore } : {}),
        ...(input?.relation !== undefined ? { relation: input.relation } : {}),
      }),
    ),

  // distill read-half: the owner's filterable distilled catalog (CONTENT-only). `ownerId` is the
  // resolved principal (no caller-supplied owner). The filter is validated + narrowed here.
  // KEYSET-PAGED since A8 — `cursor` rides as ONE sort-discriminated object field (tRPC's
  // `infiniteQueryOptions` threads exactly one `cursor` field through as the page param) and `nullish`
  // because that is what the client's `initialCursor: null` sends on the first page.
  browseCharacters: authedProcedure
    .output(browseCharactersPageSchema)
    .input(
      z
        .strictObject({
          genre: z.string().optional(),
          tone: z.string().optional(),
          setting: z.string().optional(),
          tag: z.string().optional(),
          sort: browseSortSchema.optional(),
          limit: z.int().positive().max(DISCOVERY_LIST_MAX_LIMIT).optional(),
          cursor: browseCursorSchema.nullish(),
          ...pageDirectionShape,
        })
        .optional(),
    )
    .query(({ ctx, input }) =>
      ctx.services.discovery.browseCharacters(ctx.auth.userId, {
        ...(input?.genre !== undefined ? { genre: input.genre } : {}),
        ...(input?.tone !== undefined ? { tone: input.tone } : {}),
        ...(input?.setting !== undefined ? { setting: input.setting } : {}),
        ...(input?.tag !== undefined ? { tag: input.tag } : {}),
        ...(input?.sort !== undefined ? { sort: input.sort } : {}),
        ...(input?.limit !== undefined ? { limit: input.limit } : {}),
        ...(input?.cursor === undefined || input.cursor === null ? {} : { cursor: input.cursor }),
      }),
    ),

  characterFacets: authedProcedure.output(characterFacetsSchema).query(({ ctx }) => ctx.services.discovery.characterFacets(ctx.auth.userId)),

  // catalog: the distill-powered collection overview (CONTENT-only). Owner = resolved principal.
  catalog: authedProcedure.output(catalogStatsSchema).query(({ ctx }) => ctx.services.discovery.catalog(ctx.auth.userId)),

  // compareCharacters: a two-card facet diff. Both ids are owner-belted (a foreign id → null).
  compareCharacters: authedProcedure
    .output(characterComparisonSchema.nullable())
    .input(z.strictObject({ idA: typeIdSchema(ID_PREFIX.character), idB: typeIdSchema(ID_PREFIX.character) }))
    .query(({ ctx, input }) => ctx.services.discovery.compareCharacters(ctx.auth.userId, input.idA, input.idB)),

  // compareCharactersDeep: the facet diff PLUS a grounded LLM narrative. Both ids owner-belted (→ null).
  compareCharactersDeep: authedProcedure
    .output(characterComparisonDeepSchema.nullable())
    .input(z.strictObject({ idA: typeIdSchema(ID_PREFIX.character), idB: typeIdSchema(ID_PREFIX.character) }))
    .query(({ ctx, input, signal }) => ctx.services.discovery.compareCharactersDeep(ctx.auth.userId, input.idA, input.idB, procedureSignal(signal))),

  // askCard: a grounded Q&A over ONE owned/distilled character's recent PLAYED scenes (CONTENT-only).
  // Owner-belted (a foreign/undistilled character → null). Owner = the resolved principal.
  askCard: authedProcedure
    .output(askCardAnswerSchema.nullable())
    .input(z.strictObject({ characterId: typeIdSchema(ID_PREFIX.character), question: z.string().min(1) }))
    .query(({ ctx, input, signal }) => ctx.services.discovery.askCard(ctx.auth.userId, input.characterId, input.question, procedureSignal(signal))),

  // swipeHotspots: one chat's most-re-rolled assistant slots. Owner-belted via characters.ownerId (a
  // foreign chat → [], proved by the cross-tenant sweep probe). Owner = the resolved principal.
  swipeHotspots: authedProcedure
    .output(z.array(swipeHotspotSchema))
    .input(z.strictObject({ chatId: typeIdSchema(ID_PREFIX.chat), limit: z.int().positive().max(DISCOVERY_LIST_MAX_LIMIT).optional() }))
    .query(({ ctx, input }) => ctx.services.discovery.swipeHotspots(ctx.auth.userId, input.chatId, input.limit)),

  // archetypes: k-means clusters of the owner's card embeddings, labelled from distilled facets.
  archetypes: authedProcedure
    .output(z.array(archetypeSchema))
    .input(z.strictObject({ k: z.int().positive().optional() }).optional())
    .query(({ ctx, input }) =>
      ctx.services.discovery.archetypes(ctx.auth.userId, {
        ...(input?.k !== undefined ? { k: input.k } : {}),
      }),
    ),

  // corpus galaxy: the owner's cards projected to 2D (PCA) — the semantic map.
  corpusProjection: authedProcedure.output(z.array(corpusPointSchema)).query(({ ctx }) => ctx.services.discovery.corpusProjection(ctx.auth.userId)),

  // insights (pure-semantics half): story-time theme drift + never-played characters. Owner-scoped.
  themeDrift: authedProcedure
    .output(z.array(themeDriftBucketSchema))
    .input(z.strictObject({ level: z.enum(THEME_LEVELS).optional() }).optional())
    .query(({ ctx, input }) => ctx.services.discovery.themeDrift(ctx.auth.userId, input?.level)),

  unusedCharacters: authedProcedure.output(z.array(archetypeMemberSchema)).query(({ ctx }) => ctx.services.discovery.unusedCharacters(ctx.auth.userId)),

  // economics-composed insights (the stats↔discovery seam Tier 3). Owner = resolved principal;
  // the economics arrive via the injected stats op (discovery reads no raw messages economics).
  forgottenGems: authedProcedure
    .output(z.array(forgottenGemSchema))
    .input(z.strictObject({ limit: z.int().positive().max(DISCOVERY_LIST_MAX_LIMIT).optional() }).optional())
    .query(({ ctx, input }) => ctx.services.discovery.forgottenGems(ctx.auth.userId, input?.limit)),

  modelRouting: authedProcedure.output(z.array(modelRoutingRowSchema)).query(({ ctx }) => ctx.services.discovery.modelRouting(ctx.auth.userId)),

  // image analytics (avatar-lens reads). Owner = resolved principal.
  imageDuplicates: authedProcedure
    .output(z.array(imageDuplicatePairSchema))
    .input(z.strictObject({ threshold: z.number().optional() }).optional())
    .query(({ ctx, input }) => ctx.services.discovery.imageDuplicates(ctx.auth.userId, input?.threshold)),

  visualArchetypes: authedProcedure
    .output(z.array(visualArchetypeSchema))
    .input(z.strictObject({ k: z.int().positive().optional() }).optional())
    .query(({ ctx, input }) => ctx.services.discovery.visualArchetypes(ctx.auth.userId, input?.k)),

  portraitAlignment: authedProcedure.output(portraitAlignmentReportSchema).query(({ ctx }) => ctx.services.discovery.portraitAlignment(ctx.auth.userId)),

  imageFacets: authedProcedure.output(imageFacetsSchema).query(({ ctx }) => ctx.services.discovery.imageFacets(ctx.auth.userId)),

  imageSkips: authedProcedure.output(z.array(imageSkipSchema)).query(({ ctx }) => ctx.services.discovery.imageSkips(ctx.auth.userId)),

  charactersByImageFacet: authedProcedure
    .output(z.array(imageFacetMemberSchema))
    .input(z.strictObject({ facet: z.enum(IMAGE_FACET_KEYS), value: z.string() }))
    .query(({ ctx, input }) => ctx.services.discovery.charactersByImageFacet(ctx.auth.userId, input.facet, input.value)),

  // similarity (DISCOVERY-NATIVE in-RAM analytics; ZERO search). Owner = resolved principal.
  // `similarityGraph` takes no id (self-scoped); `similarChats` takes a chatId, owner-belted via present-host
  // (a foreign chat → [], proved by the cross-tenant sweep probe).
  similarityGraph: authedProcedure
    .output(similarityGraphSchema)
    .input(
      z
        .strictObject({
          minSimilarity: z.number().optional(),
          maxNodes: z.int().positive().max(DISCOVERY_GRAPH_MAX_NODES).optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) =>
      ctx.services.discovery.similarityGraph(ctx.auth.userId, {
        ...(input?.minSimilarity !== undefined ? { minSimilarity: input.minSimilarity } : {}),
        ...(input?.maxNodes !== undefined ? { maxNodes: input.maxNodes } : {}),
      }),
    ),

  similarChats: authedProcedure
    .output(z.array(similarChatSchema))
    .input(z.strictObject({ chatId: typeIdSchema(ID_PREFIX.chat), limit: z.int().positive().max(DISCOVERY_LIST_MAX_LIMIT).optional() }))
    .query(({ ctx, input }) => ctx.services.discovery.similarChats(ctx.auth.userId, input.chatId, input.limit)),

  // composed views (CONTENT-only). Owner = resolved principal.
  home: authedProcedure.output(homeViewSchema).query(({ ctx }) => ctx.services.discovery.home(ctx.auth.userId)),

  themeDetail: authedProcedure
    .output(themeDetailSchema.nullable())
    .input(z.strictObject({ clusterIdx: z.int().nonnegative(), level: z.enum(THEME_LEVELS) }))
    .query(({ ctx, input }) => ctx.services.discovery.themeDetail(ctx.auth.userId, input.clusterIdx, input.level)),

  // characterSummary: the distilled overview, sub-genres, model and time of one owned card (null: foreign or undistilled).
  characterSummary: authedProcedure
    .output(characterSummaryViewSchema.nullable())
    .input(z.strictObject({ characterId: typeIdSchema(ID_PREFIX.character) }))
    .query(({ ctx, input }) => ctx.services.discovery.characterSummary(ctx.auth.userId, input.characterId)),

  // characterDossier: one character's composed dossier (facets + portrait alignment + injected `similar`
  // neighbours). Owner-belted (a foreign/undistilled character → null). Owner = the resolved principal.
  characterDossier: authedProcedure
    .output(characterDossierSchema.nullable())
    .input(z.strictObject({ characterId: typeIdSchema(ID_PREFIX.character) }))
    .query(({ ctx, input, signal }) => ctx.services.discovery.characterDossier(ctx.auth.userId, input.characterId, procedureSignal(signal))),

  // cooccurrence reads (owner-scoped). The heavy recompute is the `compute-cooccurrence` workload.
  topKeywords: authedProcedure
    .output(z.array(keywordCountSchema))
    .input(
      z
        .strictObject({
          limit: z.int().positive().max(DISCOVERY_LIST_MAX_LIMIT).optional(),
          minCount: z.int().positive().optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) =>
      ctx.services.discovery.topKeywords(ctx.auth.userId, {
        ...(input?.limit !== undefined ? { limit: input.limit } : {}),
        ...(input?.minCount !== undefined ? { minCount: input.minCount } : {}),
      }),
    ),

  cooccurringKeywords: authedProcedure
    .output(z.array(keywordCountSchema))
    .input(z.strictObject({ keyword: z.string() }))
    .query(({ ctx, input }) => ctx.services.discovery.cooccurringKeywords(ctx.auth.userId, input.keyword)),

  characterKeywords: authedProcedure
    .output(z.array(keywordCountSchema))
    .input(
      z.strictObject({
        characterId: typeIdSchema(ID_PREFIX.character),
        limit: z.int().positive().max(DISCOVERY_LIST_MAX_LIMIT).optional(),
      }),
    )
    .query(({ ctx, input }) => ctx.services.discovery.characterKeywords(ctx.auth.userId, input.characterId, input.limit)),
});
