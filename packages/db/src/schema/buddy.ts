// schema/buddy — the buddy's main-database rows (producer: domain/buddy). Workspace content lives in its own file
// (D363), never here.
//
// agent_grants — the agent actions a buddy's user approved for it (D60: the grant set hangs off the agent principal).
// One row per granted action; an absent row is a refusal at `canAgent`. The action CHECK derives from the
// `AGENT_ACTIONS` tuple, never a re-spelled list. Deleting the agent row (and so its owner) deletes its grants.
//
// buddy_settings — the buddy settings its user sets (D366). An absent row is every default: the context size is then
// the assigned model's window. Keyed on the agent principal, so a user who never hatched has no row to find (D362).

import { AGENT_ACTIONS } from "@orb/contracts/identity";
import type { UserId } from "@orb/kit/ids";
import { sql } from "drizzle-orm";
import { check, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { nulFreeText, stampColumn } from "../custom-types/index.ts";
import { checkList } from "../query/check-list.ts";
import { users } from "./users.ts";

const ACTION_CHECK_LIST = checkList(AGENT_ACTIONS);

export const agentGrants = sqliteTable(
  "agent_grants",
  {
    agentUserId: nulFreeText("agent_user_id")
      .$type<UserId>()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    action: text("action", { enum: AGENT_ACTIONS }).notNull(),
    grantedAt: stampColumn("granted_at"),
  },
  (t) => [primaryKey({ columns: [t.agentUserId, t.action] }), check("agent_grants_action_check", sql.raw(`action in (${ACTION_CHECK_LIST})`))],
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
