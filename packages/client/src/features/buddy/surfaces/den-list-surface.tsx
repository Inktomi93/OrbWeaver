// The Den's LIST: what waits for the user on top, then the chat with the familiar, then its sessions, newest first. A
// waiting change is a row whose pick opens its session's Workshop on the approval (Review); drafts from chat are a row
// that opens the chat, their one home. The list finds; the content and the familiar's pane do. Before the hatch, and
// while the familiar is off, the list teaches instead: on a phone it is the whole screen, so it carries the way in.

import { BUDDY_BUILD_WORKLOAD_KIND } from "@orb/contracts/workloads";
import type { BuddyBranchId } from "@orb/kit/ids";
import { Badge } from "@orb/ui/badge";
import { Button } from "@orb/ui/button";
import { EmptyState } from "@orb/ui/empty-state";
import { Input } from "@orb/ui/input";
import type { ReactElement, RefObject } from "react";
import { useRef } from "react";
import { LibraryListRows, LibraryRow, LibrarySurfaceShell, ListPage, StatusChip, useRowDeleteFocus } from "#components";
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { CLEAR_SEARCH_NAME, stampWhen, timeLib, useFocusListArrival } from "#lib";
import {
  denSectionSelection,
  openConfigTo,
  openDenHatch,
  reviewBuddySession,
  selectDenSubjectFromList,
  setDenSearchQuery,
  useDenSearchQuery,
  useDenSubject,
  useSectionListMode,
  useSectionListSearchPlaceholder,
} from "#state";
import { useDeleteBuddySession } from "../hooks/use-buddy-mutations.ts";
import type { BuddySession } from "../hooks/use-den-session.ts";
import { useDenSessionId, useDenSessions } from "../hooks/use-den-session.ts";
import {
  BUDDY_OFF_DESCRIPTION,
  BUDDY_OFF_TITLE,
  DEN_CHAT_DRAFTS_HEADING,
  DEN_CHAT_LOG_NAME,
  DEN_LIST_HATCH_ACTION,
  DEN_LIST_LOADING_NAME,
  DEN_LIST_NAME,
  DEN_LIST_SKIP,
  DEN_LIST_UNHATCHED_DESCRIPTION,
  DEN_LIST_UNHATCHED_TITLE,
  DEN_NO_SESSION_MATCH,
  DEN_OPEN_SETTINGS,
  DEN_REVIEW_ROW_LINE,
  DEN_SEARCH_NAME,
  denDraftsWaiting,
  denReviewProposalName,
  SESSION_DELETE_DESCRIPTION,
} from "../lib/buddy-copy.ts";
import { BUILD_STATE_VOCABULARY, buildState, sessionBuild } from "../lib/den-model.ts";

function SessionRows({ search, listRootRef }: { readonly search: string; readonly listRootRef: RefObject<HTMLElement | null> }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const sessions = useDenSessions();
  const onShow = useDenSessionId();
  const subject = useDenSubject();
  const { data: proposals } = useSuspenseQuery(trpc.buddy.listProposals.queryOptions());
  const { data: drafts } = useSuspenseQuery(trpc.buddy.reviewDrafts.queryOptions());
  const { data: builds } = useSuspenseQuery(trpc.workloads.list.queryOptions({ kind: BUDDY_BUILD_WORKLOAD_KIND }));
  const remove = useDeleteBuddySession({ trpc, invalidation });
  const needle = search.trim().toLocaleLowerCase();
  const shown = needle === "" ? sessions : sessions.filter((session) => session.name.toLocaleLowerCase().includes(needle));
  const rowFocus = useRowDeleteFocus(
    listRootRef,
    shown.map((session) => session.id),
  );
  const waitingIds = new Set<BuddyBranchId>(proposals.map((entry) => entry.id));
  const chatOn = subject?.kind === "chat";
  const sessionOnShow = chatOn ? null : onShow;
  const deleteSession = (session: BuddySession): Promise<void> =>
    remove.mutateAsync({ sessionId: session.id }).then((): void => {
      if (subject?.kind === "session" && subject.sessionId === session.id) {
        denSectionSelection.clear();
      }
    });
  return (
    <LibraryListRows isEmpty={false} scroll={true} empty={null}>
      {proposals.map((session) => (
        <LibraryRow
          key={`review-${session.id}`}
          title={denReviewProposalName(session.name)}
          subtitle={DEN_REVIEW_ROW_LINE}
          onSelect={(): void => reviewBuddySession(session.id)}
          selected={false}
        />
      ))}
      <LibraryRow
        title={DEN_CHAT_LOG_NAME}
        {...(drafts.drafts.length === 0 ? {} : { subtitle: denDraftsWaiting(drafts.drafts.length) })}
        {...(drafts.drafts.length === 0
          ? {}
          : {
              subtitleLead: (
                <Badge size="sm" tone="primary" variant="solid">
                  {DEN_CHAT_DRAFTS_HEADING}
                </Badge>
              ),
            })}
        onSelect={(): void => selectDenSubjectFromList({ kind: "chat" })}
        selected={chatOn}
      />
      {shown.length === 0 && sessions.length > 0 ? (
        <EmptyState
          title={DEN_NO_SESSION_MATCH}
          description={null}
          action={
            <Button variant="outline" size="sm" onClick={(): void => setDenSearchQuery("")}>
              {CLEAR_SEARCH_NAME}
            </Button>
          }
        />
      ) : null}
      {shown.map((session) => {
        const state = buildState(sessionBuild(builds, session.id), { proposal: waitingIds.has(session.id), asking: session.asking });
        return (
          <LibraryRow
            key={session.id}
            bodyRef={rowFocus.bodyRef(session.id)}
            title={session.name}
            subtitle={stampWhen(timeLib, session.updatedAt)}
            subtitleLead={<StatusChip vocabulary={BUILD_STATE_VOCABULARY} status={state} />}
            onSelect={(): void => selectDenSubjectFromList({ kind: "session", sessionId: session.id })}
            selected={sessionOnShow === session.id}
            actions={{
              name: session.name,
              ...rowFocus.delete(session.id, (): Promise<void> => deleteSession(session)),
              deleteDescription: SESSION_DELETE_DESCRIPTION,
            }}
          />
        );
      })}
    </LibraryListRows>
  );
}

// Before the hatch the list is the way in, in a line, since the content beside it tells the whole story; with the
// familiar off it says so and points at its switch in Settings.
function DenListTeaching(): ReactElement {
  const trpc = useTRPC();
  const { data: status } = useSuspenseQuery(trpc.buddy.status.queryOptions());
  return status.hatched ? (
    <EmptyState
      title={BUDDY_OFF_TITLE}
      description={BUDDY_OFF_DESCRIPTION}
      action={
        <Button variant="outline" size="sm" onClick={(): void => openConfigTo("buddy")}>
          {DEN_OPEN_SETTINGS}
        </Button>
      }
    />
  ) : (
    <EmptyState
      title={DEN_LIST_UNHATCHED_TITLE}
      description={DEN_LIST_UNHATCHED_DESCRIPTION}
      action={
        <Button size="sm" onClick={openDenHatch}>
          {DEN_LIST_HATCH_ACTION}
        </Button>
      }
    />
  );
}

function DenListBody({ search, listRootRef }: { readonly search: string; readonly listRootRef: RefObject<HTMLElement | null> }): ReactElement {
  const trpc = useTRPC();
  const { data: status } = useSuspenseQuery(trpc.buddy.status.queryOptions());
  return status.hatched && status.on ? <SessionRows search={search} listRootRef={listRootRef} /> : <DenListTeaching />;
}

export function DenListSurface(): ReactElement {
  const surfaceRef = useRef<HTMLDivElement>(null);
  useFocusListArrival(surfaceRef, useSectionListMode("den") !== "collapsed");
  const search = useDenSearchQuery();
  const placeholder = useSectionListSearchPlaceholder("den");
  return (
    <ListPage
      body="bounded"
      label={DEN_LIST_NAME}
      ref={surfaceRef}
      search={<Input aria-label={DEN_SEARCH_NAME} onValueChange={setDenSearchQuery} placeholder={placeholder} value={search} />}
      skipTo={DEN_LIST_SKIP}
    >
      <LibrarySurfaceShell errorLabel={DEN_LIST_NAME} loadingLabel={DEN_LIST_LOADING_NAME} resetKeys={[]}>
        <DenListBody search={search} listRootRef={surfaceRef} />
      </LibrarySurfaceShell>
    </ListPage>
  );
}
