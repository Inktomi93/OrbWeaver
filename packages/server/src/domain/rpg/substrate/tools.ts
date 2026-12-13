import type { RpgJournalType, RpgToolName } from "@orb/contracts/rpg";
import { z } from "zod";

/** The `update_inventory` wire tool name — the one spelling a round that answers only for items and coin filters its tool
 *  set by, pinned to the validated tuple like {@link ROLL_DICE_TOOL_NAME}. */
export const UPDATE_INVENTORY_TOOL_NAME = "update_inventory" satisfies RpgToolName;

/** The type a type-less journal entry HEALS to — the neutral built-in kind, so a beat whose only
 *  defect is a missing `type` still lands and still renders. One home: the applier heals through
 *  {@link journalTypeFor}, the observability counts the same absence, and neither can drift from the other. */
const RPG_JOURNAL_TYPE_FALLBACK: RpgJournalType = "note";

/** Resolve a journal entry's type: the model's `type` if it emitted one, else the healed
 *  {@link RPG_JOURNAL_TYPE_FALLBACK} (the nested-required blind spot — the `journalTitleFor` precedent). */
export function journalTypeFor(args: { readonly type?: RpgJournalType | undefined }): RpgJournalType {
  return args.type ?? RPG_JOURNAL_TYPE_FALLBACK;
}

/** The journal title cap for a derived title (a short head of the content when the model omitted `title`). */
const DERIVED_TITLE_MAX = 60;
/** First-sentence boundary (a terminator followed by whitespace) — hoisted (top-level-regex lint). */
const SENTENCE_BOUNDARY = /(?<=[.!?])\s/;

/** Resolve a journal entry's title: the model's `title` if present, else DERIVED from the content head (first
 *  line / first sentence, capped) — the small-model-robust arm. A content-less-AND-title-less
 *  entry yields `""` (the caller drops it — a genuinely empty beat). */
export function journalTitleFor(args: { readonly title?: string | undefined; readonly content: string }): string {
  const title = args.title?.trim();
  if (title !== undefined && title.length > 0) {
    return title;
  }
  // Derive from the content head: the first line, then the first sentence, capped — a legible beat label.
  const firstLine = args.content.split("\n", 1)[0]?.trim() ?? "";
  const head = firstLine.split(SENTENCE_BOUNDARY, 1)[0]?.trim() ?? firstLine;
  return head.length > DERIVED_TITLE_MAX ? `${head.slice(0, DERIVED_TITLE_MAX).trimEnd()}…` : head;
}

// Strip mode: also reads model output.
/** `roll_dice` — bake-once, zero state (the ToolCallRecord on the variant IS the canon stamp). */
export const rollDiceArgsSchema = z
  .object({
    notation: z.string().min(1),
    reason: z.string().optional(),
  })
  .strip();

/** The key a quest or objective NAME matches by: letter case and surrounding whitespace folded, because a model
 *  writes "the dragon" and "The Dragon " for one quest. The `rpg.extract.tool.upsertQuest` description tells the
 *  model this rule. */
export function rpgNameMatchKey(name: string): string {
  return name.trim().toLowerCase();
}
