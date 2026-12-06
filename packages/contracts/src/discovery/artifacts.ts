// Corpus retains these wire snapshots below the client data layer; producers and navigation share one shape.

import type { Branded, CharacterId, EmbedGenerationId, ThemeClusterId } from "@orb/kit/ids";
import { brandedId, ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import type { TokenProvenance } from "../chat/token-provenance.ts";
import { tokenProvenanceSchema } from "../chat/token-provenance.ts";
import type { ThemeLevel } from "./vocabulary.ts";
import { THEME_LEVELS } from "./vocabulary.ts";

/** One owner-scoped emergent theme cluster (k-means over digest embeddings, LLM-named). `name` is null
 *  until the naming pass runs or the cluster is below the name-worthiness floor. */
export interface ThemeRow {
  readonly id: ThemeClusterId;
  readonly level: ThemeLevel;
  readonly clusterIdx: number;
  readonly name: string | null;
  readonly size: number;
  readonly model: string;
  readonly computedAt: number;
}

/** A complete grouping member's name and current portrait; a missing portrait renders initials. */
export interface ArchetypeMember {
  readonly characterId: CharacterId;
  readonly name: string;
  readonly avatarHash: string | null;
}

/** The SHA-256 fingerprint of one clustering pass's input, the identity two archetype reads compare; never a row id. */
type PassId = Branded<"PassId">;
const passIdSchema = brandedId("PassId");
/** The one mint of a pass identity from the fingerprint the clustering computed. */
export const mintPassId = (fingerprint: string): PassId => passIdSchema.parse(fingerprint);

/** One character archetype — a k-means cluster of an owner's card embeddings, labelled from the dominant
 *  distilled facets. `members` retains the complete grouping; finders bound their own display. */
export interface Archetype {
  readonly baseLabel: string;
  readonly passId: PassId;
  readonly generationId: EmbedGenerationId;
  readonly fingerprint: string | null;
  readonly label: string;
  readonly genre: string | null;
  readonly tone: string | null;
  readonly topTags: string[];
  readonly size: number;
  readonly members: ArchetypeMember[];
  readonly model: string;
}

/** One art-style cluster — k-means over avatar vectors, labelled by dominant caption artStyle/mood. */
export interface VisualArchetype {
  readonly baseLabel: string;
  readonly passId: PassId;
  readonly generationId: EmbedGenerationId;
  readonly fingerprint: string | null;
  readonly label: string;
  readonly genre: string | null;
  readonly tone: string | null;
  /** Members whose current portraits carry a visual-analysis breakdown. */
  readonly analysedMembers: number;
  readonly artStyle: string | null;
  readonly palette: string | null;
  readonly mood: string | null;
  readonly size: number;
  readonly members: ArchetypeMember[];
  readonly model: string;
}

/** One (genre, model) routing row — which model was used for the owner's distilled genre and how it performed. */
export interface ModelRoutingRow {
  readonly genre: string;
  readonly model: string;
  readonly provider: string | null;
  readonly generations: number;
  readonly tokensOut: number | null;
  /** Dominant provenance across the character/model rows aggregated into this route. */
  readonly tokensOutProvenance: TokenProvenance;
  readonly avgGenTimeMs: number | null;
  readonly genTimeSamples: number;
  /** `null` = no generation in this route recorded a dollar cost. */
  readonly costUsd: number | null;
  /** The part of `costUsd` a route's price estimated; `null` exactly when `costUsd` is. */
  readonly estimatedCostUsd: number | null;
}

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
