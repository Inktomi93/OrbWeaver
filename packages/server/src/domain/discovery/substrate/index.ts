import { tokenProvenanceSchema } from "@orb/contracts/chat";
import type {
  AskCardAnswer,
  BrowseCharacter,
  BrowseCharactersPage,
  BrowseSort,
  CatalogStats,
  CharacterComparison,
  CharacterComparisonDeep,
  CharacterDossier,
  CharacterFacets,
  CharacterSummaryView,
  ComparedCharacter,
  ComparisonNarrative,
  CorpusCoverage,
  CorpusPoint,
  DistillStats,
  DossierNeighbor,
  DuplicateCharacterPair,
  DuplicateChatPair,
  DuplicateRelation,
  FacetCount,
  ForgottenGem,
  HomeView,
  ImageDuplicatePair,
  ImageFacetMember,
  ImageFacets,
  ImageSkip,
  KeywordCount,
  PortraitAlignment,
  PortraitAlignmentReport,
  SimilarChat,
  SimilarityGraph,
  SimilarityGraphEdge,
  SimilarityGraphNode,
  SwipeHotspot,
  TagCount,
  ThemeDetail,
  ThemeDriftBucket,
  ThemeDriftTheme,
  ThemeMember,
  ThemeTimelineBucket,
} from "@orb/contracts/discovery";
import { BROWSE_SORTS, browseCursorSchema, RELATIONS, THEME_LEVELS } from "@orb/contracts/discovery";
import { IMAGE_SKIP_REASONS } from "@orb/contracts/embeddings";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import { themeRowSchema } from "./artifacts.ts";
import { corpusDigestSourceSchema } from "./source.ts";

const duplicateRelationSchema = z.enum(RELATIONS) satisfies z.ZodType<DuplicateRelation>;

/** The page CEILING for every discovery top-N read (`similarChats`, `swipeHotspots`, `forgottenGems`,
 *  `topKeywords`, `cooccurringKeywords`, `characterKeywords`, `duplicate*`, `browseCharacters`), enforced at
 *  the transport trust boundary (the `CHARACTER_LIST_MAX_LIMIT` precedent). These are top-N analytics over a
 *  GROWING library (characters/keywords/chats), and the domain verbs page an unbounded SQL `.limit()`, so an
 *  over-bound ask is a BAD_REQUEST rather than an unbounded fetch. Generous: clients ask ≤ ~40. */
export const DISCOVERY_LIST_MAX_LIMIT = 500;

/** The node CEILING for the `similarityGraph` read (`maxNodes`), enforced at the transport trust boundary.
 *  Unlike the top-N reads above this is an ALL-PAIRS in-RAM projection (O(n²)), so an unbounded `maxNodes`
 *  is a self-DoS: the verb defaults to 120 highest-degree characters; this caps an over-ask rather than
 *  letting a huge library project a quadratic graph. Generous over the 120 default, bounded for the O(n²). */
export const DISCOVERY_GRAPH_MAX_NODES = 500;

export const browseSortSchema = z.enum(BROWSE_SORTS) satisfies z.ZodType<BrowseSort>;

/** The browse page size when the caller names none. Small enough that the corpus pane's first paint is one
 *  short page, large enough that a scroll past it is rare — the `VirtualList` tail-fetch covers the rest. */
export const BROWSE_DEFAULT_LIMIT = 60;

const [recentCursor, nameCursor] = browseCursorSchema.options;
const browseCursorOutputSchema = z.discriminatedUnion("sort", [recentCursor.strict(), nameCursor.strict()]);

export const duplicateCharacterPairSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.duplicateCharacterPair),
  characterIdA: typeIdSchema(ID_PREFIX.character),
  characterIdB: typeIdSchema(ID_PREFIX.character),
  nameA: z.string(),
  nameB: z.string(),
  similarity: z.number(),
  model: z.string(),
  computedAt: z.number(),
}) satisfies z.ZodType<DuplicateCharacterPair>;

export const duplicateChatPairSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.duplicateChatPair),
  chatIdA: typeIdSchema(ID_PREFIX.chat),
  chatIdB: typeIdSchema(ID_PREFIX.chat),
  titleA: z.string().nullable(),
  titleB: z.string().nullable(),
  similarity: z.number(),
  relation: duplicateRelationSchema,
  computedAt: z.number(),
}) satisfies z.ZodType<DuplicateChatPair>;

export const distillStatsSchema = z.strictObject({
  scanned: z.number(),
  distilled: z.number(),
  skipped: z.number(),
  failed: z.number(),
}) satisfies z.ZodType<DistillStats>;

const browseCharacterSchema = z.strictObject({
  characterId: typeIdSchema(ID_PREFIX.character),
  name: z.string(),
  genre: z.string().nullable(),
  tone: z.string().nullable(),
  setting: z.string().nullable(),
  elevatorPitch: z.string().nullable(),
  avatarHash: z.string().nullable(),
  createdAt: z.number(),
}) satisfies z.ZodType<BrowseCharacter>;

export const browseCharactersPageSchema = z.strictObject({
  items: z.array(browseCharacterSchema),
  nextCursor: browseCursorOutputSchema.nullable(),
  totalCount: z.number(),
}) satisfies z.ZodType<BrowseCharactersPage>;

const facetCountSchema = z.strictObject({ value: z.string(), count: z.number() }) satisfies z.ZodType<FacetCount>;

export const characterFacetsSchema = z.strictObject({
  genres: z.array(facetCountSchema),
  tones: z.array(facetCountSchema),
  settings: z.array(facetCountSchema),
}) satisfies z.ZodType<CharacterFacets>;

export const corpusPointSchema = z.strictObject({
  characterId: typeIdSchema(ID_PREFIX.character),
  name: z.string(),
  genre: z.string().nullable(),
  x: z.number(),
  y: z.number(),
}) satisfies z.ZodType<CorpusPoint>;

const similarityGraphNodeSchema = z.strictObject({
  characterId: typeIdSchema(ID_PREFIX.character),
  name: z.string(),
}) satisfies z.ZodType<SimilarityGraphNode>;

const similarityGraphEdgeSchema = z.strictObject({
  source: typeIdSchema(ID_PREFIX.character),
  target: typeIdSchema(ID_PREFIX.character),
  similarity: z.number(),
}) satisfies z.ZodType<SimilarityGraphEdge>;

export const similarityGraphSchema = z.strictObject({
  nodes: z.array(similarityGraphNodeSchema),
  edges: z.array(similarityGraphEdgeSchema),
}) satisfies z.ZodType<SimilarityGraph>;

export const similarChatSchema = z.strictObject({
  chatId: typeIdSchema(ID_PREFIX.chat),
  title: z.string().nullable(),
}) satisfies z.ZodType<SimilarChat>;

export const keywordCountSchema = z.strictObject({ keyword: z.string(), count: z.number(), computedAt: z.number() }) satisfies z.ZodType<KeywordCount>;

const tagCountSchema = z.strictObject({ tag: z.string(), count: z.number() }) satisfies z.ZodType<TagCount>;

export const catalogStatsSchema = z.strictObject({
  genres: z.array(facetCountSchema),
  tones: z.array(facetCountSchema),
  topTags: z.array(tagCountSchema),
  totalDistilled: z.number(),
  totalCharacters: z.number(),
}) satisfies z.ZodType<CatalogStats>;

const comparedCharacterSchema = z.strictObject({
  name: z.string(),
  genre: z.string().nullable(),
  tone: z.string().nullable(),
  pitch: z.string().nullable(),
}) satisfies z.ZodType<ComparedCharacter>;

export const characterComparisonSchema = z.strictObject({
  a: comparedCharacterSchema,
  b: comparedCharacterSchema,
  sameGenre: z.boolean(),
  sameTone: z.boolean(),
  sharedTags: z.array(z.string()),
  onlyA: z.array(z.string()),
  onlyB: z.array(z.string()),
  redundancy: z.number(),
}) satisfies z.ZodType<CharacterComparison>;

const comparisonNarrativeSchema = z.strictObject({
  summary: z.string(),
  overlap: z.string(),
  distinction: z.string(),
  degraded: z.boolean(),
}) satisfies z.ZodType<ComparisonNarrative>;

export const characterComparisonDeepSchema = characterComparisonSchema.extend({
  narrative: comparisonNarrativeSchema,
}) satisfies z.ZodType<CharacterComparisonDeep>;

export const askCardAnswerSchema = z.strictObject({
  answer: z.string(),
  grounded: z.boolean(),
  degraded: z.boolean(),
  sampledMessages: z.number(),
}) satisfies z.ZodType<AskCardAnswer>;

export const swipeHotspotSchema = z.strictObject({
  messageId: typeIdSchema(ID_PREFIX.message),
  seq: z.number(),
  variantCount: z.number(),
  snippet: z.string(),
}) satisfies z.ZodType<SwipeHotspot>;

const themeDriftThemeSchema = z.strictObject({
  clusterIdx: z.number(),
  themeName: z.string().nullable(),
  count: z.number(),
  computedAt: z.number(),
}) satisfies z.ZodType<ThemeDriftTheme>;

export const themeDriftBucketSchema = z.strictObject({
  bucketStart: z.int(),
  themes: z.array(themeDriftThemeSchema),
}) satisfies z.ZodType<ThemeDriftBucket>;

const themeTimelineBucketSchema = z.strictObject({ bucketStart: z.int(), count: z.number() }) satisfies z.ZodType<ThemeTimelineBucket>;

export const forgottenGemSchema = z.strictObject({
  characterId: typeIdSchema(ID_PREFIX.character),
  name: z.string(),
  avatarHash: z.string().nullable(),
  messageCount: z.number(),
  lastActiveAt: z.number(),
  tokensOut: z.number().nullable(),
  tokensOutProvenance: tokenProvenanceSchema,
}) satisfies z.ZodType<ForgottenGem>;

const corpusCoverageSchema = z.strictObject({ characters: z.number() }) satisfies z.ZodType<CorpusCoverage>;

export const homeViewSchema = z.strictObject({
  coverage: corpusCoverageSchema,
  sceneThemes: z.array(themeRowSchema),
  arcThemes: z.array(themeRowSchema),
  duplicateCounts: z.strictObject({ characters: z.number(), chats: z.number(), identicalCharacterPairs: z.number() }),
}) satisfies z.ZodType<HomeView>;

const themeMemberSchema = z.strictObject({
  characterId: typeIdSchema(ID_PREFIX.character),
  name: z.string(),
  count: z.number(),
}) satisfies z.ZodType<ThemeMember>;

const dossierNeighborSchema = z.strictObject({
  characterId: typeIdSchema(ID_PREFIX.character),
  name: z.string(),
  relevance: z.number(),
  avatarHash: z.string().nullable(),
  genre: z.string().nullable(),
  tone: z.string().nullable(),
  elevatorPitch: z.string().nullable(),
}) satisfies z.ZodType<DossierNeighbor>;

export const characterDossierSchema = z.strictObject({
  name: z.string(),
  genre: z.string().nullable(),
  tone: z.string().nullable(),
  elevatorPitch: z.string().nullable(),
  tags: z.array(z.string()),
  portrait: z.strictObject({ avatarHash: z.string(), alignment: z.number() }).nullable(),
  refineryScore: z.number().nullable(),
  similar: z.array(dossierNeighborSchema),
}) satisfies z.ZodType<CharacterDossier>;

export const characterSummaryViewSchema = z.strictObject({
  overview: z.string().nullable(),
  subGenres: z.array(z.string()),
  model: z.string(),
  computedAt: z.number(),
}) satisfies z.ZodType<CharacterSummaryView>;

export const themeDetailSchema = z.strictObject({
  sources: z.array(corpusDigestSourceSchema).readonly(),
  sourceLimit: z.number(),
  id: typeIdSchema(ID_PREFIX.themeCluster),
  level: z.enum(THEME_LEVELS),
  size: z.number(),
  timeline: z.array(themeTimelineBucketSchema),
  members: z.array(themeMemberSchema),
}) satisfies z.ZodType<ThemeDetail>;

export const imageDuplicatePairSchema = z.strictObject({
  characterIdA: typeIdSchema(ID_PREFIX.character),
  nameA: z.string(),
  characterIdB: typeIdSchema(ID_PREFIX.character),
  nameB: z.string(),
  similarity: z.number(),
}) satisfies z.ZodType<ImageDuplicatePair>;

const portraitAlignmentSchema = z.strictObject({
  characterId: typeIdSchema(ID_PREFIX.character),
  name: z.string(),
  avatarHash: z.string().nullable(),
  alignment: z.number(),
  rating: z.string().nullable(),
  artStyle: z.string().nullable(),
}) satisfies z.ZodType<PortraitAlignment>;

export const portraitAlignmentReportSchema = z.strictObject({
  count: z.number(),
  mean: z.number(),
  median: z.number(),
  characters: z.array(portraitAlignmentSchema),
}) satisfies z.ZodType<PortraitAlignmentReport>;

export const imageFacetsSchema = z.strictObject({
  total: z.number(),
  captioned: z.number(),
  artStyles: z.array(facetCountSchema),
  palettes: z.array(facetCountSchema),
  moods: z.array(facetCountSchema),
  ratings: z.array(facetCountSchema),
  shotTypes: z.array(facetCountSchema),
  cameraAngles: z.array(facetCountSchema),
  genders: z.array(facetCountSchema),
  coverage: z.array(facetCountSchema),
  bodyTypes: z.array(facetCountSchema),
  outfitTypes: z.array(facetCountSchema),
  topTags: z.array(facetCountSchema),
}) satisfies z.ZodType<ImageFacets>;

export const imageSkipSchema = z.strictObject({
  assetId: typeIdSchema(ID_PREFIX.asset),
  reason: z.enum(IMAGE_SKIP_REASONS),
  width: z.int().nullable(),
  height: z.int().nullable(),
  skippedAt: z.number(),
}) satisfies z.ZodType<ImageSkip>;

export const imageFacetMemberSchema = z.strictObject({
  characterId: typeIdSchema(ID_PREFIX.character),
  name: z.string(),
  avatarHash: z.string().nullable(),
  caption: z.string().nullable(),
}) satisfies z.ZodType<ImageFacetMember>;
