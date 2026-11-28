// The accessible names the Characters section prints on its library, editor and dialogs. A zero-import leaf, so a spec's
// node side reads them without loading the component graph.

/** Each card facet's row and drill-in heading, keyed by facet id; `character-card-facets.ts` reads one per row. */
export const CHARACTER_FACET_LABELS = {
  description: "Description",
  personality: "Personality",
  scenario: "Scenario",
  exampleMessages: "Example messages",
  creatorNotes: "Creator notes",
  systemPrompt: "System prompt",
  postHistoryInstructions: "Post-history instructions",
  depthPrompt: "Note at depth",
  regexScripts: "Regex scripts",
  provenance: "Provenance",
} as const;

/** The landing's title once the library has someone to resume. */
export const CHARACTER_LANDING_RESUME_TITLE = "Pick up where you left off";

/** The landing's starred shelf, named with the server's starred count. */
export function characterStarredShelfName(count: number): string {
  return `Starred · ${String(count)}`;
}

/** The word a Recently chatted face's stamp line opens with, before how long ago and how many chats. */
export const CHARACTER_CHATTED_STAMP_LEAD = "chatted";

/** The stamp line under a Just added face: how long ago the character joined the library. */
export function characterAddedStamp(ago: string): string {
  return `added ${ago}`;
}

/** A landing face's name says what the press does, so a resume face and the library row it sits beside are two
 *  offers, not two doors with one name (WCAG 2.5.3). `starred` rides the tail, so the verb leads in both arms. */
export function characterFaceName(name: string, stamp: string | null, starred: boolean, resumes: boolean): string {
  const offer = resumes ? `Resume the chat with ${name}` : name;
  // The visible stamp ("chatted 3h ago · 4 chats") is part of the button's label, so the name carries every word of it (WCAG 2.5.3).
  const stamped = stamp === null ? offer : `${offer}, ${stamp}`;
  return starred ? `${stamped}, starred` : stamped;
}

/** The Look tab's select item that follows the global theme. */
export const CHARACTER_INHERIT_LABEL = "Inherit";

/** The create dialog's title and the compact band button's name. */
export const CHARACTER_NEW_NAME = "New character";

/** The Context pane's header tablist, named for the artifact. */
export const CHARACTER_CONTEXT_TABLIST_NAME = "Character";

/** The context pane's overview card and drilled facet tab. */
export const CHARACTER_OVERVIEW_TAB_LABEL = "Overview";

/** The context pane's appearance tab. */
export const CHARACTER_LOOK_TAB_LABEL = "Look";

/** The context pane's card trust tab. */
export const CHARACTER_TRUST_TAB_LABEL = "Trust";

/** The Trust tab's HTML-trust ladder control. */
export const CHARACTER_HTML_TRUST_LABEL = "HTML rendering";

/** The closed filter disclosure names what it opens, not the act: collapsed, nothing else on the rail says
 *  Favorites, Archived or a tag vocabulary exist. It must stay one rail cell wide, because a wider cell wraps
 *  at the docked width. The open arm says how to put the filters away, since its contents are on screen. */
export const CHARACTER_FILTERS_CLOSED_LABEL = "Favorites, archived & tags";

/** The closed label on a library with no tags yet, so the door never promises a vocabulary it cannot open. */
export const CHARACTER_FILTERS_CLOSED_LABEL_NO_TAGS = "Favorites & archived";

/** The filter disclosure's open label. */
export const CHARACTER_FEWER_FILTERS_LABEL = "Fewer filters";

/** The open disclosure's name, which says what closing it puts away. */
export function characterFiltersOpenName(hasTags: boolean): string {
  return hasTags ? "Fewer filters: hide the tag vocabulary" : "Fewer filters: hide the filter options";
}

/** The closed disclosure's name: its visible label, then what opening it does. */
export function characterFiltersClosedName(closedLabel: string, noTagsYet: boolean): string {
  return noTagsYet ? `${closedLabel}: show more filters, no tags yet` : `${closedLabel}: show more filters`;
}

/** The filter rail's door to the tags that do not fit, by how many are hidden. */
export function characterShowMoreTagsName(count: string): string {
  return `Show ${count} more tags`;
}

/** The band's icon-only door to the import dialog, and that dialog's name. */
export const CHARACTER_IMPORT_NAME = "Import a character card";

/** The create dialog's supporting line under its title. */
export const CHARACTER_NEW_DESCRIPTION = "Give them a name and a one-line description. You can flesh out the rest in the editor.";

/** The create dialog's name field. */
export const CHARACTER_NAME_FIELD_NAME = "Character name";

/** The create dialog's description field. */
export const CHARACTER_DESCRIPTION_FIELD_NAME = "Character description";

/** The library list's default name. */
export const CHARACTER_LIBRARY_NAME = "Character library";

/** The library's sort select. */
export const CHARACTER_SORT_NAME = "Sort characters";

/** The View group's flat-to-categorized toggle. */
export const CHARACTER_GROUP_BY_TAG_NAME = "Group by tag";

/** The View group's bulk mode toggle. */
export const CHARACTER_SELECT_MULTIPLE_NAME = "Select multiple";

/** The filter chip that narrows the library to archived cards. */
export const CHARACTER_SHOW_ARCHIVED_NAME = "Show archived characters";

/** The filter chip that narrows the library to starred cards. */
export const CHARACTER_SHOW_FAVORITES_NAME = "Show only favorites";

/** The tag filter box in the library's filter rail. */
export const CHARACTER_FILTER_TAGS_NAME = "Filter tags";

/** A tri-state tag chip's name: the tag, the state it is in, then what a press does. */
export function characterTagFilterName(tag: string, state: string, next: string): string {
  return `Filter by ${tag}: ${state}: ${next}`;
}

/** The exit of the expanded tag vocabulary. */
export const CHARACTER_FEWER_TAGS_NAME = "Show fewer tags";

/** The editor form. */
export const CHARACTER_EDITOR_NAME = "Edit character";

/** The Context pane's overflow menu trigger. */
export const CHARACTER_ACTIONS_MENU_NAME = "Character actions";

/** The single-card delete confirmation's title. */
export const CHARACTER_DELETE_TITLE = "Delete this character?";

/** The duplicate confirmation's title. */
export const CHARACTER_DUPLICATE_TITLE = "Duplicate this character?";

/** The bulk bar's delete confirmation title for a selection of `count`. */
export function characterBulkDeleteTitle(count: number): string {
  return `Delete ${count} character${count === 1 ? "" : "s"}?`;
}

/** The bulk bar's tag dialog title for a selection of `count`. */
export function characterBulkTagTitle(count: number): string {
  return `Tag ${count} character${count === 1 ? "" : "s"}`;
}

/** The tag picker dialog the editor's tag row opens. */
export const CHARACTER_TAG_DIALOG_TITLE = "Tag this character";

/** The history tab's restore confirmation. */
export const CHARACTER_RESTORE_SNAPSHOT_TITLE = "Restore this snapshot?";

/** The Links tab's pickers. */
export const CHARACTER_LINK_BOOK_NAME = "Link a book";
export const CHARACTER_CONNECT_PERSONA_NAME = "Connect a persona";

/** The library filter rail's group. */
export const CHARACTER_FILTERS_NAME = "Filters";

/** The expanded tag vocabulary's scroll region. */
export const CHARACTER_TAG_VOCABULARY_NAME = "Tag vocabulary";

/** The history tab's snapshot button. */
export const CHARACTER_SNAPSHOT_NOW_NAME = "Snapshot now";

/** The tags row's door to the tag picker. */
export const CHARACTER_ADD_TAG_NAME = "Add tag";

/** The facet editor's toggle that opens the full editor. */
export const CHARACTER_EXPAND_TO_EDIT_NAME = "Expand to edit";

/** The facet editor's return to the facet list. */
export const CHARACTER_FACET_BACK_NAME = "Back";

/** The look tab's door to seeding fields from a theme. */
export const CHARACTER_START_FROM_THEME_NAME = "Start from a theme…";

/** The history tab's empty state. */
export const CHARACTER_NO_SNAPSHOTS_TEXT = "No snapshots yet. Take one to capture this character's current state.";

/** The library's empty state before any card exists. */
export const CHARACTER_LIBRARY_EMPTY_TITLE = "No characters yet";

/** The landing's ghost door to the import dialog. */
export const CHARACTER_IMPORT_CARD_NAME = "Import a card";

/** The hero band's name field in the editor. */
export const CHARACTER_HERO_NAME_FIELD_NAME = "Name";

/** The Description facet's field. */
export const CHARACTER_DESCRIPTION_FACET_NAME = "Description";

/** The Creator notes facet's field. */
export const CHARACTER_CREATOR_NOTES_FACET_NAME = "Creator notes";

/** The Provenance facet's creator field, and the detail panel's readout of it. */
export const CHARACTER_CREATOR_FIELD_NAME = "Creator";

/** The Provenance facet's card version field, and the detail panel's readout of it. */
export const CHARACTER_CARD_VERSION_FIELD_NAME = "Card version";

/** The failure an editor save raises, from the form submit and the save mutation alike. */
export const CHARACTER_SAVE_FAILURE = "Couldn't save the character.";

/** The context pane's tab of chats the character is in. */
export const CHARACTER_CHATS_TAB_LABEL = "Chats";

/** The context pane's world books and personas tab. */
export const CHARACTER_LINKS_TAB_LABEL = "Links";

/** The context pane's snapshot log tab. */
export const CHARACTER_HISTORY_TAB_LABEL = "History";

/** The library welcome's shelf of the newest characters. */
export const CHARACTER_JUST_ADDED_SHELF_NAME = "Just added";

/** The Links tab's empty book list. */
export const CHARACTER_NO_BOOKS_LINKED_TEXT = "No world books linked.";

/** The Links tab's empty persona list. */
export const CHARACTER_NO_PERSONAS_CONNECTED_TEXT = "No personas connected.";

/** The overview's row naming when the card was added. */
export const CHARACTER_ADDED_LABEL = "Added";

/** The overview's row naming when the card was last edited; it shows only for a card edited after it was added. */
export const CHARACTER_EDITED_LABEL = "Edited";

/** The overview's group for what the distill pass wrote about the card, its row naming the sub-genres, and its row naming when and by which model. */
export const CHARACTER_SUMMARY_KICKER = "Summary";
export const CHARACTER_SUBGENRES_LABEL = "Sub-genres";
export const CHARACTER_SUMMARIZED_LABEL = "Summarized";

/** The overview's last-spoke reading when no thread exists: a time fact with no answer, not an empty slot. */
export const CHARACTER_NEVER_SPOKE_TEXT = "Never";

/** The Look tab's door that clears every override. */
export const CHARACTER_RESET_LOOK_NAME = "Reset all to Inherit";

/** The commit of that reset's confirm. */
export const CHARACTER_RESET_LOOK_CONFIRM_NAME = "Reset all";

/** The library's door out of an empty filtered view. */
export const CHARACTER_CLEAR_FILTERS_NAME = "Clear filters";

/** The library landing's shelf of characters chatted with most recently. */
export const CHARACTER_RECENT_SHELF_NAME = "Recently chatted";

/** The Provenance facet's door that restores the card's own embedded book from its card file. */
export const CHARACTER_RESTORE_BOOK_NAME = "Restore the embedded book from this card file";

/** The restore notice's title. */
export function characterBookRestoredTitle(replaced: boolean): string {
  return replaced ? "The card's world book replaced your edited one." : "The card's world book was restored.";
}

/** The restore notice's second line: how many entries the restored book holds, as the server counted them. */
export function characterBookRestoredEntries(entryCount: number): string {
  return `The restored book holds ${String(entryCount)} ${entryCount === 1 ? "entry" : "entries"}.`;
}

/** The restore notice's door to the book it just wrote. */
export const CHARACTER_OPEN_RESTORED_BOOK_NAME = "Open the book";
