// The Den section's content (D362, D364). Before the hatch it is only the hatch offer: no sessions, no console, no sprite,
// nothing of the buddy, until the hatch plays its cocoon open (`HatchRevealContext`). Once hatched it is one session at a
// time in its views, with the buddy's perch beside them, with or without a session. On a phone (the shell's mobile regime)
// it is one column that leads with the work: the session and the view tabs, the open view, then the perch and the
// session's actions, with the console's prompt pinned at the Den's foot. Review lands on the approval screen, in view and
// focused; a hatch plays in view and ends on the Den's top, with the husk held on screen while the Den loads. Every read here is the caller's own: the buddy doors take no target user.

import { BUDDY_BUILD_WORKLOAD_KIND } from "@orb/contracts/workloads";
import type { BuddyBranchId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { EmptyState } from "@orb/ui/empty-state";
import { Grid, Row, Stack } from "@orb/ui/layout";
import { scrollBehavior } from "@orb/ui/lib";
import { Select } from "@orb/ui/select";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@orb/ui/tabs";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement, ReactNode } from "react";
import { useDeferredValue, useEffect, useRef, useState } from "react";
import type { ContentPaneMeasure } from "#components";
import { ContentPane, QueryBoundary } from "#components";
import type { Trpc } from "#data";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure, useFocusOnMount } from "#lib";
import type { DenView } from "#state";
import { DEN_VIEWS, selectBuddySession, showDenView, useBuddySessionId, useDenView, useMobileViewport } from "#state";
import { DenChat } from "../components/den-chat.tsx";
import { DenConsole } from "../components/den-console.tsx";
import { DenFork } from "../components/den-fork.tsx";
import { DenHatchWithModel } from "../components/den-hatch-model.tsx";
import { DenInbox } from "../components/den-inbox.tsx";
import { DenMerge } from "../components/den-merge.tsx";
import { DenPerch } from "../components/den-perch.tsx";
import { DeleteSession } from "../components/den-session-delete.tsx";
import { DenOff, DenSettings } from "../components/den-settings.tsx";
import { WorkshopPanel } from "../components/workshop-panel.tsx";
import { useBuddyBuildStream } from "../hooks/use-buddy-build-stream.ts";
import { useGreetBuddy, useStartBuddySession } from "../hooks/use-buddy-mutations.ts";
import {
  DEN_NEW_SESSION_ACTION,
  DEN_NO_SESSION_DESCRIPTION,
  DEN_NO_SESSION_TITLE,
  DEN_SESSION_FIELD_NAME,
  DEN_VIEW_LABEL,
  DEN_VIEW_TABS_NAME,
  denGreetingLine,
  newSessionName,
} from "../lib/buddy-copy.ts";
import type { HatchReveal, HatchRevealPhase } from "../lib/den-hatch-reveal.ts";
import { HatchRevealContext } from "../lib/den-hatch-reveal.ts";
import type { BuddyBuildRow } from "../lib/den-model.ts";
import { buildState, isBuildActive, sessionBuild } from "../lib/den-model.ts";

type BuddySession = inferOutput<Trpc["buddy"]["listSessions"]>[number];

/** The approval screen of one session, rendered by the plugin feature and handed in at the door. */
export type DenApprovalSlot = (session: BuddySession) => ReactNode;

function isDenView(value: unknown): value is DenView {
  return DEN_VIEWS.some((view) => view === value);
}

// The live tail of a running build, mounted only while it is active so its room detaches when the build ends.
function LiveBuild({
  build,
  children,
}: {
  readonly build: BuddyBuildRow;
  readonly children: (progress: ReturnType<typeof useBuddyBuildStream>) => ReactNode;
}): ReactNode {
  return children(useBuddyBuildStream(build.id, build.params.sessionId));
}

// The Den's body beside the familiar's perch: side by side on a wide pane, and on a phone one column with the body first,
// since the console is the Den's work and the perch only its company.
function DenColumns({ perch, children }: { readonly perch: ReactElement; readonly children: ReactElement }): ReactElement {
  if (useMobileViewport()) {
    return (
      <Stack gap="section">
        {children}
        {perch}
      </Stack>
    );
  }
  return (
    <Grid cols="leadEarly" gap="block" align="start">
      {children}
      {perch}
    </Grid>
  );
}

interface SessionViewProps {
  readonly session: BuddySession;
  readonly sessions: readonly BuddySession[];
  readonly proposalWaiting: boolean;
  readonly waiting: number;
  readonly approval: DenApprovalSlot;
  readonly onNewSession: () => void;
  readonly starting: boolean;
  readonly greeting: string;
  /** Review asked for this session's approval screen, which the Workshop brings into view and focuses once. */
  readonly reviewing: boolean;
  readonly onReview: (sessionId: BuddyBranchId) => void;
  readonly onReviewed: () => void;
}

function SessionView({
  session,
  sessions,
  proposalWaiting,
  waiting,
  approval,
  onNewSession,
  starting,
  greeting,
  reviewing,
  onReview,
  onReviewed,
}: SessionViewProps): ReactElement {
  const trpc = useTRPC();
  const { data: builds } = useSuspenseQuery(trpc.workloads.list.queryOptions({ kind: BUDDY_BUILD_WORKLOAD_KIND }));
  const view = useDenView() ?? "den";
  const inboxRef = useRef<HTMLElement>(null);
  const build = sessionBuild(builds, session.id);
  const state = buildState(build, proposalWaiting);
  const busy = build !== null && isBuildActive(build);

  const phone = useMobileViewport();
  const [promptDock, setPromptDock] = useState<HTMLElement | null>(null);
  const sessionPicker = (
    <Select
      aria-label={DEN_SESSION_FIELD_NAME}
      layout="hug"
      strong={true}
      items={sessions.map((entry) => ({ value: entry.id, label: entry.name }))}
      value={session.id}
      onValueChange={(value): void => {
        const picked = sessions.find((entry) => entry.id === value);
        if (picked !== undefined) {
          selectBuddySession(picked.id, view);
        }
      }}
    />
  );
  const viewTabs = (
    <TabsList aria-label={DEN_VIEW_TABS_NAME}>
      {DEN_VIEWS.map((id) => (
        <TabsTab key={id} value={id} skin="pixel">
          {DEN_VIEW_LABEL[id]}
        </TabsTab>
      ))}
    </TabsList>
  );
  const sessionActions = (
    <Row align="center" gap="row" wrap={true}>
      <Button variant="outline" size="sm" loading={starting} onClick={onNewSession}>
        {DEN_NEW_SESSION_ACTION}
      </Button>
      <DenFork />
      <DeleteSession session={session} />
    </Row>
  );
  const render = (progress: ReturnType<typeof useBuddyBuildStream>): ReactElement => (
    <Tabs
      value={view}
      onValueChange={(value): void => {
        if (isDenView(value)) {
          showDenView(value);
        }
      }}
    >
      <Stack gap="block">
        {phone ? (
          // A phone leads with the session and the view tabs, the tabs on their own line where the list scrolls rather
          // than widening the pane; the session's actions wait below the perch.
          <Stack gap="block" minWidth="shrinks">
            {sessionPicker}
            {viewTabs}
          </Stack>
        ) : (
          <Row align="center" justify="between" gap="row" wrap={true}>
            <Row align="center" gap="row" wrap={true}>
              {sessionPicker}
              {viewTabs}
            </Row>
            {sessionActions}
          </Row>
        )}
        {session.fork === null ? null : <DenMerge sessionId={session.id} fork={session.fork} />}
        <DenColumns perch={<DenPerch session={{ sessionId: session.id, state }} greeting={greeting} />}>
          <Stack gap="section" minWidth="shrinks">
            <TabsPanel value="den">
              <Stack gap="section">
                <DenConsole
                  sessionId={session.id}
                  busy={busy}
                  waiting={waiting}
                  ending={{
                    state,
                    failedCheck: build?.result?.failedCheck ?? null,
                    limitEstimate: build?.result?.limitEstimate ?? null,
                    error: build?.error ?? null,
                  }}
                  onOpenWorkshop={(): void => showDenView("workshop")}
                  onOpenChat={(): void => showDenView("chat")}
                  onShowInbox={(): void => {
                    showDenView("den");
                    inboxRef.current?.focus();
                  }}
                  onNewSession={onNewSession}
                  promptDock={phone ? promptDock : null}
                />
                <DenInbox ref={inboxRef} onReview={onReview} />
              </Stack>
            </TabsPanel>
            <TabsPanel value="chat">
              <DenChat />
            </TabsPanel>
            <TabsPanel value="workshop">
              <WorkshopPanel
                sessionId={session.id}
                build={build}
                state={state}
                progress={progress}
                approval={proposalWaiting ? approval(session) : null}
                reviewing={reviewing}
                onReviewed={onReviewed}
              />
            </TabsPanel>
            <TabsPanel value="settings">
              <DenSettings />
            </TabsPanel>
          </Stack>
        </DenColumns>
        {phone ? sessionActions : null}
        {/* A phone pins the console's prompt here, at the foot of the whole Den, so it stays on screen while the Den scrolls. */}
        {phone ? <Stack placed="pinnedEnd" ground="background" paddingBlock="tight" ref={setPromptDock} data-slot="den-prompt-dock" /> : null}
      </Stack>
    </Tabs>
  );
  return build !== null && busy ? (
    <LiveBuild key={build.id} build={build}>
      {render}
    </LiveBuild>
  ) : (
    render(null)
  );
}

function newestFirst(sessions: readonly BuddySession[]): readonly BuddySession[] {
  return sessions.toSorted((a, b) => b.updatedAt - a.updatedAt);
}

// What happened while the user was away, read once per visit to the Den. The greeting stamps the visit, so a second
// call in the same visit finds nothing; the first answer is the one the buddy says.
function useVisitGreeting(): string {
  const trpc = useTRPC();
  const greet = useGreetBuddy({ trpc, invalidation: useInvalidation() });
  const [line, setLine] = useState<string | null>(null);
  const fire = greet.mutate;
  useEffect(() => {
    fire(undefined, {
      onSuccess: (greeting): void => setLine((first) => first ?? denGreetingLine(greeting.endedSince.length, greeting.proposalsWaiting, greeting.story)),
    });
  }, [fire]);
  return line ?? "";
}

function HatchedDen({ approval }: { readonly approval: DenApprovalSlot }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const greeting = useVisitGreeting();
  const { data: listed } = useSuspenseQuery(trpc.buddy.listSessions.queryOptions());
  const { data: proposals } = useSuspenseQuery(trpc.buddy.listProposals.queryOptions());
  const { data: drafts } = useSuspenseQuery(trpc.buddy.reviewDrafts.queryOptions());
  const selectedId: BuddyBranchId | null = useBuddySessionId();
  const start = useStartBuddySession({ trpc, invalidation });
  const sessions = newestFirst(listed);
  const phone = useMobileViewport();
  const startSession = (): void => {
    // useStartBuddySession carries its errorToast.
    start
      .mutateAsync({ name: newSessionName(sessions.length) })
      .then((created) => selectBuddySession(created.id, "den"))
      .catch(rethrowUnlessTrpcFailure);
  };
  // Held here, above the per-session view, since reviewing another session's change remounts that view.
  const [reviewing, setReviewing] = useState<BuddyBranchId | null>(null);
  const review = (sessionId: BuddyBranchId): void => {
    setReviewing(sessionId);
    selectBuddySession(sessionId, "workshop");
  };
  const session = sessions.find((entry) => entry.id === selectedId) ?? sessions[0];
  if (session === undefined) {
    // The chat area and the buddy's own settings, memories and removal do not wait for a session.
    const perch = <DenPerch session={null} greeting={greeting} />;
    const offer = (
      <EmptyState
        title={DEN_NO_SESSION_TITLE}
        titleAs="h2"
        description={DEN_NO_SESSION_DESCRIPTION}
        action={
          <Row align="center" gap="row" justify="center" wrap={true}>
            <Button loading={start.isPending} onClick={startSession}>
              {DEN_NEW_SESSION_ACTION}
            </Button>
            <DenFork />
          </Row>
        }
      />
    );
    // A phone keeps the familiar right under the offer to start, where a fresh hatch lands, with the chat and the
    // settings after it.
    return phone ? (
      <Stack gap="section" minWidth="shrinks">
        {offer}
        {perch}
        <DenChat />
        <DenSettings />
      </Stack>
    ) : (
      <DenColumns perch={perch}>
        <Stack gap="section" minWidth="shrinks">
          {offer}
          <DenChat />
          <DenSettings />
        </Stack>
      </DenColumns>
    );
  }
  return (
    <SessionView
      key={session.id}
      session={session}
      sessions={sessions}
      proposalWaiting={proposals.some((entry) => entry.id === session.id)}
      waiting={proposals.length + drafts.drafts.length}
      approval={approval}
      onNewSession={startSession}
      starting={start.isPending}
      greeting={greeting}
      reviewing={reviewing === session.id}
      onReview={review}
      onReviewed={(): void => setReviewing(null)}
    />
  );
}

function DenGate({ approval }: { readonly approval: DenApprovalSlot }): ReactElement {
  const trpc = useTRPC();
  const { data: status } = useSuspenseQuery(trpc.buddy.status.queryOptions());
  const [phase, setPhase] = useState<HatchRevealPhase>("sealed");
  const [arrival, setArrival] = useState(false);
  const reveal: HatchReveal = {
    phase,
    arrival,
    arrived: (): void => setArrival(false),
    begin: (): void => setPhase("hatching"),
    played: (): void => {
      setPhase("hatched");
      setArrival(true);
    },
    refused: (): void => setPhase("sealed"),
  };
  // The hatch preview stays while the cocoon plays its hatch, then until the server says hatched, then until the Den's
  // own reads are in: the deferred switch keeps the husk on screen while the Den suspends, rather than a skeleton.
  const opened = useDeferredValue(status.hatched && phase !== "hatching");
  const top = useRef<HTMLDivElement>(null);
  // A fresh hatch ends on the Den: its top comes into view, wherever the Hatch button left the pane scrolled.
  const landed = opened && phase === "hatched";
  useEffect(() => {
    if (landed) {
      top.current?.scrollIntoView({ block: "start", behavior: scrollBehavior() });
    }
  }, [landed]);
  let content: ReactElement;
  if (!opened) {
    content = <DenHatchWithModel />;
  } else {
    // A buddy turned off refuses every door but its switch, so the Den offers only that and its removal.
    content = status.on ? <HatchedDen approval={approval} /> : <DenOff />;
  }
  return (
    <HatchRevealContext value={reveal}>
      <Stack ref={top}>{content}</Stack>
    </HatchRevealContext>
  );
}

// The Den's console and perch sit side by side on a wide pane, so the body spans it rather than holding the editor column.
const DEN_MEASURE: ContentPaneMeasure = { full: "The Den lays its console and its perch side by side; its grid caps itself." };

export function DenSurface({ approval }: { readonly approval: DenApprovalSlot }): ReactElement {
  const surfaceRef = useRef<HTMLDivElement>(null);
  useFocusOnMount(surfaceRef);
  return (
    <ContentPane inset="block" measure={DEN_MEASURE} ref={surfaceRef} tabIndex={-1} data-slot="den">
      <QueryBoundary
        resetKeys={[]}
        fallback={<SkeletonRows count={6} shape="line" />}
        renderError={(_error, retry): ReactElement => <QueryErrorState label="your familiar" onRetry={retry} />}
        reserveKey="den.surface"
      >
        <DenGate approval={approval} />
      </QueryBoundary>
    </ContentPane>
  );
}
