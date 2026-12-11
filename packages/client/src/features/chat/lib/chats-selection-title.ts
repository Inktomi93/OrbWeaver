// The Chats section's `useSelectionTitle` — what the mobile pushed frame's topbar calls the open room
// (side-eye P2: a pushed detail must name the MEMBER, not the section). Cache-first and NON-suspending: it
// shares the read the room itself already made, so it is a cache hit; `null` = the landing, where the shell
// prints the section label.
//
// ONE ARM (D166). It had two, because a room had two lives and
// the pre-send one had no row to read a title off — and the two arms had already drifted once (a group draft
// read the FIRST character on the phone and the joined characters on the desktop, side-eye 2026-08-07 finding 1). A room has
// a row from the creation click, so there is one arm and the shared display-title chain names it.

import { roomRosterOptions, useGatedQuery, useTRPC } from "#data";
import type { ScreenTitle } from "#lib";
import { censusTitle, chatRoomTitle } from "#lib";
import { useActiveChatId } from "#state";
import { useChatCensus } from "../hooks/use-chat-census.ts";
import { CHATS_SECTION_LABEL } from "./chats-section-label.ts";
import { filterCharacters } from "./roster.ts";

export function useChatsSelectionTitle(): ScreenTitle | null {
  const trpc = useTRPC();
  const chatId = useActiveChatId();
  const { data } = useGatedQuery(chatId, (id) => roomRosterOptions(trpc, { chatId: id }));
  // Unconditional, above the early return: this is a hook, and the shell calls THIS hook unconditionally
  // for exactly the same reason (`section-registry.ts`, `NO_SELECTION_TITLE`).
  const census = useChatCensus();
  // THE CENSUS IS THE NO-SELECTION ARM, gated on the SELECTION rather than on "did a name land".
  // With a member open this screen is that member's, so an unresolved read heals to the shell's section
  // label, never to the library's size. Once the row lands, use the same authored-title → character-names →
  // untitled fallback chain as the desktop header and every room roster.
  if (chatId !== null) {
    if (data === undefined) {
      return null;
    }
    // The user's own room name leads when there is one, so rooms sharing characters read apart; participants otherwise.
    return {
      name: chatRoomTitle(
        data.title,
        filterCharacters(data.participants).map((character) => character.displayName),
      ),
    };
  }
  return censusTitle(CHATS_SECTION_LABEL, census);
}
