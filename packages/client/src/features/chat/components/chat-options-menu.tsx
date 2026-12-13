// The chat options menu: registry-shaped over already-built verbs + store actions, so later features
// enter as rows, not rework. Unbuilt items are omitted — never a disabled stub pointing at nothing.
// #41 CONSOLIDATION: the turn actions (Continue / Regenerate / Impersonate) moved to the composer WAND —
// the guided-actions home, where the typed composer text optionally steers them; the ⋯ menu keeps only
// actions with no wand/panel home. Delete cascades hard, through an AlertDialog confirm, never an
// undo-toast.
//
// ONE MENU, NO PHASES (D166). This menu used to render twice:
// a `committed={false}` DRAFT rendered the IDENTICAL item set with rename/delete/select-messages DISABLED
// and a hover reason naming the unlock ("send the first message"), because those actions need a server row
// the room did not have. The room has one from the creation click, so every item is simply available and the
// #8 grey-out apparatus — the `committed` prop, the `draftKey` prop, the disabled Delete twin — is gone. The
// owner's show-everything ruling is UNCHANGED and still binds: nothing here hides, it just no longer has a
// phase to hide from. THREE EXCEPTIONS, all permission omits: a character's gallery row appears only
// for a character the viewer owns (a gallery add is owner-only, so a non-owner's row could only open a gallery
// whose every add fails), "Back to parent chat" appears only on a fork whose parent the viewer can open, and a
// member's menu offers Leave in place of Rename and Delete, which only the host may do. Until the read names the
// viewer's role (loading, or failed) the menu offers neither Rename, Delete chat nor Leave.

import { isRpgEngaged } from "@orb/contracts/rpg";
import type { CharacterId, ChatId } from "@orb/kit/ids";
import { ArrowLeft, Icon, LayoutGrid, ListChecks, LogOut, Menu as MenuIcon, MessagesSquare, Pencil, Settings, Swords, X } from "@orb/ui/icons";
import { Stack } from "@orb/ui/layout";
import { MenuItem, MenuPopup, MenuSeparator, MenuSubmenuRoot, MenuSubmenuTrigger } from "@orb/ui/menu";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useId, useRef, useState } from "react";
import type { RowDestructiveAction } from "#components";
import { RowActionsMenu } from "#components";
import { roomRosterOptions, useGatedQuery, useInvalidation, useStartChat, useTRPC } from "#data";
import { deriveChatTitle, ROW_RENAME_NAME, rethrowUnlessTrpcFailure, stampWhen, timeLib } from "#lib";
import {
  enterSelectionMode,
  GAME_MODE_KEPT_LINE,
  GAME_MODE_OFF_LABEL,
  GAME_MODE_ON_LABEL,
  goToLanding,
  onGameModeStarted,
  onGameModeStopped,
  openCharacterGallery,
  selectChat,
} from "#state";
import { useArchiveChat, useCompactChat, useDeleteChat, useSetGameEngaged, useStartGame, useUpdateChatTitle } from "../hooks/use-chat-row-mutations.ts";
import { useSelfLeave } from "../hooks/use-membership-mutations.ts";
import { chatActionsForScope } from "../lib/chat-actions.ts";
import {
  BACK_TO_PARENT_CHAT_LABEL,
  CHAT_CLOSE_NAME,
  CHAT_DELETE_NAME,
  CHAT_LEAVE_CONFIRM_NAME,
  CHAT_LEAVE_CONFIRM_TITLE,
  CHAT_LEAVE_MEMBER_NOTE,
  CHAT_LEAVE_NAME,
  CHAT_NEW_WITH_SAME_CHARACTERS_NAME,
  CHAT_OPTIONS_NAME,
  CHAT_SELECT_MESSAGES_NAME,
  CHAT_SETTINGS_DOOR_NAME,
  forkOriginLine,
} from "../lib/chat-options-names.ts";
import { characterGalleryName } from "../lib/chat-surface-names.ts";
import { deleteOwnChat } from "../lib/gone-room-draft.ts";
import { RenameChatDialog } from "./rename-chat-dialog.tsx";

const CHAT_OPEN_ACTIONS = chatActionsForScope("open");

interface GameModeActions {
  readonly pending: boolean;
  readonly start: () => void;
  readonly setMode: (next: boolean) => void;
}

// The popup unmounts on selection; its room owner must retain the mutation observer until completion.
function useGameModeActions(chatId: ChatId): GameModeActions {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const startGame = useStartGame({ trpc, invalidation });
  const setEngaged = useSetGameEngaged({ trpc, invalidation });
  const admission = useRef(false);
  // The admission ref is the door's own idiom: two same-task activations (double-click, Enter+click) must
  // produce ONE write, and `isPending` alone cannot see the second one inside the same task.
  const admit = (run: () => void): void => {
    if (admission.current) {
      return;
    }
    admission.current = true;
    run();
  };
  const settled = (): void => {
    admission.current = false;
  };
  const start = (): void =>
    admit(() =>
      // No `ruleset`: a game is born freeform and the host retunes the SETTING on the Game tab (#862). The
      // reveal + announcement fire on the COMMIT, so nothing is claimed before the server agrees.
      startGame.mutate({ chatId, mode: "lite" }, { onSuccess: onGameModeStarted, onSettled: settled }),
    );
  const setMode = (next: boolean): void =>
    admit(() => setEngaged.mutate({ chatId, patch: { engaged: next } }, { onSuccess: next ? onGameModeStarted : onGameModeStopped, onSettled: settled }));

  return { pending: startGame.isPending || setEngaged.isPending, start, setMode };
}

/** The #40/#862 GAME-MODE section of the ⋯ menu — ONE toggle, flippable at ANY time (owner model: a game
 *  is a mode the roleplay runs in, not a session with pause/resume). Host-only (a member sees nothing — the
 *  server verbs re-gate). Arms:
 *   • no game — "Turn on game mode" → `createGame` DIRECTLY (no pick).
 *   • game ON — "Turn off game mode" + the kept-state line (state preserved; assembly + panel drop it).
 *   • game OFF — "Turn on game mode" (the preserved state comes back as-is).
 *
 *  ONE ACTION, NOT A PICK (#862, owner ruling 2026-08-30). This item used to be a SUBMENU offering
 *  `Freeform story | D20 adventure` — two buttons that minted the identical `lite` game and differed only
 *  by packaged profile. That is a SETTING, and it lives on the Game tab's host console now (`ruleset`,
 *  retunable additively at any time), so starting is one click from one item. The submenu's keyboard model
 *  was CORRECT, not broken (measured: haspopup/expanded, ArrowRight-open, Escape-restores-focus,
 *  `:focus-visible` at every stop) — what replaces it keeps that standard by being an ordinary MenuItem,
 *  the same roving-focus surface with one less level.
 *
 *  THE COPY IS ON THE ITEM, NOT IN A TOOLTIP (#863 P1). The reassurance used to live in a native `title`:
 *  dwell-gated on a pointer, absent on touch entirely, and only a DESCRIPTION to a screen reader. It is a
 *  visible second line now, wired as the item's accessible description, with the accessible NAME pinned to
 *  the first line by `aria-labelledby` (textContent would otherwise fold both lines into the name).
 *
 *  THE PENDING TREATMENT IS THE DOOR'S (#863 P2): a `createAdmission` ref admits ONE write per task and the
 *  item disables while it is in flight — the menu used to close instantly with ~380 ms of work at 4× CPU
 *  and nothing indicating it. A transient disable carries no reason (only persistent gates explain
 *  themselves). */
function GameMenuSection({ chatId, actions }: { readonly chatId: ChatId; readonly actions: GameModeActions }): ReactElement | null {
  const trpc = useTRPC();
  const detailQuery = useGatedQuery(chatId, (id) => roomRosterOptions(trpc, { chatId: id }));
  const { pending, start, setMode } = actions;
  const labelId = useId();
  const descriptionId = useId();
  // The chained access stays: the CT harness resolves UNLISTED procs to `{data:null}` by design (an
  // incidental read must never crash a surface) — a bare `.viewerIsHost` deref here blanked the menu.
  const detail = detailQuery.data;
  if (detail?.viewerIsHost !== true) {
    // PERMISSION-omit: only the host flips game mode (the server verbs re-gate). A read that is loading or
    // failed has not named the role, so it offers nothing, the same as Rename, Delete and Leave.
    return null;
  }

  const pointer = detail.rpg ?? null;
  const engaged = isRpgEngaged(pointer);

  if (!engaged) {
    return (
      <>
        <MenuSeparator />
        <MenuItem disabled={pending} onClick={(): void => (pointer === null ? start() : setMode(true))}>
          <Icon icon={Swords} size="sm" />
          {GAME_MODE_ON_LABEL}
        </MenuItem>
        <MenuSeparator />
      </>
    );
  }
  return (
    <>
      {/* Its OWN separator group (#863 P1): the toggle used to sit unseparated between two cosmetic items
          while the strictly-less-surprising Delete got a separator, an icon and a confirm dialog. */}
      <MenuSeparator />
      <MenuItem aria-describedby={descriptionId} aria-labelledby={labelId} disabled={pending} onClick={(): void => setMode(false)}>
        <Icon icon={Swords} size="sm" />
        <Stack gap="tight">
          <span id={labelId}>{GAME_MODE_OFF_LABEL}</span>
          {/* The kept-state promise, at the moment of the decision — this is what makes the action read as
              PAUSE rather than END, which is why no confirm dialog is offered (it is reversible). */}
          <Text id={descriptionId} voice="gloss">
            {GAME_MODE_KEPT_LINE}
          </Text>
        </Stack>
      </MenuItem>
      <MenuSeparator />
    </>
  );
}

/** "Back to parent chat" on a fork. Offered only when the lineage read names the parent: lineage is gated per
 *  ancestor (D27, a fork grants no parent membership), so a parent this viewer cannot open is absent from the
 *  chain and the item is a permission omit, never a dead door. */
function ParentChatItem({ chatId }: { readonly chatId: ChatId }): ReactElement | null {
  const trpc = useTRPC();
  const detailQuery = useGatedQuery(chatId, (id) => roomRosterOptions(trpc, { chatId: id }));
  // Optional-chained like the game section: the CT harness answers an unlisted proc with `null`.
  const parentChatId = detailQuery.data?.parentChatId ?? null;
  const lineageQuery = useGatedQuery(parentChatId === null ? null : chatId, (id) => trpc.chat.getChatLineage.queryOptions({ chatId: id }));
  const parent = lineageQuery.data?.chain.find((summary) => summary.id === parentChatId);
  const forkedAt = detailQuery.data?.forkedAt ?? null;
  const labelId = useId();
  const originId = useId();
  if (parentChatId === null || parent === undefined) {
    return null;
  }
  return (
    // The origin line is the item's description, with the name pinned to the first line (the game item's shape).
    <MenuItem aria-describedby={originId} aria-labelledby={labelId} onClick={(): void => selectChat(parentChatId)}>
      <Icon icon={ArrowLeft} size="sm" />
      <Stack gap="tight">
        <span id={labelId}>{BACK_TO_PARENT_CHAT_LABEL}</span>
        <Text id={originId} voice="gloss">
          {forkOriginLine(deriveChatTitle(parent.title, parent.participantNames), forkedAt === null ? null : stampWhen(timeLib, forkedAt))}
        </Text>
      </Stack>
    </MenuItem>
  );
}

/** The open room's own verbs: the `open` slice of the chat action table. Host-only, like the list row's archive,
 *  because archiving removes the room from every member's active list; the server verb re-gates. */
function OpenActionItems({
  chatId,
  setArchived,
  onCompact,
  viewerIsHost,
}: {
  readonly chatId: ChatId;
  readonly setArchived: (archived: boolean) => void;
  readonly onCompact: () => void;
  readonly viewerIsHost: boolean | undefined;
}): ReactElement | null {
  const trpc = useTRPC();
  const detailQuery = useGatedQuery(chatId, (id) => roomRosterOptions(trpc, { chatId: id }));
  // Optional-chained like the game section: the CT harness answers an unlisted proc with `null`.
  const archived = detailQuery.data?.archived;
  if (viewerIsHost !== true || archived === undefined) {
    return null;
  }
  const handlers: Readonly<Record<(typeof CHAT_OPEN_ACTIONS)[number]["id"], () => void>> = { compact: onCompact, archive: (): void => setArchived(!archived) };
  return (
    <>
      {CHAT_OPEN_ACTIONS.map((action) => (
        <MenuItem key={action.id} onClick={handlers[action.id]}>
          <Icon icon={action.glyph} size="sm" />
          {action.label({ archived })}
        </MenuItem>
      ))}
    </>
  );
}

interface ChatOptionsCharacter {
  readonly characterId: CharacterId;
  readonly name: string;
}

export interface ChatOptionsMenuProps {
  readonly chatId: ChatId;
  readonly title: string | null;
  /** Seeds "New chat with the same characters". */
  readonly characters: readonly ChatOptionsCharacter[];
  /** The characters whose gallery the viewer owns (`ChatDetail.viewerOwnedCharacterIds`): the gallery rows. */
  readonly galleryCharacters: readonly ChatOptionsCharacter[];
  /** Opens the existing room settings, only for the host of a group chat. */
  readonly onGroupSettings?: (() => void) | undefined;
  /** `ChatDetail.viewerIsHost`, `undefined` while the read has not answered or has failed. A member is offered Leave
   *  in place of Rename and Delete, which the server refuses them; an unknown role is offered neither. */
  readonly viewerIsHost: boolean | undefined;
}

export function ChatOptionsMenu({ chatId, title, characters, galleryCharacters, onGroupSettings, viewerIsHost }: ChatOptionsMenuProps): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const gameModeActions = useGameModeActions(chatId);
  const updateTitle = useUpdateChatTitle({ trpc, invalidation });
  const deleteChat = useDeleteChat({ trpc, invalidation });
  const archiveChat = useArchiveChat({ trpc, invalidation });
  const compactChat = useCompactChat({ trpc, invalidation });
  const selfLeave = useSelfLeave({ trpc, invalidation, failureShownInline: "the leave-chat confirm's alert line" });
  // "New chat with the same characters" is a CREATION, and creation is one shared client seam (`#data`), never a
  // store write that hands a rowless room to the chat surface.
  const { startChat } = useStartChat();
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  // The gallery dialog is the app root's (`CharacterGalleryAnchor`); this menu only names which one to open.
  const openGallery = (character: ChatOptionsCharacter): void => openCharacterGallery(character.characterId, { characterName: character.name, chatId });

  const characterIds = characters.map((c) => c.characterId);
  const soloGallery = galleryCharacters.length === 1 ? galleryCharacters[0] : undefined;

  const openRename = (): void => {
    setRenameValue(title ?? "");
    setRenameOpen(true);
  };
  const saveRename = (): void => {
    const trimmed = renameValue.trim();
    updateTitle.mutate({ chatId, title: trimmed === "" ? null : trimmed });
    setRenameOpen(false);
  };
  const confirmDelete = (): void => {
    deleteOwnChat(chatId, () => deleteChat.mutateAsync({ chatId }));
  };
  // The confirm holds open while the leave runs and stays open with the reason if the server refuses it.
  const confirmLeave = (): Promise<void> => selfLeave.mutateAsync({ chatId }).then(goToLanding);
  // Until the role is known neither exit is offered: a guess is a host action shown to a member.
  let exit: RowDestructiveAction | undefined;
  if (viewerIsHost === true) {
    exit = {
      label: CHAT_DELETE_NAME,
      title: "Delete this chat?",
      description: "This permanently deletes the chat and its messages for everyone. This can't be undone.",
      confirmLabel: "Delete",
      onConfirm: confirmDelete,
    };
  } else if (viewerIsHost === false) {
    exit = {
      label: CHAT_LEAVE_NAME,
      icon: LogOut,
      title: CHAT_LEAVE_CONFIRM_TITLE,
      description: CHAT_LEAVE_MEMBER_NOTE,
      confirmLabel: CHAT_LEAVE_CONFIRM_NAME,
      onConfirm: confirmLeave,
    };
  }
  return (
    <>
      <RowActionsMenu
        icon={MenuIcon}
        label={CHAT_OPTIONS_NAME}
        triggerSize="glyph"
        shape="pill"
        ink="inherit"
        // The hover/focus explanation is the LABEL, not a twin of it (#869): the popup used to read "Manage
        // this chat" over an accessible name of "Chat options", and on an icon-only trigger the popup IS the
        // visible label — WCAG 2.5.3, so the words a voice-control user could see did not reach the room's
        // only game door. `tooltip` is a boolean now; the divergence is unrepresentable.
        tooltip={true}
        {...(exit === undefined ? {} : { destructive: { ...exit, separator: false } })}
      >
        <ParentChatItem chatId={chatId} />
        {characterIds.length > 0 ? (
          <MenuItem
            onClick={(): void => {
              // `startChat` rejects from `useStartChat`'s mutateAsync (data/use-start-chat.ts), whose errorToast "Couldn't start the chat." is the surface; this launcher stays in the current room. Ends if useStartChat drops errorToast.
              startChat({ characterIds }).catch(rethrowUnlessTrpcFailure);
            }}
          >
            <Icon icon={MessagesSquare} size="sm" />
            {CHAT_NEW_WITH_SAME_CHARACTERS_NAME}
          </MenuItem>
        ) : null}
        {soloGallery !== undefined ? (
          <MenuItem onClick={(): void => openGallery(soloGallery)}>
            <Icon icon={LayoutGrid} size="sm" />
            {characterGalleryName(soloGallery.name)}
          </MenuItem>
        ) : null}
        {galleryCharacters.length > 1 ? (
          <MenuSubmenuRoot>
            <MenuSubmenuTrigger>
              <Icon icon={LayoutGrid} size="sm" />
              Character galleries
            </MenuSubmenuTrigger>
            <MenuPopup>
              {galleryCharacters.map((character) => (
                <MenuItem key={character.characterId} onClick={(): void => openGallery(character)}>
                  {character.name}
                </MenuItem>
              ))}
            </MenuPopup>
          </MenuSubmenuRoot>
        ) : null}
        {/* The #40/#862 GAME-MODE toggle — on/off at ANY time, in its own separator group. */}
        <GameMenuSection chatId={chatId} actions={gameModeActions} />

        {onGroupSettings === undefined ? null : (
          <MenuItem onClick={onGroupSettings}>
            <Icon icon={Settings} size="sm" />
            {CHAT_SETTINGS_DOOR_NAME}
          </MenuItem>
        )}

        {/* #41 consolidation — Continue/Regenerate/Impersonate moved to the composer WAND (the
            guided-actions home; composer text optional there). The ⋯ menu keeps only actions with no
            wand/panel home. */}
        {/* Configuration stays in Context; Chat settings navigates there without duplicating its controls. */}
        {/* `ListChecks` is the house's EXISTING selection-mode glyph — the config collection band's bulk-select
            toggle wears it (`config-list-collection-group.tsx`), and one verb takes one glyph. This item was the
            only one in the menu with no icon (#869), leaving a hole in the glyph column directly under the game
            row, which is where the eye lands after it. */}
        <MenuItem onClick={enterSelectionMode}>
          <Icon icon={ListChecks} size="sm" />
          {CHAT_SELECT_MESSAGES_NAME}
        </MenuItem>
        <OpenActionItems
          chatId={chatId}
          viewerIsHost={viewerIsHost}
          setArchived={(archived): void => archiveChat.mutate({ chatId, archived })}
          onCompact={(): void => compactChat.mutate({ chatId })}
        />

        <MenuSeparator />
        <TrailingItems onRename={viewerIsHost === true ? openRename : undefined} />
      </RowActionsMenu>

      <RenameChatDialog open={renameOpen} onOpenChange={setRenameOpen} value={renameValue} onValueChange={setRenameValue} onSave={saveRename} />
    </>
  );
}

/** The trailing group — Rename / Close chat. Extracted so the parent menu stays under the complexity
 *  ceiling. Delete is the confirm-wired `destructive` slot on `RowActionsMenu`.
 *
 *  EXPORT IS DELIBERATELY ABSENT: transcript download homes on the chats-LIST row kebab, its ONE home
 *  (the ratified lifecycle placement — the room carries no import/export chrome). */
function TrailingItems({ onRename }: { readonly onRename: (() => void) | undefined }): ReactElement {
  return (
    <>
      {onRename === undefined ? null : (
        <MenuItem onClick={onRename}>
          <Icon icon={Pencil} size="sm" />
          {ROW_RENAME_NAME}
        </MenuItem>
      )}
      <MenuItem onClick={goToLanding}>
        <Icon icon={X} size="sm" />
        {CHAT_CLOSE_NAME}
      </MenuItem>
    </>
  );
}
