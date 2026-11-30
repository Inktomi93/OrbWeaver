// The buddy's approval screen (Settings → Plugins → From your buddy, D364): each session whose head holds a plugin
// change the user has not installed, reviewed on the shipped install review's own surface.
//
// THE SCREEN IS THE SERVER'S RENDER OF THE BYTES. Every line of what the plugin can do comes from `buddy.reviewSession`,
// which is the plugin domain's funnel parse and widening rule over the bundle the head installs, and the diff of the
// session's files. The buddy's last reply sits beside them under its own heading, as plain text: never markdown and
// never HTML, so a reply cannot style itself into the permission list or hide a host the manifest declares.
//
// APPROVE-ALL, like the install card (#1855): the approval grants the whole declared ask. Approve names the pin the
// screen was rendered for, so a session the buddy changed after this render is refused and re-reviewed, never
// installed unseen.

import type { BuddyBranchId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { DiffView } from "@orb/ui/diff";
import { Row, Section, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { MutedLine, QueryBoundary } from "#components";
import type { Trpc } from "#data";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { BUDDY_FILE_CHANGE_LABEL, rethrowUnlessTrpcFailure } from "#lib";
import {
  BUDDY_APPROVE_NAME,
  BUDDY_ASKS_HEADING,
  BUDDY_BINARY_FILE_LINE,
  BUDDY_DIFF_BASE_LINE,
  BUDDY_FILES_HEADING,
  BUDDY_ISSUES_HEADING,
  BUDDY_PROPOSALS_EMPTY,
  BUDDY_SAYS_HEADING,
  buddyApproveLine,
  buddyProposalTitle,
} from "../lib/buddy-approval-copy.ts";
import { useApproveBuddySession } from "../lib/plugin-mutations.ts";
import { PLUGINS_BUDDY_SUBCATEGORY } from "../lib/plugins-nav.ts";
import { PluginGrantList } from "./plugin-grant-list.tsx";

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
      <Text cap="prose" prose={true} voice="gloss" data-slot="buddy-says">
        {text}
      </Text>
    </Stack>
  );
}

function ProposalReview({ sessionId }: { readonly sessionId: BuddyBranchId }): ReactElement | null {
  const trpc = useTRPC();
  const { data: approval } = useSuspenseQuery(trpc.buddy.reviewSession.queryOptions({ sessionId }));
  const approve = useApproveBuddySession({ trpc, invalidation: useInvalidation() });
  const { plugin } = approval;
  // A review with no plugin change carries only rule and settings items, which their own cards answer; what it could
  // not take still shows here.
  if (plugin === null) {
    return approval.issues.length === 0 ? null : (
      <Stack gap="block">
        <BuddySays text={approval.buddySays} />
        <ReviewIssues issues={approval.issues} />
      </Stack>
    );
  }
  const { manifest, installed, widening } = plugin.review;
  const installedVersion = installed?.version ?? null;
  const title = buddyProposalTitle(manifest.name, manifest.version, installedVersion);
  return (
    <Stack aria-label={title} gap="block" role="group">
      <Text voice="focal">{title}</Text>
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
      <Stack gap="block">
        <Text voice="label">{BUDDY_FILES_HEADING}</Text>
        <MutedLine>{BUDDY_DIFF_BASE_LINE[plugin.diffBase]}</MutedLine>
        {plugin.files.map((file) => (
          <FileChange key={file.path} file={file} />
        ))}
      </Stack>
      <ReviewIssues issues={approval.issues} />
      <BuddySays text={approval.buddySays} />
      <Text cap="prose" prose={true} voice="gloss">
        {buddyApproveLine(installedVersion)}
      </Text>
      <Row gap="field" justify="start">
        <Button
          loading={approve.isPending}
          onClick={(): void => {
            // useApproveBuddySession carries its errorToast; a stale pin's reason reaches the user there.
            approve.mutateAsync({ sessionId, pin: plugin.pin, enable: false }).catch(rethrowUnlessTrpcFailure);
          }}
        >
          {BUDDY_APPROVE_NAME}
        </Button>
      </Row>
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
    <Stack gap="section">
      {proposals.map((session) => (
        <BuddyProposalReview key={session.id} headSnapshotId={session.headSnapshotId} name={session.name} sessionId={session.id} />
      ))}
    </Stack>
  );
}

export function BuddyProposalsSection({ anchorId }: { readonly anchorId: string }): ReactElement {
  return (
    <Section divider={true} heading={PLUGINS_BUDDY_SUBCATEGORY.label} id={anchorId}>
      <QueryBoundary
        resetKeys={[]}
        fallback={<SkeletonRows count={2} shape="line" />}
        renderError={(_error, retry): ReactElement => <QueryErrorState label="your buddy's plugins" onRetry={retry} />}
        reserveKey="config.plugins.buddy"
      >
        <ProposalList />
      </QueryBoundary>
    </Section>
  );
}
