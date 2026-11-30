// The Den section's content (D362, D364). Before the hatch it is only the hatch offer: no sessions, no console, no sprite,
// nothing of the buddy. Once hatched it is one session at a time in two views, the console and the Workshop, with the
// buddy's perch beside them. Every read here is the caller's own: the buddy doors take no target user.

import { BUDDY_BUILD_WORKLOAD_KIND } from "@orb/contracts/workloads";
import type { BuddyBranchId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { EmptyState } from "@orb/ui/empty-state";
import { Grid, Row, Stack } from "@orb/ui/layout";
import { Select } from "@orb/ui/select";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@orb/ui/tabs";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import type { ContentPaneMeasure } from "#components";
import { ContentPane, QueryBoundary } from "#components";
import type { Trpc } from "#data";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure, useFocusOnMount } from "#lib";
import type { DenView } from "#state";
import { DEN_VIEWS, selectBuddySession, showDenView, useBuddySessionId, useDenView } from "#state";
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
import type { HatchHold } from "../lib/den-hatch-hold.ts";
import { HatchHoldContext } from "../lib/den-hatch-hold.ts";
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

interface SessionViewProps {
  readonly session: BuddySession;
  readonly sessions: readonly BuddySession[];
  readonly proposalWaiting: boolean;
  readonly waiting: number;
  readonly approval: DenApprovalSlot;
  readonly onNewSession: () => void;
  readonly starting: boolean;
  readonly greeting: string;
}

function SessionView({ session, sessions, proposalWaiting, waiting, approval, onNewSession, starting, greeting }: SessionViewProps): ReactElement {
  const trpc = useTRPC();
  const { data: builds } = useSuspenseQuery(trpc.workloads.list.queryOptions({ kind: BUDDY_BUILD_WORKLOAD_KIND }));
  const view = useDenView() ?? "den";
  const inboxRef = useRef<HTMLElement>(null);
  const build = sessionBuild(builds, session.id);
  const state = buildState(build, proposalWaiting);
  const busy = build !== null && isBuildActive(build);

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
        <Row align="center" justify="between" gap="row" wrap={true}>
          <Row align="center" gap="row" wrap={true}>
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
            <TabsList aria-label={DEN_VIEW_TABS_NAME}>
              {DEN_VIEWS.map((id) => (
                <TabsTab key={id} value={id} skin="pixel">
                  {DEN_VIEW_LABEL[id]}
                </TabsTab>
              ))}
            </TabsList>
          </Row>
          <Row align="center" gap="field" wrap={true}>
            <DeleteSession session={session} />
            <Button variant="outline" size="sm" loading={starting} onClick={onNewSession}>
              {DEN_NEW_SESSION_ACTION}
            </Button>
            <DenFork />
          </Row>
        </Row>
        {session.fork === null ? null : <DenMerge sessionId={session.id} fork={session.fork} />}
        <Grid cols="leadEarly" gap="block" align="start">
          <Stack gap="section" minWidth="shrinks">
            <TabsPanel value="den">
              <Stack gap="section">
                <DenConsole
                  sessionId={session.id}
                  busy={busy}
                  waiting={waiting}
                  ending={{ state, failedCheck: build?.result?.failedCheck ?? null }}
                  onOpenWorkshop={(): void => showDenView("workshop")}
                  onOpenChat={(): void => showDenView("chat")}
                  onShowInbox={(): void => {
                    showDenView("den");
                    inboxRef.current?.focus();
                  }}
                  onNewSession={onNewSession}
                />
                <DenInbox ref={inboxRef} />
              </Stack>
            </TabsPanel>
            <TabsPanel value="chat">
              <DenChat />
            </TabsPanel>
            <TabsPanel value="workshop">
              <WorkshopPanel sessionId={session.id} build={build} state={state} progress={progress} approval={proposalWaiting ? approval(session) : null} />
            </TabsPanel>
            <TabsPanel value="settings">
              <DenSettings />
            </TabsPanel>
          </Stack>
          <DenPerch sessionId={session.id} state={state} greeting={greeting} />
        </Grid>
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
      onSuccess: (greeting): void => setLine((first) => first ?? denGreetingLine(greeting.endedSince.length, greeting.proposalsWaiting)),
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
  const selectedId: BuddyBranchId | null = useBuddySessionId();
  const start = useStartBuddySession({ trpc, invalidation });
  const sessions = newestFirst(listed);
  const startSession = (): void => {
    // useStartBuddySession carries its errorToast.
    start
      .mutateAsync({ name: newSessionName(sessions.length) })
      .then((created) => selectBuddySession(created.id, "den"))
      .catch(rethrowUnlessTrpcFailure);
  };
  const session = sessions.find((entry) => entry.id === selectedId) ?? sessions[0];
  if (session === undefined) {
    // The buddy's own settings, memories and removal do not wait for a session.
    return (
      <Stack gap="section">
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
        <DenChat />
        <DenSettings />
      </Stack>
    );
  }
  return (
    <SessionView
      key={session.id}
      session={session}
      sessions={sessions}
      proposalWaiting={proposals.some((entry) => entry.id === session.id)}
      waiting={proposals.length}
      approval={approval}
      onNewSession={startSession}
      starting={start.isPending}
      greeting={greeting}
    />
  );
}

function DenGate({ approval }: { readonly approval: DenApprovalSlot }): ReactElement {
  const trpc = useTRPC();
  const { data: status } = useSuspenseQuery(trpc.buddy.status.queryOptions());
  // The hatch form holds the gate while it saves what the user chose the buddy may do: the hatch alone already reads as hatched.
  const [hatchHeld, setHatchHeld] = useState(false);
  const hold: HatchHold = { take: (): void => setHatchHeld(true), give: (): void => setHatchHeld(false) };
  let content: ReactElement;
  if (!status.hatched || hatchHeld) {
    content = <DenHatchWithModel />;
  } else if (status.on) {
    content = <HatchedDen approval={approval} />;
  } else {
    // A buddy turned off refuses every door but its switch, so the Den offers only that and its removal.
    content = <DenOff />;
  }
  return <HatchHoldContext value={hold}>{content}</HatchHoldContext>;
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
        renderError={(_error, retry): ReactElement => <QueryErrorState label="your buddy" onRetry={retry} />}
        reserveKey="den.surface"
      >
        <DenGate approval={approval} />
      </QueryBoundary>
    </ContentPane>
  );
}
