// The accessible names the chat list, composer, gallery picker and message confirms print. A zero-import leaf, so a spec's
// node side reads them without loading the component graph.

/** The verb on a room override's clear control and its confirm. */
export const OVERRIDE_CLEAR_VERB = "Clear";

/** The chat list band's door to the transcript import, and the menu item that opens it. */
export const CHAT_IMPORT_NAME = "Import a chat transcript";

/** The transcript import dialog's title. */
export const CHAT_IMPORT_TITLE = "Import chats";

/** The chat list search box's clear button. */
export const CHAT_CLEAR_SEARCH_NAME = "Clear the search";

/** The title of a room whose opening policy seeded nothing, before its first turn. */
export const CHAT_EMPTY_THREAD_TITLE = "No messages yet";

/** The greeting strip's swipe-forward button. */
export const CHAT_NEXT_GREETING_NAME = "Next greeting";

/** The saved-replies picker's dialog title. */
export const CHAT_SAVED_REPLIES_NAME = "Saved replies";

/** The composer menu item that opens the saved-replies picker. */
export const CHAT_SAVED_REPLIES_DOOR_NAME = "Saved replies…";

/** The picker's variant select. */
export const CHAT_SAVED_REPLY_NAME = "Saved reply";

/** The send control's name while a stop is in flight. */
export const CHAT_STOPPING_NAME = "Stopping…";

/** The reattribute confirmation's title. */
export const CHAT_REATTRIBUTE_CONFIRM_TITLE = "Reattribute from here?";

/** The message delete confirmation's title. */
export const CHAT_DELETE_MESSAGE_TITLE = "Delete this message?";

/** The gallery add-picker's exit to the upload zone. */
export const CHAT_GALLERY_UPLOAD_INSTEAD_NAME = "Upload instead";

/** The gallery add-picker's commit. */
export const CHAT_GALLERY_ADD_SELECTED_NAME = "Add selected";

/** The gallery add-picker's image grid. */
export const CHAT_GALLERY_IMAGES_NAME = "Your images";

/** The Corpus source window's way back to Corpus. */
export const CHAT_WINDOW_BACK_TO_CORPUS_NAME = "Back to Corpus";

/** The Home also-open tile's door to the chat list. */
export const CHAT_ALL_CHATS_NAME = "All chats";

/** The reattribute confirmation's commit button. */
export const CHAT_REATTRIBUTE_CONFIRM_NAME = "Reattribute";
export const CHAT_CANCEL_EDIT_NAME = "Cancel edit";
export const CHAT_SAVE_EDIT_NAME = "Save edit";
export const CHAT_LIST_NAME = "Chats list";
export const CHAT_SEARCH_NAME = "Search chats";
export const CHAT_EARLIER_MESSAGES_NAME = "Earlier messages";
export const CHAT_HISTORY_DISMISS_NAME = "Dismiss";
export const CHAT_HISTORY_FAILURE_COPY = {
  press: "Couldn't load earlier messages.",
  refresh: "Couldn't refresh these messages.",
  bridge: "Couldn't load the messages between here and the latest.",
  offline: "You're offline. History will load when you're back.",
} as const;
export const CHAT_WINDOW_PRESS_FAILURE = "Couldn't load more messages.";
/** What the room's read failure calls the room, `queryFailedLabel(CHAT_ROOM_READ_LABEL)`. */
export const CHAT_ROOM_READ_LABEL = "this conversation";
export const CHAT_SAVED_ROSTER_DOOR_NAME = "Start from a saved roster";

/** New chat's pinned cue where the dialog has no room to pin Blank chat with Start, so it sits after them. */
export const CHAT_MORE_BELOW_CUE = "More below";
export const CHAT_EXPORT_TRANSCRIPT_NAME = "Export transcript";
export const CHAT_MESSAGE_INPUT_NAME = "Message";
export const CHAT_COMPOSER_NAME = "Message composer";
export const CHAT_SEND_NAME = "Send message";
export const CHAT_STOP_NAME = "Stop generating";

/** The stop control's tooltip while a stop is pending or available. */
export function chatStopTooltip(stopping: boolean): string {
  return stopping ? "Stopping generation" : CHAT_STOP_NAME;
}

/** The chat list's empty state before any room exists. */
export const CHAT_LIST_EMPTY_TITLE = "No chats yet";

/** A chat row's actions trigger, named for the row's disambiguated subject. */
export function chatRowActionsName(rowName: string): string {
  return `Chat actions for ${rowName}`;
}

export const CHAT_ARCHIVE_NAME = "Archive";
const CHAT_UNARCHIVE_NAME = "Unarchive";

/** The row menu's archive toggle for the room's current state. */
/** The open room's Chat options item that writes the room's compaction summary now. */
export const CHAT_COMPACT_NAME = "Compact chat";

/** The notice a compaction with no new turns to summarize shows. */
export const CHAT_NOTHING_TO_COMPACT = "Nothing new to compact.";

/** The context divider's button that opens the compaction summary. */
export const CHAT_COMPACT_PEEK_NAME = "View compaction summary";

/** The fallback toast when a compaction fails and the server gave no reason. */
export const CHAT_COMPACT_FAILED = "Couldn't compact this chat.";

export function chatArchiveToggleName(archived: boolean): string {
  return archived ? CHAT_UNARCHIVE_NAME : CHAT_ARCHIVE_NAME;
}

/** The pending reply's status while its request is held: the provider has answered nothing past the notice delay, or the
 *  runner reports it is compacting the context, retrying a failed request, or waiting on a rate limit. */
export const CHAT_PROVIDER_WAIT_NOTES = {
  waiting: "Waiting for the provider to start…",
  compacting: "Compacting the conversation to fit…",
  retrying: "The provider returned an error, trying again…",
  rateLimited: "Waiting out the provider's rate limit…",
} as const;

/** The corrections dialog's instruction field. */
export const CHAT_CORRECTION_INSTRUCTION_NAME = "Correction instruction";

/** The corrections dialog's control that keeps the typed correction as one of this chat's injections. */
export const CHAT_SAVE_CORRECTION_NAME = "Keep for every turn";

/** The corrections dialog's line once the typed correction is one of this chat's injections. */
export const CHAT_CORRECTION_SAVED_NOTE = "Kept in this chat's injections. Remove it there to stop sending it.";

/** One stored variant in the saved-replies picker, by its one-based ordinal. */
export function savedReplyOptionName(ordinal: number, current: boolean): string {
  return `Reply ${String(ordinal)}${current ? " (current)" : ""}`;
}

/** The reaction picker's choice for one emoji. */
export function reactionChoiceName(emoji: string): string {
  return `React with ${emoji}`;
}

/** A message's reaction pill, which also names the line's author when the room has several. */
export function reactionPillName(emoji: string, count: number, qualifier: string | null): string {
  const choice = qualifier === null ? reactionChoiceName(emoji) : `${reactionChoiceName(emoji)} to ${qualifier}'s line`;
  return `${choice}: ${String(count)} so far`;
}

/** The wire viewer's empty state for a reply that captured no prompt. */
export const WIRE_NO_PROMPT_TITLE = "No prompt was captured for this reply";
export const WIRE_NO_PROMPT_DESCRIPTION =
  "Only generated replies record the prompt they sent. A message you typed, an imported turn, or a seeded greeting never ran one. Raw provider bytes aren't stored. Whoever runs this server can turn on wire capture in its startup settings to keep them in memory for debugging; they are lost when the server restarts.";
export const WIRE_STATIC_PREFIX_HEADING = "Static prefix";
export const WIRE_DYNAMIC_PREFIX_HEADING = "Dynamic suffix";
export const WIRE_AUTHORED_TEXT_HEADING = "Authored text, before transforms";

/** The character gallery's empty state and its add door. */
export const CHAT_GALLERY_EMPTY_TITLE = "No images yet";
export const CHAT_GALLERY_ADD_NAME = "Add images";

/** The gallery add-picker's title. */
export const CHAT_GALLERY_ADD_PICKER_TITLE = "Add images to the gallery";

/** The character gallery dialog, named for its character. */
export function characterGalleryName(characterName: string): string {
  return `${characterName}'s gallery`;
}

/** The chats-with-character pane's list, named for its character. */
export function chatsWithCharacterName(characterName: string): string {
  return `Chats with ${characterName}`;
}

/** The Home quick-picks tile's door to the character library. */
export const CHAT_ALL_CHARACTERS_NAME = "All characters";

/** A chat injection row's text field. */
export const CHAT_INJECTION_CONTENT_NAME = "Content";

/** A chat injection row's tiebreak among the injections at one depth, and what it does. */
export const CHAT_INJECTION_ORDER_NAME = "Order";
export const CHAT_INJECTION_ORDER_GLOSS = "Among injections at the same depth, a lower number goes first. Empty goes with the rest.";

/** The members panel's roster toolbar. */
export const CHAT_MEMBERS_ROSTER_NAME = "Members and characters";

/** The group room's character bar above the composer, which names the characters seated in the room. */
export const CHAT_CHARACTER_BAR_NAME = "Characters";

/** The open room's Memory entry: a fixed prefix, then the recall state, so a lookup by the prefix survives the state. */
export const CHAT_MEMORY_ENTRY_PREFIX = "Memory: ";

/** The open room's Members entry: a fixed prefix, then the member count. */
export const CHAT_MEMBERS_ENTRY_PREFIX = "Members: ";
export function chatMembersEntryName(count: number): string {
  return `${CHAT_MEMBERS_ENTRY_PREFIX}${count}`;
}

/** Home's hearth island, named for the room it resumes. */
export function homeResumeChatName(title: string): string {
  return `Resume ${title}`;
}

/** A Home quick pick's door to a fresh room with that character. */
export function homeNewChatWithName(character: string): string {
  return `New chat with ${character}`;
}

/** Home's list of character quick picks. */
export const HOME_QUICK_PICKS_NAME = "Character quick-picks";

/** The Home quick-picks tile's empty state when the library holds no character: its title, its door to the library and its gloss. */
export const HOME_QUICK_PICKS_EMPTY_TITLE = "No characters yet";
export const HOME_QUICK_PICKS_CREATE_NAME = "Create your first character";
export const HOME_QUICK_PICKS_EMPTY_GLOSS = "Every character is a thread waiting to be woven.";

/** The new-chat picker's character field. */
export const NEW_CHAT_CHARACTERS_FIELD_NAME = "Choose characters";

/** The context divider's line: everything below it is in the prompt, or everything above it was compacted into the summary. */
export const CONTEXT_DIVIDER_IN_CONTEXT_TEXT = "In context from here";
export const CONTEXT_DIVIDER_COMPACTED_TEXT = "Older messages compacted into a summary";
export function contextDividerText(compacted: boolean): string {
  return compacted ? CONTEXT_DIVIDER_COMPACTED_TEXT : CONTEXT_DIVIDER_IN_CONTEXT_TEXT;
}

/** The transcript's message log. */
export const CHAT_TRANSCRIPT_NAME = "Conversation messages";

/** The Preview tab's diagnostics drawer: the build and shape traces under the budget instrument. */
export const CHAT_PREVIEW_DIAGNOSTICS_LABEL = "Diagnostics";

/** The Preview diagnostics line naming the world-info keys the latest user message matched, apart from keys only earlier history matched. */
export const CHAT_PREVIEW_LATEST_MATCH_LABEL = "Matched your latest message";

/** The notice a reader gets when their own delete of a chat fails; they stay on the chat. */
export const CHAT_DELETE_FAILED_TITLE = "Couldn't delete the chat.";

/** The notice a reader gets when the open room is deleted under unsent work: what happened, what became of it, and the copy that keeps the text.
 *  Only the text can be kept: the draft entry is text, and a staged file lives in the composer that goes with the room. */
export const CHAT_GONE_DRAFT_NOTICE = {
  title: "This chat was deleted.",
  copyName: "Copy message",
  /** The notice that carries the text itself when the browser cannot copy it, so the reader can select it by hand. */
  manualTitle: "Select your message here to keep it.",
} as const;

/** What the notice says became of the reader's unsent work. A file is never offered back, so the words never promise one. */
export function goneDraftDescription(args: { readonly hasText: boolean; readonly files: number }): string {
  const { hasText, files } = args;
  const attached = `${files} attached ${files === 1 ? "file" : "files"}`;
  if (files === 0) {
    return "Your unsent message went with it. Copy the text to keep it.";
  }
  if (hasText) {
    return `Your unsent message and ${attached} went with it. Copy the text to keep it; the ${files === 1 ? "file" : "files"} can't be kept.`;
  }
  return `Your ${attached} went with it and can't be kept.`;
}

/** What failed to load, said by the chat list's character filter read. */
export const CHAT_RECENT_CHARACTERS_READ_LABEL = "your recent characters";

/** The title of the host's per-reply wire inspector. */
export const WIRE_VIEWER_TITLE = "What this reply sent";

/** The name of the section that lists a reply's stored token scores. */
export const WIRE_TOKEN_SCORES_NAME = "Token scores";

/** The heading over a reply's stored token scores, with how many tokens were scored. */
export const wireTokenScoresHeading = (count: number): string => `${WIRE_TOKEN_SCORES_NAME} (${String(count)})`;

/** The heading over the phrases the native phrase ban cut from a reply, with how many cuts it made. */
export const wireWordCutsHeading = (count: number): string => `Phrases cut (${String(count)})`;
export const WIRE_WORD_CUTS_GLOSS =
  "Each listed phrase the phrase ban cut from this reply, in order. The model was asked again from just before it. Only you see the phrases; the room sees how many.";
/** What the cut list holds, for its copy and search controls. */
export const WIRE_WORD_CUTS_WHAT = "cut phrases";

/** The gallery picker's sort order toggle group. */
export const GALLERY_ORDER_NAME = "Order";
