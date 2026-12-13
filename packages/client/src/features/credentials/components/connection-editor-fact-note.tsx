// The connection editor's fact-row line for an embedder edit, where focus returns once the write settles, and where a
// door or a row's pointer lands.

import type { ReactNode } from "react";
import type { ReindexConfirm } from "#components";
import { EmbedRefusalAlert } from "#components";
import { embedRefusalRowText } from "#lib";
import type { EditorEmbedderCheck, EditorEmbedRefusal } from "./connection-editor-refusal.tsx";
import { EmbedderCheckingStatus } from "./connection-editor-refusal.tsx";
import type { FactRowNote } from "./connection-fact-rows.tsx";

/** The fact row's line: the check while it runs, else the preview's refusal of an edit from that row, else the last
 *  write refusal from that row, which says what was kept because the rollback already put the row back. */
export function factNoteOf(
  checking: EditorEmbedderCheck | null,
  refused: EditorEmbedRefusal | null,
  previewed: ReindexConfirm["refused"],
): FactRowNote | undefined {
  if (checking !== null) {
    return checking.path === null ? undefined : { path: checking.path, content: <EmbedderCheckingStatus /> };
  }
  if (previewed !== null && previewed.row !== null) {
    return { path: previewed.row, content: previewed.line };
  }
  return refused === null || refused.path === null
    ? undefined
    : { path: refused.path, content: <EmbedRefusalAlert refusal={refused.refusal}>{embedRefusalRowText(refused.refusal)}</EmbedRefusalAlert> };
}

/** What the line says under the control at `path`, a control above Advanced that is no fact row; nothing when the line
 *  belongs elsewhere. */
export function noteUnder(note: FactRowNote | undefined, path: string): ReactNode {
  return note?.path === path ? note.content : null;
}

/** A door's arrival and a row's pointer to the row it depends on land on a row or group: centred in the editor's pane,
 *  which scrolls on its own, then focused. */
export function landOnFact(facts: ReadonlyMap<string, HTMLElement>, path: string): void {
  const target = facts.get(path);
  target?.scrollIntoView({ block: "center" });
  target?.focus({ preventScroll: true });
}

/** The pressed Override or Reset goes away with the change, so focus moves to its row as the change is made. */
export function focusFact(facts: ReadonlyMap<string, HTMLElement>, path: string | null): void {
  if (path !== null) {
    facts.get(path)?.focus();
  }
}
