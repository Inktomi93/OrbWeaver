// schema/stats — the four per-owner usage-economics rollups, the canon-version fence that keeps a
// concurrent rebuild from replacing a newer live delta, and the spend ledger for priced calls with no canon row
// of their own (producer: domain/stats). ECONOMICS ONLY
// (turn counts · words · tokens · cost · cache · timing) — ZERO vector columns (the
// `stats-no-vector-tables` dep-cruiser rule; the type-enforced economics↔semantics line,
// docs/law/Knowledge-Cluster.md invariant 5: discovery is semantics, stats is economics, they share no tables).
//
// OWNERSHIP STAMP (ledger D23 — the one-FK-to-an-owned-parent test):
//   • owner_stats / daily_stats / model_stats KEEP `ownerId` — they are PARENTLESS per-user aggregates
//     (owner × {— | quarter-hour bucket | model×provider}); `ownerId` is the row's OWN key, not a redundant mirror.
//     FK users RESTRICT (a user with a rollup cannot be hard-deleted out from under it).
//   • character_stats DROPS `ownerId` — it has a single owning parent (the character), so the owner is
//     reachable by ONE FK (`characterId → characters.ownerId`); per-owner reads scope via
//     `characterId ∈ {my characters}` (the leaderboard/character verbs JOIN characters). Keyed on
//     `characterId` (FK characters CASCADE — the rollup dies with its character).
//
// KEYS: owner_stats PK = `ownerId` NATURAL — the per-user row IS keyed by the user; there is no second id.
// character_stats / daily_stats / model_stats carry
// a TypeID `id` PK (minted in `packages/server/src/domain/spend/persistence/apply-delta.ts` via `ID_PREFIX.{characterStat,dailyStat,modelStat}`)
// PLUS a UNIQUE on their natural business key — that unique is the live-delta UPSERT conflict target
// (`character`, `(owner, bucketStart)`, `(owner, model, provider)`).
//
// `model_stats.provider` is `NOT NULL DEFAULT '(unknown)'` — LOAD-BEARING: the
// `(ownerId, model, provider)` unique-index upsert relies on it. SQLite treats SQL
// NULLs as DISTINCT, so a true-NULL provider would never conflict-match and would accumulate duplicate
// rows across every recompute. `@orb/kit/stats-tally.modelKey` coalesces `null → '(unknown)'` for BOTH the
// live delta AND reconcile; this schema default is the third key site that must coalesce identically.
//
// TIMESTAMPS are plain EPOCH-MS NUMBER columns (`integer`), never drizzle `timestamp_ms`/Date — the stats
// views type every timestamp as `number` and the delta's `now`/`firstAt`/`lastAt` are epoch-ms numbers.
// `firstChatAt` (MIN) · `lastActivityAt` (MAX) · `maxContextTokens` (MAX) are NON-additive extrema merged
// by MIN/MAX in the upsert, not `col += delta`. `computedAt` (MAX) is freshness.
// NO TTFT/gen percentile columns anywhere — percentiles are computed ON READ, never stored.
//
// Cache economics (`cacheReadTokens`/`cacheWriteTokens`) + `maxContextTokens` are OWNER + MODEL grain only,
// NOT per-character — character_stats omits them.

import type { ProviderId } from "@orb/contracts/inference";
import { SPEND_LEDGER_KINDS } from "@orb/contracts/stats";
import type { CharacterId, CharacterStatId, DailyStatId, ModelId, ModelStatId, SpendLedgerId, UserId } from "@orb/kit/ids";
import { MODEL_PROVIDER_UNKNOWN } from "@orb/kit/stats-tally";
import { sql } from "drizzle-orm";
import { check, index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { nulFreeText } from "../custom-types/index.ts";
import { checkList } from "../query/check-list.ts";

import { characters } from "./character.ts";
import { users } from "./users.ts";

// The `(unknown)` provider sentinel — see header. Mirrors `@orb/kit/stats-tally.modelKey`'s null-coalesce
// and the read-side model/latency keys; all three MUST stay aligned.
const PROVIDER_FALLBACK = MODEL_PROVIDER_UNKNOWN;

// ── NO NON-NEGATIVE COUNTER CHECK HERE, AND THE PREMISE THAT ASKED FOR ONE IS REFUTED ──
//
// The finding was: ~40 additive counters across these four tables, zero `check(` references, so a
// reconciliation bug could store a negative total and every reader would render it as fact. The whole
// counter-check sweep rested on one stated premise — *"in every case the application layer currently prevents the
// bad row"* — and for the stats rollups THAT IS FALSE. Measured, not reasoned:
// `check("character_stats_counters_check", …)` was written, the baseline regenerated, and FOUR existing
// integration tests went red on `SQLITE_CONSTRAINT: character_stats_counters_check` — ordinary chat
// editing, not an edge case (`verbs/edit.int.test.ts` editReasoning/clearReasoning, selectVariant,
// applyProseRewrite; `engine/engine-stats.suite.int.test.ts` the swipe/continue/impersonate drift gate).
//
// THE MECHANISM, source-pinned: `packages/server/src/domain/spend/persistence/apply-delta.ts` plants THE DELTA ITSELF as the
// inserted row (`chats: n(delta.characterChats)`, …) and only the ON CONFLICT arm accumulates
// (`col + excluded.col`). So a NEGATIVE delta — clearing reasoning, deleting a slot, moving a selection —
// against a character with no rollup row yet inserts a negative row DIRECTLY, and against an existing one
// can dip a column below zero between the live write and the reconcile that repairs it. A transiently
// negative counter is not a corruption in this design; it is the accumulator mid-flight, and reconcile
// (`persistence/rebuild-from-canon.ts`) is the thing that makes it true again.
//
// So the honest verdict is that "every counter is always >= 0" is NOT an invariant of these tables, and a
// CHECK asserting it does not harden the schema — it breaks message editing. The floor was REFUSED rather
// than shipped, and clamping the writers instead would be a behaviour change to the economics domain that
// also masks the very drift reconcile exists to surface. If a stats-drift row ever wants a physical guard,
// the constrainable property is the RECONCILED state, not the live one — which is a trigger or a verify
// gate over `rebuild-from-canon`'s output, not a column CHECK.

// stats_canon_versions — monotonic per-owner mutation fence for the two stats writers. Every live delta
// increments this row in the SAME batch as canon + rollups; reconcile snapshots it around its streamed
// scan/replace and retries only the owner whose canon moved. It is deliberately separate from owner_stats:
// reconcile replaces that rollup, while this ownership token must survive the replacement unchanged.
export const statsCanonVersions = sqliteTable("stats_canon_versions", {
  ownerId: nulFreeText("owner_id")
    .$type<UserId>()
    .primaryKey()
    .references(() => users.id, { onDelete: "restrict" }),
  version: integer("version").notNull().default(0),
});

// owner_stats — per-user GLOBAL totals (owner × —), one row per user. NATURAL PK on `ownerId`.
// Always written by reconcile (even all-zeros) so `freshness` distinguishes computed-empty from never-run.
export const ownerStats = sqliteTable("owner_stats", {
  // NATURAL PK + FK users RESTRICT (D23 parentless aggregate — the user is the key, not a mirror).
  ownerId: nulFreeText("owner_id")
    .$type<UserId>()
    .primaryKey()
    .references(() => users.id, { onDelete: "restrict" }),
  // Owner-grain counts. `characters` is the owner's characters holding a seat in a started room; a first seat, a delete and
  // a handoff re-point move it live (packages/server/src/domain/spend/persistence/character-census.ts), and a rebuild counts the same set.
  characters: integer("characters").notNull().default(0),
  chats: integer("chats").notNull().default(0),
  userTurns: integer("user_turns").notNull().default(0),
  assistantTurns: integer("assistant_turns").notNull().default(0),
  systemTurns: integer("system_turns").notNull().default(0),
  swipes: integer("swipes").notNull().default(0),
  userWords: integer("user_words").notNull().default(0),
  assistantWords: integer("assistant_words").notNull().default(0),
  swipeWords: integer("swipe_words").notNull().default(0),
  tokensIn: integer("tokens_in").notNull().default(0),
  tokensOut: integer("tokens_out").notNull().default(0),
  tokensInMeasuredSamples: integer("tokens_in_measured_samples").notNull().default(0),
  tokensInEstimatedSamples: integer("tokens_in_estimated_samples").notNull().default(0),
  tokensOutMeasuredSamples: integer("tokens_out_measured_samples").notNull().default(0),
  tokensOutEstimatedSamples: integer("tokens_out_estimated_samples").notNull().default(0),
  // `real` — cost is fractional USD (the additive `col += delta` metric).
  costUsd: real("cost_usd").notNull().default(0),
  costSamples: integer("cost_samples").notNull().default(0),
  notionalCostSamples: integer("notional_cost_samples").notNull().default(0),
  // The part of `costUsd` whose cost provenance is `estimated` (no provider bill: a route's price or a subscription's
  // notional cost); every grain with a `cost_usd` carries its share. NULL, with no default: a row written before the share
  // existed has no record of it, so it reads unknown and never measured; SQL `NULL + x` keeps a live delta from inventing
  // one, and a Recompute writes the share from canon on every row it recreates.
  estimatedCostUsd: real("estimated_cost_usd"),
  genTimeMs: integer("gen_time_ms").notNull().default(0),
  genSamples: integer("gen_samples").notNull().default(0),
  reasoningGenerations: integer("reasoning_generations").notNull().default(0),
  reasoningMs: integer("reasoning_ms").notNull().default(0),
  activeIdxSum: integer("active_idx_sum").notNull().default(0),
  variantMessages: integer("variant_messages").notNull().default(0),
  forkedChats: integer("forked_chats").notNull().default(0),
  contentChars: integer("content_chars").notNull().default(0),
  // Cache economics — OWNER + MODEL grain only; live-only (0 on ST imports).
  cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
  cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
  // Owner-only MAX extremum (epoch-ms-independent); null until a live turn supplies it (null on imports).
  maxContextTokens: integer("max_context_tokens"),
  // Extrema (epoch-ms numbers): firstChatAt MIN-merged, lastActivityAt MAX-merged.
  firstChatAt: integer("first_chat_at"),
  lastActivityAt: integer("last_activity_at"),
  // MAX-merged freshness stamp (epoch-ms).
  computedAt: integer("computed_at").notNull(),
});

// character_stats — per-character totals, ONE row per character (grouped on `characters.id`
// directly under D28 — there is no character_versions to collapse). NO `ownerId` (D23 — derive via
// characterId → characters.ownerId). NO cache / maxContextTokens (owner+model grain only).
export const characterStats = sqliteTable(
  "character_stats",
  {
    // TypeID PK (`character_stat_…`), minted in packages/server/src/domain/spend/persistence/apply-delta.ts; brand is type-only, SQL is TEXT.
    id: nulFreeText("id").$type<CharacterStatId>().primaryKey(),
    // The owning character. CASCADE: the rollup dies with its character.
    characterId: nulFreeText("character_id")
      .$type<CharacterId>()
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    chats: integer("chats").notNull().default(0),
    userTurns: integer("user_turns").notNull().default(0),
    assistantTurns: integer("assistant_turns").notNull().default(0),
    systemTurns: integer("system_turns").notNull().default(0),
    swipes: integer("swipes").notNull().default(0),
    userWords: integer("user_words").notNull().default(0),
    assistantWords: integer("assistant_words").notNull().default(0),
    swipeWords: integer("swipe_words").notNull().default(0),
    tokensIn: integer("tokens_in").notNull().default(0),
    tokensOut: integer("tokens_out").notNull().default(0),
    tokensInMeasuredSamples: integer("tokens_in_measured_samples").notNull().default(0),
    tokensInEstimatedSamples: integer("tokens_in_estimated_samples").notNull().default(0),
    tokensOutMeasuredSamples: integer("tokens_out_measured_samples").notNull().default(0),
    tokensOutEstimatedSamples: integer("tokens_out_estimated_samples").notNull().default(0),
    costUsd: real("cost_usd").notNull().default(0),
    costSamples: integer("cost_samples").notNull().default(0),
    notionalCostSamples: integer("notional_cost_samples").notNull().default(0),
    estimatedCostUsd: real("estimated_cost_usd"),
    genTimeMs: integer("gen_time_ms").notNull().default(0),
    genSamples: integer("gen_samples").notNull().default(0),
    reasoningGenerations: integer("reasoning_generations").notNull().default(0),
    reasoningMs: integer("reasoning_ms").notNull().default(0),
    activeIdxSum: integer("active_idx_sum").notNull().default(0),
    variantMessages: integer("variant_messages").notNull().default(0),
    forkedChats: integer("forked_chats").notNull().default(0),
    contentChars: integer("content_chars").notNull().default(0),
    // Extrema (epoch-ms numbers) — MIN/MAX-merged.
    firstChatAt: integer("first_chat_at"),
    lastActivityAt: integer("last_activity_at"),
    computedAt: integer("computed_at").notNull(),
  },
  (table) => [
    // One rollup row per character — the live-delta UPSERT conflict target.
    uniqueIndex("character_stats_character_unique").on(table.characterId),
  ],
);

// daily_stats — the per-owner activity TIMELINE, WIDE format, one row per (owner, UTC quarter-hour bucket).
// KEEPS `ownerId` (D23 parentless aggregate). It stores no calendar day: the day is the viewer's, folded
// from the bucket on the client (`@orb/kit/time.CALENDAR_BUCKET_MS` says why a quarter-hour).
// The timeline credits the MESSAGE stream only: a variant (swipe) bumps `swipes`/`genTimeMs`
// but NOT `tokensIn`/`tokensOut` (the message delta sets those; the variant delta omits dailyTokensIn/Out).
export const dailyStats = sqliteTable(
  "daily_stats",
  {
    // TypeID PK (`daily_stat_…`), minted in packages/server/src/domain/spend/persistence/apply-delta.ts.
    id: nulFreeText("id").$type<DailyStatId>().primaryKey(),
    ownerId: nulFreeText("owner_id")
      .$type<UserId>()
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    // The bucket's start, epoch-ms on a quarter-hour boundary (`@orb/kit/stats-tally.statsBucketStart`).
    bucketStart: integer("bucket_start").notNull(),
    chatsCreated: integer("chats_created").notNull().default(0),
    userTurns: integer("user_turns").notNull().default(0),
    assistantTurns: integer("assistant_turns").notNull().default(0),
    systemTurns: integer("system_turns").notNull().default(0),
    swipes: integer("swipes").notNull().default(0),
    userWords: integer("user_words").notNull().default(0),
    assistantWords: integer("assistant_words").notNull().default(0),
    // The daily token slice (delta `dailyTokensIn`/`dailyTokensOut`) — DECOUPLED from the scalar tokens.
    tokensIn: integer("tokens_in").notNull().default(0),
    tokensOut: integer("tokens_out").notNull().default(0),
    tokensInMeasuredSamples: integer("tokens_in_measured_samples").notNull().default(0),
    tokensInEstimatedSamples: integer("tokens_in_estimated_samples").notNull().default(0),
    tokensOutMeasuredSamples: integer("tokens_out_measured_samples").notNull().default(0),
    tokensOutEstimatedSamples: integer("tokens_out_estimated_samples").notNull().default(0),
    costUsd: real("cost_usd").notNull().default(0),
    costSamples: integer("cost_samples").notNull().default(0),
    notionalCostSamples: integer("notional_cost_samples").notNull().default(0),
    estimatedCostUsd: real("estimated_cost_usd"),
    genTimeMs: integer("gen_time_ms").notNull().default(0),
    // Set by the canon rebuild; the live upsert never touches it, so a bucket flagged migration-approximate stays flagged.
    messageDatesApprox: integer("message_dates_approx", { mode: "boolean" }).notNull().default(false),
    computedAt: integer("computed_at").notNull(),
  },
  (table) => [
    // owner × bucket — the live-delta UPSERT conflict target.
    uniqueIndex("daily_stats_owner_bucket_unique").on(table.ownerId, table.bucketStart),
  ],
);

// model_stats — per-(owner, model, provider) generation provenance. KEEPS `ownerId` (D23 parentless
// aggregate). `provider` NOT NULL DEFAULT '(unknown)' is LOAD-BEARING (see header).
// Cache economics ride here (owner + MODEL grain).
export const modelStats = sqliteTable(
  "model_stats",
  {
    // TypeID PK (`model_stat_…`), minted in packages/server/src/domain/spend/persistence/apply-delta.ts.
    id: nulFreeText("id").$type<ModelStatId>().primaryKey(),
    ownerId: nulFreeText("owner_id")
      .$type<UserId>()
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    model: nulFreeText("model").$type<ModelId>().notNull(),
    // LOAD-BEARING `(unknown)` sentinel — NOT NULL so the (owner, model, provider) unique never splits on
    // a NULL (SQLite NULLs are DISTINCT → duplicate rows across recompute). Coalesced to match modelKey.
    provider: nulFreeText("provider").$type<ProviderId | typeof PROVIDER_FALLBACK>().notNull().default(PROVIDER_FALLBACK),
    generations: integer("generations").notNull().default(0),
    tokensIn: integer("tokens_in").notNull().default(0),
    tokensOut: integer("tokens_out").notNull().default(0),
    tokensInMeasuredSamples: integer("tokens_in_measured_samples").notNull().default(0),
    tokensInEstimatedSamples: integer("tokens_in_estimated_samples").notNull().default(0),
    tokensOutMeasuredSamples: integer("tokens_out_measured_samples").notNull().default(0),
    tokensOutEstimatedSamples: integer("tokens_out_estimated_samples").notNull().default(0),
    genTimeMs: integer("gen_time_ms").notNull().default(0),
    genSamples: integer("gen_samples").notNull().default(0),
    reasoningGenerations: integer("reasoning_generations").notNull().default(0),
    reasoningMs: integer("reasoning_ms").notNull().default(0),
    costUsd: real("cost_usd").notNull().default(0),
    costSamples: integer("cost_samples").notNull().default(0),
    notionalCostSamples: integer("notional_cost_samples").notNull().default(0),
    estimatedCostUsd: real("estimated_cost_usd"),
    // Cache economics — owner + MODEL grain.
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    computedAt: integer("computed_at").notNull(),
  },
  (table) => [
    // owner × model × provider — the live-delta UPSERT conflict target; relies on `provider` NOT NULL.
    uniqueIndex("model_stats_owner_model_provider_unique").on(table.ownerId, table.model, table.provider),
  ],
);

// spend_ledger — one row per PRICED model call that leaves no canon row of its own: a compaction pass (its marker is
// overwritten by the next pass), an image prompt's extraction or caption (the prompt is never persisted), and a paid
// sample of canon that left the owner's stats scope (a deleted room, or a room whose last seat of the owner's went with
// a deleted character). It is the only canon the stats rebuild can re-derive that spend from (`rebuild-from-canon.ts`).
// The spend ledger's own write ops land each row in the same batch as its live delta (`domain/spend/write/ledger-spend.ts`) or as
// the delete that retires its canon (`domain/spend/persistence/retire-canon.ts`).
// OWNER-STAMPED (D23): the funding principal is the owner, and no FK reaches it — the spend is that principal's money,
// not a room's, so the row carries no `chat_id` and outlives the chat the way the live rollup does.
// Money already paid stays paid, so no verb deletes a row to lower spend. The one delete is a seat that brings a
// retired room back into scope: canon carries that spend again, so one retired row per paid sample of the room leaves.
export const spendLedger = sqliteTable(
  "spend_ledger",
  {
    id: nulFreeText("id").$type<SpendLedgerId>().primaryKey(),
    // FK users RESTRICT — the same posture as the stats rollups this row feeds.
    ownerId: nulFreeText("owner_id")
      .$type<UserId>()
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    // CHECK-gated to the contracts tuple, so the row type and the SQL read the same closed set.
    kind: text("kind", { enum: SPEND_LEDGER_KINDS }).notNull(),
    // Fractional USD; only a reported cost is a row (an unpriced call spends nothing to record).
    costUsd: real("cost_usd").notNull(),
    // The call's clock — the live delta's `now`, so the rebuild buckets the spend in the same timeline bucket.
    createdAt: integer("created_at").notNull(),
    // The model bucket a retired canon sample was paid on, so by-model spend survives a rebuild; NULL for every kind
    // with no model rollup and for a sample whose model the canon never named.
    model: nulFreeText("model").$type<ModelId>(),
    provider: nulFreeText("provider").$type<ProviderId>(),
    // A retired sample's cost was notional (a subscription wire), counted apart from billed cost on every grain.
    notional: integer("notional", { mode: "boolean" }).notNull().default(false),
    // The cost's provenance is `estimated` (no provider bill), so every grain counts it in its estimated share.
    estimated: integer("estimated", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [index("spend_ledger_owner_idx").on(t.ownerId, t.createdAt), check("spend_ledger_kind_check", sql.raw(`kind in (${checkList(SPEND_LEDGER_KINDS)})`))],
);
