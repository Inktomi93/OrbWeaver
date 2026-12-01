// The buddy's approval screen (D364): the plugin change a session's head holds, reviewed on the shipped install review's
// own surface. It lives in one place, the Den's Workshop (`BuddyProposalReview`, handed in through `makeDenSection`).
// Settings → Plugins → From your buddy only lists the sessions whose changes wait and opens the Den on each.
//
// THE SCREEN IS THE SERVER'S RENDER OF THE BYTES. Every line of what the plugin can do comes from `buddy.reviewSession`,
// which is the plugin domain's funnel parse and widening rule over the bundle the head installs, and the diff of the
// session's files. The buddy's last reply sits beside them under its own heading, through the house markdown on its
// untrusted tier (images and unsafe urls dropped), so a reply cannot style itself into the permission list or hide a host
// the manifest declares.
//
// AN UPDATE NAMES WHAT IT REPLACES from the installed row the funnel read, because the familiar writes the manifest id
// that picks it. A bundle that takes over an installed plugin under another name carries the server's refusal, which
// the screen shows and both install answers stay disabled behind.
//
// APPROVE-ALL, like the install card (#1855): the approval grants the whole declared ask. Approve names the pin the
// screen was rendered for, so a session the buddy changed after this render is refused and re-reviewed, never
// installed unseen.
//
// THE DECISION SITS UNDER THE ASK, NEVER UNDER THE DIFF. `Install` and `Install and enable` render straight after the
// permission list and before "What changed"; a larger plugin must not push its one decision below the evidence that
// explains it. The diff still follows whole, and the caveat that the plugin was never run stays beside the answer it
// qualifies.
//
// WHERE IT APPEARS IS THE BUNDLE'S OWN DECLARATION (`manifest.surfaces`), not the familiar's summary: the host renders
// one line per surface the manifest names, in the app's words for that place, so a plugin the person approves and
// cannot find is a plugin whose screen already said where to look. A bundle that declares none says nothing.

import type { PluginSurfaceDeclaration } from "@orb/contracts/plugin";
import type { BuddyBranchId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { Card } from "@orb/ui/card";
import { DiffView } from "@orb/ui/diff";
import { Row, Section, Stack } from "@orb/ui/layout";
import { Markdown } from "@orb/ui/markdown";
import { Text } from "@orb/ui/text";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { useId } from "react";
import type { BuddyProposalCardData } from "#components";
import { BuddyProposalCard, MutedLine, QueryBoundary } from "#components";
import type { Trpc } from "#data";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { BUDDY_FILE_CHANGE_LABEL, rethrowUnlessTrpcFailure, viewerTimeZone } from "#lib";
import { openBuddySession } from "#state";
import {
  BUDDY_ASKS_HEADING,
  BUDDY_BINARY_FILE_LINE,
  BUDDY_DIFF_BASE_LINE,
  BUDDY_FILES_HEADING,
  BUDDY_INSTALL_ENABLE_NAME,
  BUDDY_ISSUES_HEADING,
  BUDDY_ITEMS_HEADING,
  BUDDY_NOT_TEST_RUN,
  BUDDY_PROPOSALS_EMPTY,
  BUDDY_PROPOSALS_POINTER,
  BUDDY_REVIEW_IN_DEN,
  BUDDY_SAYS_HEADING,
  BUDDY_SURFACES_HEADING,
  buddyApproveLine,
  buddyProposalTitle,
  buddyReplacesLine,
  buddyReviewInDenName,
  buddySurfaceLine,
} from "../lib/buddy-approval-copy.ts";
import { PLUGIN_INSTALL_NAME } from "../lib/plugin-copy.ts";
import { useApplyBuddyProposals, useApproveBuddySession, useDiscardBuddyProposals } from "../lib/plugin-mutations.ts";
import { PLUGINS_BUDDY_SUBCATEGORY } from "../lib/plugins-nav.ts";
import { PluginGrantList } from "./plugin-grant-list.tsx";
import { GrantSummary } from "./plugin-install-card.tsx";

type Approval = inferOutput<Trpc["buddy"]["reviewSession"]>;

function FileChange({ file }: { readonly file: NonNullable<Approval["plugin"]>["files"][number] }): ReactElement {
  const text = file.change === "removed" ? file.before : file.after;
  return (
    <Stack gap="tight">
      <Text voice="label">{`${file.path} · ${BUDDY_FILE_CHANGE_LABEL[file.change]}`}</Text>
      {text === null ? <MutedLine>{BUDDY_BINARY_FILE_LINE}</MutedLine> : <DiffView before={file.before ?? ""} after={file.after ?? ""} mode="lines" />}
    </Stack>
  );
}

// What the review could not take, as one plain list beside the change: never a card, since nothing here can be approved.
function ReviewIssues({ issues }: { readonly issues: readonly string[] }): ReactElement | null {
  if (issues.length === 0) {
    return null;
  }
  return (
    <Stack gap="tight">
      <Text voice="label">{BUDDY_ISSUES_HEADING}</Text>
      <Stack role="list" aria-label={BUDDY_ISSUES_HEADING} gap="tight">
        {issues.map((issue) => (
          <Text key={issue} role="listitem" voice="gloss" tone="warning">
            {issue}
          </Text>
        ))}
      </Stack>
    </Stack>
  );
}

function BuddySays({ text }: { readonly text: string }): ReactElement | null {
  return text === "" ? null : (
    <Stack gap="tight">
      <Text voice="label">{BUDDY_SAYS_HEADING}</Text>
      <Stack gap="tight" data-slot="buddy-says">
        <Markdown trust="untrusted" mode="static">
          {text}
        </Markdown>
      </Stack>
    </Stack>
  );
}

// WHERE the bundle says its surfaces appear, from the manifest beside the registration calls: an approved plugin the
// person cannot find reads as broken, so the places are named before the decision, never after it. A bundle that
// declares none renders nothing, which is what keeps an existing plugin's screen unchanged. The list is the author's
// claim, never the host's finding: the server refuses a plain mismatch but cannot check a bundle with a registration
// open, so the card says whose word the places are and proves nothing about them (4454).
function SurfacePlaces({ surfaces }: { readonly surfaces: readonly PluginSurfaceDeclaration[] | undefined }): ReactElement | null {
  if (surfaces === undefined || surfaces.length === 0) {
    return null;
  }
  return (
    <Stack gap="tight">
      <Text voice="label">{BUDDY_SURFACES_HEADING}</Text>
      <Stack role="list" aria-label={BUDDY_SURFACES_HEADING} gap="tight">
        {surfaces.map((surface) => (
          <Text key={surface.id} role="listitem" voice="gloss">
            {buddySurfaceLine(surface.title, surface.anchor)}
          </Text>
        ))}
      </Stack>
    </Stack>
  );
}

// The rule, setting and connection changes the session proposes, each on its own card the user applies or turns down on its
// own: the card is the host's view of the file, and either answer names the pin the screen was rendered for.
function ProposalItems({ approval }: { readonly approval: Approval }): ReactElement | null {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const apply = useApplyBuddyProposals({ trpc, invalidation });
  const discard = useDiscardBuddyProposals({ trpc, invalidation });
  if (approval.proposals.length === 0) {
    return null;
  }
  const applyCard = (card: BuddyProposalCardData): void => {
    // useApplyBuddyProposals carries its errorToast; a stale pin's reason reaches the user there.
    apply.mutateAsync({ sessionId: approval.sessionId, pin: approval.pin, items: [card.path], timeZone: viewerTimeZone() }).catch(rethrowUnlessTrpcFailure);
  };
  const discardCard = (card: BuddyProposalCardData): void => {
    // useDiscardBuddyProposals carries its errorToast, as the apply does.
    discard.mutateAsync({ sessionId: approval.sessionId, pin: approval.pin, items: [card.path] }).catch(rethrowUnlessTrpcFailure);
  };
  return (
    <Stack gap="block">
      <Text voice="label">{BUDDY_ITEMS_HEADING}</Text>
      {approval.proposals.map((card) => (
        <BuddyProposalCard
          key={card.path}
          card={card}
          applying={apply.isPending}
          rejecting={discard.pendingVariables?.items.includes(card.path) === true}
          onApply={(): void => applyCard(card)}
          onReject={(): void => discardCard(card)}
        />
      ))}
    </Stack>
  );
}

// A plugin the session never ran has nothing showing it works, which the user approves knowing.
function NotTestRun({ testRun }: { readonly testRun: boolean }): ReactElement | null {
  return testRun ? null : (
    <Text cap="prose" role="note" tone="warning" voice="gloss">
      {BUDDY_NOT_TEST_RUN}
    </Text>
  );
}

function ProposalReview({ sessionId }: { readonly sessionId: BuddyBranchId }): ReactElement | null {
  const trpc = useTRPC();
  const { data: approval } = useSuspenseQuery(trpc.buddy.reviewSession.queryOptions({ sessionId }));
  const approve = useApproveBuddySession({ trpc, invalidation: useInvalidation() });
  const refusalId = useId();
  const { plugin } = approval;
  // A review with no plugin change carries only proposal items, which their cards answer; what it could not take still shows.
  if (plugin === null) {
    return approval.proposals.length === 0 && approval.issues.length === 0 ? null : (
      <Stack gap="block">
        <ProposalItems approval={approval} />
        <BuddySays text={approval.buddySays} />
        <ReviewIssues issues={approval.issues} />
      </Stack>
    );
  }
  const { manifest, installed, widening } = plugin.review;
  const install = (enable: boolean): void => {
    // useApproveBuddySession carries its errorToast; a stale pin's reason, or why an enabled plugin did not start, reaches
    // the user there. A plugin that did not start stays installed and off, and the list shows it so.
    approve.mutateAsync({ sessionId, pin: plugin.pin, enable }).catch(rethrowUnlessTrpcFailure);
  };
  const installedVersion = installed?.version ?? null;
  const title = buddyProposalTitle(manifest.name, manifest.version, installedVersion);
  const refused = plugin.refusal !== null;
  return (
    <Stack aria-label={title} gap="block" role="group">
      <Text voice="focal">{title}</Text>
      {/* The installed plugin by its own row, never by the bundle's manifest: the familiar writes the id that picks it. */}
      {installed === null ? null : <Text voice="gloss">{buddyReplacesLine(installed.name, installed.version)}</Text>}
      {plugin.refusal === null ? null : (
        <Text id={refusalId} voice="gloss" tone="warning">
          {plugin.refusal}
        </Text>
      )}
      <SurfacePlaces surfaces={manifest.surfaces} />
      <Stack gap="block">
        <Text voice="label">{BUDDY_ASKS_HEADING}</Text>
        <PluginGrantList
          roleScope={installed === null ? { kind: "installer" } : { kind: "plugin", pluginId: installed.id }}
          capabilitiesLabel={BUDDY_ASKS_HEADING}
          declared={manifest.capabilities}
          granted={manifest.capabilities}
          matchAutomationEvents={manifest.matchAutomationEvents === true}
          matchAutomationEventsAdded={widening?.matchAutomationEvents === true}
          netHosts={manifest.netHosts ?? []}
          providers={manifest.providers ?? []}
          {...(widening === null
            ? {}
            : {
                addedCapabilities: widening.capabilities,
                addedNetHosts: widening.netHosts,
                addedProviderIds: widening.providerIds.filter((id) => !widening.changedProviderIds.includes(id)),
                changedProviderIds: widening.changedProviderIds,
              })}
        />
      </Stack>
      {/* The decision sits under the ask, never under the diff: a multi-file plugin must not bury the one answer it asks
          for below its own evidence. The diff follows, still whole and still readable. */}
      <NotTestRun testRun={plugin.testRun} />
      <Text cap="prose" prose={true} voice="gloss">
        {buddyApproveLine(installedVersion)}
      </Text>
      <GrantSummary capabilities={manifest.capabilities} />
      <Row gap="field" justify="start">
        <Button
          variant="outline"
          loading={approve.pendingVariables?.enable === false}
          disabled={refused || approve.isPending}
          aria-describedby={refused ? refusalId : undefined}
          onClick={(): void => install(false)}
        >
          {PLUGIN_INSTALL_NAME}
        </Button>
        <Button
          loading={approve.pendingVariables?.enable === true}
          disabled={refused || approve.isPending}
          aria-describedby={refused ? refusalId : undefined}
          onClick={(): void => install(true)}
        >
          {BUDDY_INSTALL_ENABLE_NAME}
        </Button>
      </Row>
      <Stack gap="block">
        <Text voice="label">{BUDDY_FILES_HEADING}</Text>
        <MutedLine>{BUDDY_DIFF_BASE_LINE[plugin.diffBase]}</MutedLine>
        {plugin.files.map((file) => (
          <FileChange key={file.path} file={file} />
        ))}
      </Stack>
      <ProposalItems approval={approval} />
      <ReviewIssues issues={approval.issues} />
      <BuddySays text={approval.buddySays} />
    </Stack>
  );
}

/** One session's approval screen with its own loading and error states: Settings lists one per proposal, and the
 *  buddy's Workshop shows the session it is on through the door (`makeDenSection`). */
export function BuddyProposalReview({
  sessionId,
  headSnapshotId,
  name,
}: {
  readonly sessionId: BuddyBranchId;
  readonly headSnapshotId: string;
  readonly name: string;
}): ReactElement {
  return (
    <QueryBoundary
      resetKeys={[headSnapshotId]}
      fallback={<SkeletonRows count={3} shape="line" />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label={`the session "${name}"`} onRetry={retry} />}
      reserveKey="config.plugins.buddy-proposal"
    >
      <ProposalReview sessionId={sessionId} />
    </QueryBoundary>
  );
}

function ProposalList(): ReactElement {
  const trpc = useTRPC();
  const { data: proposals } = useSuspenseQuery(trpc.buddy.listProposals.queryOptions());
  if (proposals.length === 0) {
    return <MutedLine>{BUDDY_PROPOSALS_EMPTY}</MutedLine>;
  }
  return (
    <Stack gap="block">
      <Text cap="prose" voice="gloss" ink="muted">
        {BUDDY_PROPOSALS_POINTER}
      </Text>
      <Stack role="list" aria-label={PLUGINS_BUDDY_SUBCATEGORY.label} gap="row">
        {proposals.map((session) => (
          <Card role="listitem" key={session.id} frame="soft">
            <Row align="center" justify="between" gap="row" wrap={true}>
              <Text voice="label" truncate={true}>
                {session.name}
              </Text>
              <Button size="sm" aria-label={buddyReviewInDenName(session.name)} onClick={(): void => openBuddySession(session.id, "changes")}>
                {BUDDY_REVIEW_IN_DEN}
              </Button>
            </Row>
          </Card>
        ))}
      </Stack>
    </Stack>
  );
}

export function BuddyProposalsSection({ anchorId }: { readonly anchorId: string }): ReactElement {
  return (
    <Section divider={true} heading={PLUGINS_BUDDY_SUBCATEGORY.label} id={anchorId}>
      <QueryBoundary
        resetKeys={[]}
        fallback={<SkeletonRows count={2} shape="line" />}
        renderError={(_error, retry): ReactElement => <QueryErrorState label="your familiar's plugins" onRetry={retry} />}
        reserveKey="config.plugins.buddy"
      >
        <ProposalList />
      </QueryBoundary>
    </Section>
  );
}
