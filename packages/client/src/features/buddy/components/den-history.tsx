// A familiar's session read as a git log (D365): its versions newest first, each opening to the files it changed as a line
// diff against the version before it, with a Restore under the diff that returns the files to that version as a new one on
// top, so the log only ever grows. The newest version has nothing to restore, so it offers none. The log is paged by the
// server, and the older versions are asked for, never fetched ahead.

import type { BuddyBranchId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { DiffView } from "@orb/ui/diff";
import { Row, Section, Stack } from "@orb/ui/layout";
import type { ListRowExpand } from "@orb/ui/list-row";
import { ListRow } from "@orb/ui/list-row";
import { Heading } from "@orb/ui/text";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { useState } from "react";
import { DestructiveAction, MutedLine, QueryBoundary } from "#components";
import type { Trpc } from "#data";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { stampWhen, surfaceDeferredFailure, timeLib } from "#lib";
import { useHistoryCollection } from "../hooks/use-history-collection.ts";
import { useRestoreBuddySnapshot } from "../hooks/use-history-mutations.ts";
import {
  HISTORY_BINARY_LINE,
  HISTORY_DIFF_EMPTY,
  HISTORY_DIFF_ERROR_LABEL,
  HISTORY_ERROR_LABEL,
  HISTORY_HEADING,
  HISTORY_LIST_NAME,
  HISTORY_LOAD_MORE,
  HISTORY_OLDER_ERROR_LABEL,
  HISTORY_RESTORE,
  HISTORY_RESTORE_DESCRIPTION,
  HISTORY_RESTORE_TITLE,
  historyEntryLine,
  historyRestoreName,
} from "../lib/history-copy.ts";

type Entry = inferOutput<Trpc["buddy"]["sessionHistory"]>["entries"][number];

// The restore confirm's own alert line states a refusal, such as a build still running, so no toast repeats it.
const RESTORE_FAILURE_SURFACE = "the restore confirm's alert line";

function SnapshotDiff({ sessionId, entry }: { readonly sessionId: BuddyBranchId; readonly entry: Entry }): ReactElement {
  const trpc = useTRPC();
  const { data: files } = useSuspenseQuery(trpc.buddy.snapshotDiff.queryOptions({ sessionId, snapshotId: entry.id }));
  if (files.length === 0) {
    return <MutedLine>{HISTORY_DIFF_EMPTY}</MutedLine>;
  }
  return (
    <Stack gap="block">
      {files.map((file) => (
        <Stack key={file.path} gap="tight">
          <Heading level={3} voice="code">
            {file.path}
          </Heading>
          {file.binary ? <MutedLine>{HISTORY_BINARY_LINE}</MutedLine> : <DiffView before={file.base ?? ""} after={file.head ?? ""} mode="lines" />}
        </Stack>
      ))}
    </Stack>
  );
}

function RestoreAction({ sessionId, entry }: { readonly sessionId: BuddyBranchId; readonly entry: Entry }): ReactElement {
  const trpc = useTRPC();
  const restore = useRestoreBuddySnapshot({ trpc, invalidation: useInvalidation(), failureShownInline: RESTORE_FAILURE_SURFACE });
  return (
    <DestructiveAction
      confirm={{
        title: HISTORY_RESTORE_TITLE,
        description: HISTORY_RESTORE_DESCRIPTION,
        confirmLabel: HISTORY_RESTORE,
        confirmTone: "primary",
      }}
      confirmLoading={restore.isPending}
      onConfirm={(): Promise<void> => restore.mutateAsync({ sessionId, snapshotId: entry.id }).then((): void => undefined)}
      trigger={
        <Button type="button" variant="outline" size="sm" aria-label={historyRestoreName(entry.message)}>
          {HISTORY_RESTORE}
        </Button>
      }
    />
  );
}

function EntryRow({
  sessionId,
  entry,
  newest,
  open,
  onOpenChange,
}: {
  readonly sessionId: BuddyBranchId;
  readonly entry: Entry;
  readonly newest: boolean;
  readonly open: boolean;
  readonly onOpenChange: ListRowExpand["onOpenChange"];
}): ReactElement {
  return (
    <Stack role="listitem">
      <ListRow
        title={entry.message}
        subtitle={historyEntryLine(entry)}
        meta={stampWhen(timeLib, entry.createdAt)}
        expand={{
          open,
          onOpenChange,
          panel: open ? (
            <Stack gap="block">
              <QueryBoundary
                resetKeys={[entry.id]}
                fallback={<SkeletonRows count={2} shape="line" />}
                renderError={(_error, retry): ReactElement => <QueryErrorState label={HISTORY_DIFF_ERROR_LABEL} onRetry={retry} />}
              >
                <SnapshotDiff sessionId={sessionId} entry={entry} />
              </QueryBoundary>
              {newest ? null : (
                <Row>
                  <RestoreAction sessionId={sessionId} entry={entry} />
                </Row>
              )}
            </Stack>
          ) : null,
        }}
      />
    </Stack>
  );
}

function HistoryLog({ sessionId }: { readonly sessionId: BuddyBranchId }): ReactElement {
  const trpc = useTRPC();
  const [openId, setOpenId] = useState<Entry["id"] | null>(null);
  const history = useHistoryCollection({ trpc }, { sessionId });
  // A failed press is the surface's `loadMoreFailed`, so the promise itself never rejects.
  const loadOlder = (): void => {
    history.loadMore().catch(surfaceDeferredFailure);
  };
  if (history.isPending) {
    return <SkeletonRows count={4} shape="line" />;
  }
  if (history.error !== null && history.items.length === 0) {
    return <QueryErrorState label={HISTORY_ERROR_LABEL} onRetry={history.refetch} />;
  }
  return (
    <Stack gap="block">
      <Stack role="list" aria-label={HISTORY_LIST_NAME} gap="tight">
        {history.items.map((entry, index) => (
          <EntryRow
            key={entry.id}
            sessionId={sessionId}
            entry={entry}
            newest={index === 0}
            open={openId === entry.id}
            onOpenChange={(open): void => setOpenId(open ? entry.id : null)}
          />
        ))}
      </Stack>
      {history.loadMoreFailed ? <QueryErrorState label={HISTORY_OLDER_ERROR_LABEL} onRetry={loadOlder} /> : null}
      {history.hasNextPage ? (
        <Row justify="center">
          <Button type="button" variant="outline" size="sm" loading={history.isFetchingNextPage} onClick={loadOlder}>
            {HISTORY_LOAD_MORE}
          </Button>
        </Row>
      ) : null}
    </Stack>
  );
}

export interface DenHistoryProps {
  readonly sessionId: BuddyBranchId;
}

export function DenHistory({ sessionId }: DenHistoryProps): ReactElement {
  return (
    <Section level={2} kicker={HISTORY_HEADING} data-slot="den-history">
      <HistoryLog sessionId={sessionId} />
    </Section>
  );
}
