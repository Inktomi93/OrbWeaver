// The Den rail section (client-architecture-lockdown.md §6a): the familiar's own room, open to its user only, on the
// shell's three panes. LIST finds: what waits on top, the chat with the familiar, then the sessions. CONTENT does: the
// terminal of the session or chat on show. CONTEXT is the familiar itself: its band (the scene, its line, its bond and
// care) over its Care, Stats, Memories and Workshop tabs, with a header action to its switches in Settings > Familiar.
// Before the hatch the rail entry stays and the content is only the hatch (D362); a section has no visibility predicate,
// so an instance with the familiar switched off shows the hatch too, and the hatch refusal says why. The rail entry
// wears what the familiar is doing (`useDenRailStatus`).
//
// `makeDenSection(approval)` is the factory posture `makeCharactersSection` set: the door hands in the plugin feature's
// approval screen, so the Workshop renders the one approval the Settings list points at and this feature imports no other.

import type { BuddyBranchId } from "@orb/kit/ids";
import { GlyphButton } from "@orb/ui/glyph-button";
import { Bug, Icon, Settings } from "@orb/ui/icons";
import { useQuery } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { useTRPC } from "#data";
import type { ContextTabDef, ScreenTitle } from "#lib";
import { defineContextTabs } from "#lib";
import type { SectionDefinition } from "#state";
import { DEN_WORKSHOP_TAB_ID, denSectionSelection, openConfigTo, useDenSubject } from "#state";
import { DenListAnchor } from "../anchors/den-list-anchor.tsx";
import type { DenApprovalSlot } from "../components/den-context-tabs.tsx";
import { DenBandBody, DenCareBody, DenMemoriesBody, DenStatsBody, DenWorkshopBody } from "../components/den-context-tabs.tsx";
import { useDenListHeader } from "../hooks/use-den-list-header.tsx";
import { useDenRailStatus } from "../hooks/use-den-rail-status.ts";
import { DenContentSurface } from "../surfaces/den-content-surface.tsx";
import { DenListSurface } from "../surfaces/den-list-surface.tsx";
import {
  DEN_CARE_TAB,
  DEN_CHAT_LOG_NAME,
  DEN_CONTEXT_EMPTY_DESCRIPTION,
  DEN_MEMORIES_TAB,
  DEN_OPEN_SETTINGS,
  DEN_PLACEHOLDER_DESCRIPTION,
  DEN_PLACEHOLDER_TITLE,
  DEN_SECTION_LABEL,
  DEN_STATS_TAB,
  DEN_WORKSHOP_TAB,
} from "./buddy-copy.ts";

/** What the familiar's pane reads: the session on show, if any, and whether a change waits on it. */
interface DenContextState {
  readonly sessionId: BuddyBranchId | null;
  readonly proposalWaiting: boolean;
}

function useDenResetKeys(): readonly unknown[] {
  return [useDenSubject()];
}

// The pane is the familiar's, so it shows once the familiar is hatched and on; before that the content teaches.
// It reads through the caches the content fills, so it never suspends the pane; the session on show is the content's.
function useDenContextState(): DenContextState | null {
  const trpc = useTRPC();
  const subject = useDenSubject();
  const status = useQuery(trpc.buddy.status.queryOptions());
  const ready = status.data?.hatched === true && status.data.on;
  const sessions = useQuery({ ...trpc.buddy.listSessions.queryOptions(), enabled: ready });
  const proposals = useQuery({ ...trpc.buddy.listProposals.queryOptions(), enabled: ready });
  if (!ready || sessions.data === undefined) {
    return null;
  }
  const newestFirst = sessions.data.toSorted((a, b) => b.updatedAt - a.updatedAt);
  const picked = subject?.kind === "session" ? newestFirst.find((entry) => entry.id === subject.sessionId) : undefined;
  const sessionId = subject?.kind === "chat" ? null : ((picked ?? newestFirst[0])?.id ?? null);
  return { sessionId, proposalWaiting: sessionId !== null && (proposals.data ?? []).some((entry) => entry.id === sessionId) };
}

function useDenSelectionTitle(): ScreenTitle | null {
  const subject = useDenSubject();
  const trpc = useTRPC();
  const sessions = useQuery(trpc.buddy.listSessions.queryOptions());
  if (subject?.kind === "chat") {
    return { name: DEN_CHAT_LOG_NAME };
  }
  if (subject?.kind === "session") {
    const row = sessions.data?.find((entry) => entry.id === subject.sessionId);
    return row === undefined ? null : { name: row.name };
  }
  return null;
}

function denTabs(approval: DenApprovalSlot): readonly ContextTabDef<DenContextState>[] {
  return [
    { id: "den.care", label: DEN_CARE_TAB, body: (): ReactElement => <DenCareBody /> },
    { id: "den.stats", label: DEN_STATS_TAB, body: (state): ReactElement => <DenStatsBody sessionId={state.sessionId} /> },
    { id: "den.memories", label: DEN_MEMORIES_TAB, body: (): ReactElement => <DenMemoriesBody /> },
    {
      id: DEN_WORKSHOP_TAB_ID,
      label: DEN_WORKSHOP_TAB,
      when: (state): boolean => state.sessionId !== null,
      defaultTab: (state): boolean => state.proposalWaiting,
      badge: (state): boolean => state.proposalWaiting,
      body: (state): ReactElement => (state.sessionId === null ? <DenCareBody /> : <DenWorkshopBody sessionId={state.sessionId} approval={approval} />),
    },
  ];
}

export function makeDenSection(approval: DenApprovalSlot): SectionDefinition {
  return {
    id: "den",
    rail: { label: DEN_SECTION_LABEL, icon: Bug, group: "authoring", mobile: "sheet", useStatus: useDenRailStatus },
    // The familiar's pane is the product here, as the readout is in Presets: both side panes start docked.
    panelDefaults: { list: "docked", context: "docked" },
    placeholder: { title: DEN_PLACEHOLDER_TITLE, description: DEN_PLACEHOLDER_DESCRIPTION },
    list: (): ReactElement => (
      <DenListAnchor>
        <DenListSurface />
      </DenListAnchor>
    ),
    useListHeader: useDenListHeader,
    listSearchPlaceholder: "Search sessions…",
    selection: denSectionSelection,
    useSelectionTitle: useDenSelectionTitle,
    content: (): ReactElement => <DenContentSurface />,
    context: defineContextTabs<DenContextState>({
      useContextState: useDenContextState,
      useResetKeys: useDenResetKeys,
      railLabel: DEN_SECTION_LABEL,
      header: (state): ReactElement => <DenBandBody sessionId={state.sessionId} />,
      actions: (): ReactElement => (
        <GlyphButton aria-label={DEN_OPEN_SETTINGS} variant="ghost" glyph="md" onClick={(): void => openConfigTo("buddy")}>
          <Icon icon={Settings} size="sm" />
        </GlyphButton>
      ),
      tabs: denTabs(approval),
      empty: { title: DEN_PLACEHOLDER_TITLE, description: DEN_CONTEXT_EMPTY_DESCRIPTION },
    }),
  };
}
