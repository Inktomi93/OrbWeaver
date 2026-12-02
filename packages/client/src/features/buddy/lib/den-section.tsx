// The Den rail section (client-architecture-lockdown.md §6a): the familiar's own room, open to its user only, on the
// shell's three panes. LIST finds: what waits on top, the chat with the familiar, then the sessions. CONTENT does: the
// terminal of the session or chat on show, or a session's Changes. CONTEXT is the familiar itself: its band (the scene,
// its line, its bond) over its Familiar, Memories and Rule fires tabs, with a header action to its switches in Settings
// > Familiar. Before the hatch the rail entry stays and the content is only the hatch (D362); a section has no
// visibility predicate, so with the familiar switched off the entry stays too, and the content says so and points at
// its switch. The rail entry wears what the familiar is doing (`useDenRailStatus`).
//
// `makeDenSection(approval)` is the factory posture `makeCharactersSection` set: the door hands in the plugin feature's
// approval screen, so a session's Changes renders the one approval the Settings list points at and this feature imports
// no other.

import type { BuddyBranchId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { Icon, PawPrint, Settings } from "@orb/ui/icons";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@orb/ui/tooltip";
import { useQuery } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { useTRPC } from "#data";
import type { ContextTabDef, ScreenTitle } from "#lib";
import { defineContextTabs } from "#lib";
import type { SectionDefinition } from "#state";
import { denSectionSelection, openConfigTo, useDenSubject, useHatchRevealPhase } from "#state";
import { DenListAnchor } from "../anchors/den-list-anchor.tsx";
import { DenBandBody, DenFamiliarBody, DenFiresBody, DenMemoriesBody } from "../components/den-context-tabs.tsx";
import { useDenListHeader } from "../hooks/use-den-list-header.tsx";
import { useDenRailStatus } from "../hooks/use-den-rail-status.ts";
import type { DenApprovalSlot } from "../surfaces/den-content-surface.tsx";
import { DenContentSurface } from "../surfaces/den-content-surface.tsx";
import { DenListSurface } from "../surfaces/den-list-surface.tsx";
import {
  DEN_CHAT_LOG_NAME,
  DEN_CONTEXT_EMPTY_DESCRIPTION,
  DEN_FAMILIAR_TAB,
  DEN_MEMORIES_TAB,
  DEN_OPEN_SETTINGS,
  DEN_PLACEHOLDER_DESCRIPTION,
  DEN_PLACEHOLDER_TITLE,
  DEN_RULE_FIRES_TAB,
  DEN_SECTION_LABEL,
} from "./buddy-copy.ts";

/** What the familiar's pane reads: the session on show, if any, for the pet's pose while it builds. */
interface DenContextState {
  readonly sessionId: BuddyBranchId | null;
}

function useDenResetKeys(): readonly unknown[] {
  return [useDenSubject()];
}

// The pane is the familiar's, so it shows once the familiar is hatched and on; before that the content teaches.
// It reads through the caches the content fills, so it never suspends the pane; the session on show is the content's.
// It waits out the cocoon as the content does: a band mounted while the cocoon plays would spend the fade-in unseen.
function useDenContextState(): DenContextState | null {
  const trpc = useTRPC();
  const subject = useDenSubject();
  const status = useQuery(trpc.buddy.status.queryOptions());
  const phase = useHatchRevealPhase();
  const ready = status.data?.hatched === true && status.data.on && phase !== "hatching";
  const sessions = useQuery({ ...trpc.buddy.listSessions.queryOptions(), enabled: ready });
  if (!ready || sessions.data === undefined) {
    return null;
  }
  const newestFirst = sessions.data.toSorted((a, b) => b.updatedAt - a.updatedAt);
  const picked = subject?.kind === "session" ? newestFirst.find((entry) => entry.id === subject.sessionId) : undefined;
  const sessionId = subject?.kind === "chat" ? null : ((picked ?? newestFirst[0])?.id ?? null);
  return { sessionId };
}

function useDenSelectionTitle(): ScreenTitle | null {
  const subject = useDenSubject();
  const trpc = useTRPC();
  // Only a picked session names the title; an unhatched familiar refuses the list, so nothing else asks for it.
  const sessions = useQuery({ ...trpc.buddy.listSessions.queryOptions(), enabled: subject?.kind === "session" });
  if (subject?.kind === "chat") {
    return { name: DEN_CHAT_LOG_NAME };
  }
  if (subject?.kind === "session") {
    const row = sessions.data?.find((entry) => entry.id === subject.sessionId);
    return row === undefined ? null : { name: row.name };
  }
  return null;
}

// The pane is about the familiar alone, whichever session is on show: a session's work is its Changes in the content.
const DEN_TABS: readonly ContextTabDef<DenContextState>[] = [
  { id: "den.familiar", label: DEN_FAMILIAR_TAB, body: (): ReactElement => <DenFamiliarBody /> },
  { id: "den.memories", label: DEN_MEMORIES_TAB, body: (): ReactElement => <DenMemoriesBody /> },
  // 4573 — what a rule the familiar made actually did, from the host's fire ledger. Owner-scoped across rooms, so
  // it belongs to the familiar and needs no session on show.
  { id: "den.fires", label: DEN_RULE_FIRES_TAB, body: (): ReactElement => <DenFiresBody /> },
];

export function makeDenSection(approval: DenApprovalSlot): SectionDefinition {
  return {
    id: "den",
    rail: { label: DEN_SECTION_LABEL, icon: PawPrint, group: "authoring", mobile: "sheet", useStatus: useDenRailStatus },
    // The familiar's pane is the product here, as the readout is in Presets: both side panes start docked.
    panelDefaults: { list: "docked", context: "docked" },
    placeholder: { title: DEN_PLACEHOLDER_TITLE, description: DEN_PLACEHOLDER_DESCRIPTION },
    list: (): ReactElement => (
      <DenListAnchor>
        <DenListSurface />
      </DenListAnchor>
    ),
    useListHeader: useDenListHeader,
    listSearchPlaceholder: "Search familiar sessions…",
    selection: denSectionSelection,
    useSelectionTitle: useDenSelectionTitle,
    content: (): ReactElement => <DenContentSurface approval={approval} />,
    context: defineContextTabs<DenContextState>({
      useContextState: useDenContextState,
      useResetKeys: useDenResetKeys,
      railLabel: DEN_SECTION_LABEL,
      header: (state): ReactElement => <DenBandBody sessionId={state.sessionId} />,
      actions: (): ReactElement => (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button aria-label={DEN_OPEN_SETTINGS} variant="ghost" size="sm" square={true} onClick={(): void => openConfigTo("buddy")}>
                <Icon icon={Settings} size="sm" />
              </Button>
            }
          />
          <TooltipPopup side="bottom">{DEN_OPEN_SETTINGS}</TooltipPopup>
        </Tooltip>
      ),
      tabs: DEN_TABS,
      empty: { title: DEN_PLACEHOLDER_TITLE, description: DEN_CONTEXT_EMPTY_DESCRIPTION },
    }),
  };
}
