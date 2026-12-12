// The names and fixed copy the Word lists library and the preset's Words section print. A leaf over the contracts' knob
// names, so a spec's node side reads them without loading the component graph, and a field says the name its drop does.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";

export const WORD_LISTS_GROUP_LABEL = ADJUSTED_KNOB_NAMES.wordLists.label;
export const WORD_LISTS_GROUP_DESCRIPTION = "Phrases to boost, push down or ban, attached to presets by name.";
export const WORD_LISTS_EMPTY_TEXT = "A word list holds phrases for the model to write more often, less often, or never.";

export const WORD_LIST_NEW_NAME = "New word list";
export const WORD_LIST_NAME_FIELD_NAME = "List name";
export const WORD_LIST_IMPORT_NAME = "Import word list";
export const WORD_LIST_RENAME_NAME = "Rename";
export const WORD_LIST_DESCRIPTION_FIELD_NAME = "Description";
export const WORD_LIST_DESCRIPTION_PLACEHOLDER = "Optional";
export const WORD_LIST_DELETE_DESCRIPTION = "Deleting a list removes its phrases. This can't be undone.";

/** The effect slider and its exact-entry twin. */
export const WORD_EFFECT_NAME = "Effect";
export const WORD_EFFECT_VALUE_NAME = "Effect value";

/** The member surface's phrase toolbar. */
export const WORD_SEARCH_NAME = "Search phrases";
export const WORD_ADD_FIELD_NAME = "Add phrases";
/** The add field's visible hint: it takes one phrase, or a pasted list of them. */
export const WORD_ADD_FIELD_HINT = "Add a phrase or paste a list";
export const WORD_ADD_NAME = "Add";
export const WORD_SELECT_NAME = "Select";
export const WORD_REMOVE_NAME = "Remove";
export const WORD_MOVE_TO_NAME = "Move to…";
export const WORD_MOVE_NEW_LIST_NAME = "New list…";
export const WORD_NEW_LIST_TITLE = "Move to a new list";
export const WORD_NEW_LIST_SUBMIT_NAME = "Create and move";
export const WORD_UNDO_NAME = "Undo";
export const WORD_CLEAR_SEARCH_NAME = "Clear search";
export const WORD_CLEAR_FILTER_NAME = "Show every phrase";
export const WORD_NO_ROUTE_MATCH = "No phrase takes that route.";
export const WORD_SELECT_NONE_NAME = "Select none";
export const WORD_PHRASES_NAME = "Phrases";
export const WORD_EMPTY_LIST_TEXT = "No phrases yet. Add one per line, or paste a list into the add field.";

/** A shipped list's source in the context pane: the work and its author, its licence, and its home to copy. */
export const WORD_SOURCE_KICKER = "Source";
export const WORD_SOURCE_URL_FIELD_NAME = "Source address";
export function wordSourceLine(source: { readonly name: string; readonly author: string }): string {
  return `${source.name} by ${source.author}`;
}
export function wordLicenceLine(licence: string): string {
  return `Licence: ${licence}`;
}

/** The context pane. */
export const WORD_USED_BY_EMPTY = "No preset uses this list yet. Attach it in a preset's Words section.";
export const WORD_STATUS_GLOSS = "Your Chat connection";
export const WORD_NO_CHAT_CONNECTION = "No Chat connection yet.";
export const WORD_NAME_RULE = "A phrase that holds the name of a character in the chat, or your own, is left out of that chat, so a list never stops a name.";
/** The door beside a route count, followed by the count: "Show the 3". */
export const WORD_SHOW_ROUTE_NAME = "Show the";
export const WORD_STATUS_PENDING_KICKER = "On your Chat connection";

/** The import dialog. */
export const WORD_IMPORT_TITLE = "Import word list";
export const WORD_IMPORT_SUBMIT_NAME = "Import";
export const WORD_IMPORT_REPLACE_SUBMIT_NAME = "Replace phrases";
export const WORD_IMPORT_FORMAT_LEGEND = "Format";
export const WORD_IMPORT_CHANGE_FORMAT_NAME = "Change";
export const WORD_IMPORT_INTO_LEGEND = "Into";
export const WORD_IMPORT_NEW_LIST_NAME = "New list";
export const WORD_IMPORT_EXISTING_LIST_NAME = "Existing list";
/** The name of the merge-or-replace group, apart from the target group's {@link WORD_IMPORT_INTO_LEGEND}. */
export const WORD_IMPORT_HOW_NAME = "How";
export const WORD_IMPORT_MERGE_NAME = "Add to it";
export const WORD_IMPORT_REPLACE_NAME = "Replace its phrases";
export const WORD_IMPORT_TARGET_NAME = "List";

/** The rename dialog. */
export const WORD_RENAME_TITLE = "Rename word list";
export const WORD_RENAME_PRESETS_NAME = "Rename it in these presets too";

/** The preset deck's Words section. */
export const WORDS_SECTION_KICKER = "Words";
export const WORDS_ATTACH_NAME = ADJUSTED_KNOB_NAMES.wordLists.label;
export const WORDS_ATTACH_HINT = "Lists from your Word lists library, each at its own effect.";
export const WORDS_ATTACH_EMPTY = "No word lists yet. Make one in Settings, Word lists.";
export const WORDS_OPEN_LIBRARY_NAME = "Open Word lists";
export const WORDS_MISSING_NOTE = "not in your library";
/** The Words section's note on a slop list the library does not hold, off an antislop proxy. */
/** The slop field's line on an antislop proxy, which holds its own list by the name. */
export function antislopSlopLine(name: string): string {
  return `Your antislop proxy uses its own list named ${name}. The phrases in your Word lists are not sent.`;
}

export function wordsSlopMissingTitle(name: string): string {
  return `No list named ${name} in your library`;
}
export const WORDS_SLOP_MISSING_BODY = "Nothing is pushed down until the library holds this list. Create it, then add its phrases or import a list file.";
/** The action that makes a library list under a name a preset holds but the library lacks (attached or slop). */
export function wordsListCreateName(name: string): string {
  return `Create ${name}`;
}
export const WORDS_SLOP_NAME = ADJUSTED_KNOB_NAMES.slopList.label;
export const WORDS_SLOP_NONE = "None";
export const WORDS_SLOP_HINT = "Pushes this list's phrases down, never bans them, in chats that name a character or persona.";
/** The slop list's hint on an antislop proxy, which takes the list by name in every chat: the names rule is Orbweaver's own. */
export const WORDS_SLOP_ANTISLOP_HINT = "Your antislop proxy pushes this list's phrases down, never bans them.";
export const WORDS_EXTRAS_HEADING = "This preset's own phrases";
export const WORDS_EXTRAS_HELPER = "Phrases only this preset uses, each at its own effect. Move one to a list to share it.";
export const WORDS_EXTRAS_EMPTY = "No phrases of its own.";
export const WORDS_EXTRAS_ADD_NAME = "Add phrase";
export const WORDS_EXTRA_PHRASE_NAME = "Phrase";
export const WORDS_EXTRA_EDIT_TITLE = "Phrase";
export const WORDS_EXTRA_SAVE_NAME = "Save";
export const WORDS_MOVE_TO_LIST_NAME = "Move to a list…";
export const WORDS_METERED_NOTE =
  "This connection is a hosted service: word lists and this preset's own phrases are not used here. They run on your own server.";
