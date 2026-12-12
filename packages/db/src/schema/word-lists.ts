// schema/word-lists — the Word lists library (producer: domain/word-lists, D358): named lists of phrases, each list
// with one effect on the logit-bias scale. A preset attaches a list BY NAME in its params (`params.wordLists`,
// `params.slopList`), so the name is unique per owner and no junction exists.
//
// Entries live in one JSON array of phrases (the `regex_scripts.behavior` precedent): the list is read and written
// whole, and search and bulk edit run over the loaded list.

import type { WordListSource } from "@orb/contracts/word-lists";
import type { UserId, WordListId } from "@orb/kit/ids";
import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { nulFreeText, stampColumn } from "../custom-types/index.ts";
import { users } from "./users.ts";

export const wordLists = sqliteTable(
  "word_lists",
  {
    id: nulFreeText("id").$type<WordListId>().primaryKey(),
    // A list is the user's authored artifact with no owning parent (D23). User hard-delete cascades their lists.
    ownerId: nulFreeText("owner_id")
      .$type<UserId>()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: nulFreeText("name").notNull(),
    // What the list is for, in its owner's words; NULL when nobody described it.
    description: nulFreeText("description"),
    // One value from `WORD_EFFECT_BAN` to `WORD_EFFECT_MAX` (`@orb/contracts/word-lists`).
    effect: integer("effect").notNull(),
    entries: text("entries", { mode: "json" }).$type<readonly string[]>().notNull(),
    // Where a shipped list comes from, set by its seed; NULL on a list the user made.
    source: text("source", { mode: "json" }).$type<WordListSource>(),
    createdAt: stampColumn("created_at"),
    updatedAt: stampColumn("updated_at"),
  },
  // A preset names a list by name, so one owner holds one list per name; the index also serves the owner's list read.
  (t) => [uniqueIndex("word_lists_owner_name_idx").on(t.ownerId, t.name)],
);
