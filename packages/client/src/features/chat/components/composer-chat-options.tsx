// The chat options ☰ menu at its ONE home: the composer's LEFT gutter (D111 §3's drawn control map — ☰ ✨
// [textarea] 🎭 ⟳ ▷ ⏩ ➤; owner ruling 2026-08-09 closed the parked "topbar vs composer" fork on the
// composer, and the topbar affordance was REMOVED in the same commit — never two homes for one menu).
//
// PURE RELOCATION, as D111 specifies: `ChatOptionsMenu` and every item in it are untouched. The trigger uses
// the map's ☰ glyph while retaining the existing `Chat options` name and menu behavior. The mount point is
// unchanged: the former topbar wrapper resolved the active chat from the shell store because chrome has no
// props; the composer already HOLDS the room it renders for, so the id comes down as a PROP and the landing
// case is unrepresentable here.
//
// THE DRAFT ARM IS GONE (D166). There used to be a second wrapper
// that built its character list from a founding seed plus draft-config additions and rendered the whole
// menu with the committed-only actions DISABLED. The room has a chat row from the creation click, so there
// is one wrapper, one character source (the roster), and nothing left to grey out.

import type { ChatId } from "@orb/kit/ids";
import { useQuery } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { roomRosterOptions, useTRPC } from "#data";
import type { ChatContextTabId } from "#lib";
import { revealContextPanel, setChatContextSectionOpen } from "#state";
import { CHAT_CONTEXT_SECTION_IDS } from "../lib/chat-context-section-ids.ts";
import { filterCharacters, resolveGroupBehaviorScope } from "../lib/roster.ts";
import { ChatOptionsMenu } from "./chat-options-menu.tsx";

const SETTINGS_TAB: ChatContextTabId = "settings";

/** The composer-left ☰: the ONE options menu for the room this composer belongs to. Resolves the roster + server host gate (`viewerIsHost`) from the shared getChat query and
 *  renders the chat-options menu — the same wiring the topbar trail used before the D111 relocation. */
export function ActiveChatOptionsMenu({ chatId }: { readonly chatId: ChatId }): ReactElement {
  const trpc = useTRPC();
  const { data: chat } = useQuery(roomRosterOptions(trpc, { chatId }));
  const characters = filterCharacters(chat?.participants ?? []).map((c) => ({ characterId: c.characterId, name: c.displayName }));
  const owned = new Set(chat?.viewerOwnedCharacterIds);
  const galleryCharacters = characters.filter((c) => owned.has(c.characterId));
  const openGroupSettings = (): void => {
    setChatContextSectionOpen(CHAT_CONTEXT_SECTION_IDS.hostControls, true);
    setChatContextSectionOpen(CHAT_CONTEXT_SECTION_IDS.groupBehavior, true);
    revealContextPanel(SETTINGS_TAB);
  };
  return (
    <ChatOptionsMenu
      chatId={chatId}
      title={chat?.title ?? null}
      characters={characters}
      galleryCharacters={galleryCharacters}
      onGroupSettings={chat?.viewerIsHost === true && resolveGroupBehaviorScope(chat.participants) !== null ? openGroupSettings : undefined}
      // Role-gated actions wait for a read that names the role; a loading or failed read offers none of them.
      viewerIsHost={chat?.viewerIsHost}
    />
  );
}
