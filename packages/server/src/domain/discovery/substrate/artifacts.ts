import { tokenProvenanceSchema } from "@orb/contracts/chat";
import type { Archetype, ArchetypeMember, ModelRoutingRow, PassId, ThemeRow, VisualArchetype } from "@orb/contracts/discovery";
import { THEME_LEVELS } from "@orb/contracts/discovery";
import { brandedId, ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

const passIdSchema = brandedId("PassId");
/** The one mint of a pass identity from the fingerprint the clustering computed. */
export const mintPassId = (fingerprint: string): PassId => passIdSchema.parse(fingerprint);

export const themeRowSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.themeCluster),
  level: z.enum(THEME_LEVELS),
  clusterIdx: z.number(),
  name: z.string().nullable(),
  size: z.number(),
  model: z.string(),
  computedAt: z.number(),
}) satisfies z.ZodType<ThemeRow>;

export const archetypeMemberSchema = z.strictObject({
  characterId: typeIdSchema(ID_PREFIX.character),
  name: z.string(),
  avatarHash: z.string().nullable(),
}) satisfies z.ZodType<ArchetypeMember>;

export const archetypeSchema = z.strictObject({
  baseLabel: z.string(),
  passId: passIdSchema,
  generationId: brandedId("EmbedGenerationId"),
  fingerprint: z.string().nullable(),
  label: z.string(),
  genre: z.string().nullable(),
  tone: z.string().nullable(),
  topTags: z.array(z.string()),
  size: z.number(),
  members: z.array(archetypeMemberSchema),
  model: z.string(),
}) satisfies z.ZodType<Archetype>;

export const visualArchetypeSchema = z.strictObject({
  baseLabel: z.string(),
  passId: passIdSchema,
  generationId: brandedId("EmbedGenerationId"),
  fingerprint: z.string().nullable(),
  label: z.string(),
  genre: z.string().nullable(),
  tone: z.string().nullable(),
  analysedMembers: z.int().nonnegative(),
  artStyle: z.string().nullable(),
  palette: z.string().nullable(),
  mood: z.string().nullable(),
  size: z.number(),
  members: z.array(archetypeMemberSchema),
  model: z.string(),
}) satisfies z.ZodType<VisualArchetype>;

export const modelRoutingRowSchema = z.strictObject({
  genre: z.string(),
  model: z.string(),
  provider: z.string().nullable(),
  generations: z.number(),
  tokensOut: z.number().nullable(),
  tokensOutProvenance: tokenProvenanceSchema,
  avgGenTimeMs: z.number().nullable(),
  genTimeSamples: z.number(),
  costUsd: z.number().nullable(),
  estimatedCostUsd: z.number().nullable(),
}) satisfies z.ZodType<ModelRoutingRow>;
