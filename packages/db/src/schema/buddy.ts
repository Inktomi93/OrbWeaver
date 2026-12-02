// schema/buddy — the buddy's main-database rows (producer: domain/buddy). Workspace content lives in its own file
// (D363), never here.
//
// agent_grants — the agent actions a buddy's user approved for it (D60: the grant set hangs off the agent principal).
// One row per granted action; an absent row is a refusal at `canAgent`. The action CHECK derives from the
// `AGENT_ACTIONS` tuple, never a re-spelled list. Deleting the agent row (and so its owner) deletes its grants.
//
// buddies — the buddy row (D362): the companion the hatch made. Keyed on the agent principal and cascading with it, so
// a user who never hatched has no row. The temperament is the hatch form's; the stats, bond and mood grow only from
// host events, never from model text. Whether the buddy is on is the agent row's own `users.enabled` (D60's third
// switch), not a column here.
//
// buddy_settings — the buddy settings its user sets (D366). An absent row is every default: the context size is then
// the assigned model's window. Keyed on the agent principal, so a user who never hatched has no row to find (D362).
//
// buddy_hatch_runs — a user's run of the draw-your-own hatch: the identity lock, the canonical image and its approval.
// Keyed on the human user, not the agent principal, because a user draws before they hatch. One run per user; a new run
// replaces the old one and its rows. A row sheet is drawn only after `canonical_approved_at` is set, and redrawing the
// canonical image clears the approval and the rows drawn from the old one.
//
// buddy_hatch_rows — one animation row of a run: the sheet drawn for it, or a mirror of its counterpart row (a
// symmetric design only). A row with no sheet and no mirror has no row at all. Deleting the run or the sheet deletes it.
//
// buddy_drawn_sheets — the packed sheets a user's hatch runs made, listed with the imagery-tagged one-shot drawings in
// the picker. The run row is replaced by the next run, so the packed sheet's listing lives here.

// buddy_reactions — the lines the buddy said about host events, kept up to the history cap. The key is the event's own
// host id, so one event reacts once. The newest row's `at` is the user's cooldown clock. A line is never read back into
// a prompt. Deleting the agent row deletes them.

import {
  BUDDY_EVENTS,
  BUDDY_HATCH_LOCK_FIELD_MAX,
  BUDDY_HATCH_LOCK_FIELDS,
  BUDDY_MOODS,
  BUDDY_NAME_MAX,
  BUDDY_OWN_PET_PACK,
  BUDDY_OWN_SHEET_ROWS,
  BUDDY_PET_PACK_IDS,
  BUDDY_REACTION_LINE_MAX,
  BUDDY_REACTION_SOURCES,
  BUDDY_STAT_MAX,
  BUDDY_STATS,
  BUDDY_TEMPERAMENTS,
} from "@orb/contracts/buddy";
import { AGENT_ACTIONS } from "@orb/contracts/identity";
import type { AssetId, UserId } from "@orb/kit/ids";
import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { nulFreeText, stampColumn } from "../custom-types/index.ts";
import { checkList } from "../query/check-list.ts";
import { assets } from "./assets.ts";
import { users } from "./users.ts";

const ACTION_CHECK_LIST = checkList(AGENT_ACTIONS);
const TEMPERAMENT_CHECK_LIST = checkList(BUDDY_TEMPERAMENTS);
const MOOD_CHECK_LIST = checkList(BUDDY_MOODS);
const PET_PACK_CHECK_LIST = checkList(BUDDY_PET_PACK_IDS);
// Every stat column holds 0 to the stat maximum; the columns are named by the stat tuple.
const STATS_CHECK = BUDDY_STATS.map((stat) => `${stat} between 0 and ${String(BUDDY_STAT_MAX)}`).join(" and ");

export const agentGrants = sqliteTable(
  "agent_grants",
  {
    agentUserId: nulFreeText("agent_user_id")
      .$type<UserId>()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    action: text("action", { enum: AGENT_ACTIONS }).notNull(),
    // Rule 9: 0040 and 0041 rebuilt this table, so its stamp carries no stored default from here on.
    grantedAt: integer("granted_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.agentUserId, t.action] }), check("agent_grants_action_check", sql.raw(`action in (${ACTION_CHECK_LIST})`))],
);

export const buddies = sqliteTable(
  "buddies",
  {
    agentUserId: nulFreeText("agent_user_id")
      .$type<UserId>()
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The hatch form's name, or `null` when the user gave none. */
    name: nulFreeText("name"),
    /** The soul line the buddy's own model wrote at the hatch, one capped line with secret shapes removed, or `null`
     *  for the canned soul. It shapes only how the buddy talks. */
    personality: nulFreeText("personality"),
    temperament: text("temperament", { enum: BUDDY_TEMPERAMENTS }).notNull(),
    /** The hatch's pet: a bundled pack's creature (checked against the pack registry at the hatch), or
     *  `own` with the caller's own sheet. */
    petPack: text("pet_pack", { enum: BUDDY_PET_PACK_IDS }).notNull(),
    petCreature: nulFreeText("pet_creature"),
    /** A made-your-own sheet. An asset delete nulls it, and the pet then shows the default. */
    petSheetAssetId: nulFreeText("pet_sheet_asset_id")
      .$type<AssetId>()
      .references(() => assets.id, { onDelete: "set null" }),
    lore: integer("lore").notNull(),
    wit: integer("wit").notNull(),
    warmth: integer("warmth").notNull(),
    mischief: integer("mischief").notNull(),
    focus: integer("focus").notNull(),
    bondXp: integer("bond_xp").notNull().default(0),
    mood: text("mood", { enum: BUDDY_MOODS }).notNull().default("content"),
    /** When the last host event set the mood, or `null` before the first. */
    moodAt: integer("mood_at"),
    /** The user's last activity with the familiar (a chat, a feed, a play, a build), or `null` before the first.
     *  Reading the Den never stamps it: only an action the user took moves the sleep anchor. */
    lastSeenAt: integer("last_seen_at"),
    /** Whether the user lets the buddy remember their work together; off until they turn it on. */
    memoryOn: integer("memory_on", { mode: "boolean" }).notNull().default(false),
    hatchedAt: stampColumn("hatched_at"),
  },
  (t) => [
    check("buddies_temperament_check", sql.raw(`temperament in (${TEMPERAMENT_CHECK_LIST})`)),
    check("buddies_mood_check", sql.raw(`mood in (${MOOD_CHECK_LIST})`)),
    check("buddies_pet_pack_check", sql.raw(`pet_pack in (${PET_PACK_CHECK_LIST})`)),
    // A bundled pet names its creature; a made-your-own one names none.
    check("buddies_pet_shape_check", sql`(${t.petPack} = ${sql.raw(`'${BUDDY_OWN_PET_PACK}'`)}) = (${t.petCreature} is null)`),
    index("buddies_pet_sheet_asset_idx").on(t.petSheetAssetId),
    check("buddies_name_check", sql.raw(`length(name) <= ${String(BUDDY_NAME_MAX)}`)),
    check("buddies_stats_check", sql.raw(STATS_CHECK)),
    check("buddies_bond_xp_check", sql`${t.bondXp} >= 0`),
  ],
);

export const buddyReactions = sqliteTable(
  "buddy_reactions",
  {
    agentUserId: nulFreeText("agent_user_id")
      .$type<UserId>()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The event's host id (a workload, a memory, a snapshot, a chat turn), unique per buddy. */
    eventKey: nulFreeText("event_key").notNull(),
    event: text("event", { enum: BUDDY_EVENTS }).notNull(),
    line: nulFreeText("line").notNull(),
    source: text("source", { enum: BUDDY_REACTION_SOURCES }).notNull(),
    at: stampColumn("at"),
  },
  (t) => [
    primaryKey({ columns: [t.agentUserId, t.eventKey] }),
    index("buddy_reactions_agent_at_idx").on(t.agentUserId, t.at),
    check("buddy_reactions_event_check", sql.raw(`event in (${checkList(BUDDY_EVENTS)})`)),
    check("buddy_reactions_source_check", sql.raw(`source in (${checkList(BUDDY_REACTION_SOURCES)})`)),
    check("buddy_reactions_line_check", sql.raw(`length(line) between 1 and ${String(BUDDY_REACTION_LINE_MAX)}`)),
  ],
);

export const buddyHatchRuns = sqliteTable(
  "buddy_hatch_runs",
  {
    ownerUserId: nulFreeText("owner_user_id")
      .$type<UserId>()
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    identity: nulFreeText("identity").notNull(),
    expression: nulFreeText("expression").notNull(),
    style: nulFreeText("style").notNull(),
    view: nulFreeText("view").notNull(),
    /** Whether the user said the design is left-right symmetric, which lets a mirror row be mirrored instead of drawn. */
    symmetric: integer("symmetric", { mode: "boolean" }).notNull(),
    /** The canonical image, or `null` before it is drawn. An asset delete nulls it, and the run starts over from it. */
    canonicalAssetId: nulFreeText("canonical_asset_id")
      .$type<AssetId>()
      .references(() => assets.id, { onDelete: "set null" }),
    /** When the user approved the canonical image, or `null` while it waits. */
    canonicalApprovedAt: integer("canonical_approved_at"),
    createdAt: stampColumn("created_at"),
  },
  (t) => [
    index("buddy_hatch_runs_canonical_asset_idx").on(t.canonicalAssetId),
    ...BUDDY_HATCH_LOCK_FIELDS.map((field) => check(`buddy_hatch_runs_${field}_check`, sql.raw(`length(${field}) <= ${String(BUDDY_HATCH_LOCK_FIELD_MAX)}`))),
    check("buddy_hatch_runs_approval_check", sql`${t.canonicalApprovedAt} is null or ${t.canonicalAssetId} is not null`),
  ],
);

export const buddyHatchRows = sqliteTable(
  "buddy_hatch_rows",
  {
    ownerUserId: nulFreeText("owner_user_id")
      .$type<UserId>()
      .notNull()
      .references(() => buddyHatchRuns.ownerUserId, { onDelete: "cascade" }),
    row: text("row", { enum: BUDDY_OWN_SHEET_ROWS }).notNull(),
    /** The sheet drawn for the row, or `null` for a mirrored row. */
    sheetAssetId: nulFreeText("sheet_asset_id")
      .$type<AssetId>()
      .references(() => assets.id, { onDelete: "cascade" }),
    mirrored: integer("mirrored", { mode: "boolean" }).notNull(),
    drawnAt: stampColumn("drawn_at"),
  },
  (t) => [
    primaryKey({ columns: [t.ownerUserId, t.row] }),
    index("buddy_hatch_rows_sheet_asset_idx").on(t.sheetAssetId),
    check("buddy_hatch_rows_row_check", sql.raw(`row in (${checkList(BUDDY_OWN_SHEET_ROWS)})`)),
    check("buddy_hatch_rows_shape_check", sql`${t.mirrored} = (${t.sheetAssetId} is null)`),
  ],
);

export const buddyDrawnSheets = sqliteTable(
  "buddy_drawn_sheets",
  {
    ownerUserId: nulFreeText("owner_user_id")
      .$type<UserId>()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sheetAssetId: nulFreeText("sheet_asset_id")
      .$type<AssetId>()
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    /** The place the drawing was made in, from 1: a deleted drawing leaves its number behind, so every later drawing
     *  keeps the number the user first saw. Allocated by the insert, from the owner's highest number (persistence/hatch). */
    number: integer("number").notNull(),
    // Rule 9: the migration that adds `number` rebuilds this table, so its stamp carries no stored default from here on.
    createdAt: integer("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.ownerUserId, t.sheetAssetId] }), index("buddy_drawn_sheets_sheet_asset_idx").on(t.sheetAssetId)],
);

export const buddySettings = sqliteTable(
  "buddy_settings",
  {
    agentUserId: nulFreeText("agent_user_id")
      .$type<UserId>()
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The user's context size in tokens. The loop clamps it to the assigned model's window on every read. */
    contextTokens: integer("context_tokens").notNull(),
    updatedAt: stampColumn("updated_at"),
  },
  (t) => [check("buddy_settings_context_tokens_check", sql`${t.contextTokens} > 0`)],
);
