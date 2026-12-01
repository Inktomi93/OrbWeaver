// Merge a fork's upstream into its session (D365). Offered only on a session that started from a plugin, beside the line
// that names the source. The merge answers in one of three ways, and each is said: the session already holds the newest
// upstream; the merge went through (with the files handed to the buddy, if any); or files changed on both sides, which waits
// for the user's choice per file. A choice applies only to the upstream the user saw, so a merge the server calls stale
// refuses with its own reason and the user merges again to see the conflicts as they are now.

import { BUDDY_MERGE_CHOICES } from "@orb/contracts/buddy";
import type { BuddyBranchId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { DiffView } from "@orb/ui/diff";
import { Row, Stack } from "@orb/ui/layout";
import { RadioGroupPicker, RadioGroupPickerItem } from "@orb/ui/radio-group";
import { Heading, Text } from "@orb/ui/text";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import { useId, useState } from "react";
import { DismissDialog, FormDialogPopup, FormDialogRoot, MutedLine } from "#components";
import type { Trpc } from "#data";
import { useInvalidation, useTRPC } from "#data";
import { DIALOG_VERBS, rethrowUnlessTrpcFailure } from "#lib";
import { useMergeBuddyUpstream } from "../hooks/use-fork-mutations.ts";
import {
  DEN_MERGE_ACTION,
  denForkedFrom,
  denMergeCurrent,
  denMergeMerged,
  MERGE_BINARY_LINE,
  MERGE_CHOICE_WORDS,
  MERGE_CONFLICTS_DESCRIPTION,
  MERGE_CONFLICTS_TITLE,
  MERGE_CURRENT_TITLE,
  MERGE_HANDED_HEADING,
  MERGE_INSTALL_ROUTE,
  MERGE_MERGED_TITLE,
  MERGE_SUBMIT,
  MERGE_THEIRS_HEADING,
  MERGE_YOURS_HEADING,
  mergeFileGroupName,
} from "../lib/fork-copy.ts";

type Merge = inferOutput<Trpc["buddy"]["mergeUpstream"]>;
type Conflicts = Extract<Merge, { readonly kind: "conflicts" }>;
type BuddyFork = NonNullable<inferOutput<Trpc["buddy"]["listSessions"]>[number]["fork"]>;
type Choice = (typeof BUDDY_MERGE_CHOICES)[number];

function isChoice(value: unknown): value is Choice {
  return BUDDY_MERGE_CHOICES.some((choice) => choice === value);
}

// One conflicted file's three ways out, all starting on keeping the user's own copy.
function ConflictFile({
  file,
  choice,
  onChoice,
}: {
  readonly file: Conflicts["conflicts"][number];
  readonly choice: Choice;
  readonly onChoice: (choice: Choice) => void;
}): ReactElement {
  const ids = useId();
  const { path } = file;
  return (
    <Stack gap="tight">
      <Heading level={3} voice="kicker">
        {path}
      </Heading>
      {file.binary ? (
        <MutedLine>{MERGE_BINARY_LINE}</MutedLine>
      ) : (
        // Each side against the version both came from, so the user reads what each of them changed.
        <Stack gap="tight">
          <Text voice="label">{MERGE_YOURS_HEADING}</Text>
          <DiffView before={file.base ?? ""} after={file.ours ?? ""} mode="lines" />
          <Text voice="label">{MERGE_THEIRS_HEADING}</Text>
          <DiffView before={file.base ?? ""} after={file.theirs ?? ""} mode="lines" />
        </Stack>
      )}
      <RadioGroupPicker
        aria-label={mergeFileGroupName(path)}
        value={choice}
        onValueChange={(value): void => {
          if (isChoice(value)) {
            onChoice(value);
          }
        }}
      >
        {BUDDY_MERGE_CHOICES.map((id) => (
          <RadioGroupPickerItem
            key={id}
            value={id}
            idPrefix={`${ids}-${id}`}
            label={MERGE_CHOICE_WORDS[id].label}
            description={MERGE_CHOICE_WORDS[id].description}
            shape="none"
            // An image cannot carry conflict markers, so it is kept or taken whole.
            disabled={file.binary && id === "hand-to-buddy"}
          />
        ))}
      </RadioGroupPicker>
    </Stack>
  );
}

function ConflictsPopup({
  sessionId,
  conflicts,
  settle,
}: {
  readonly sessionId: BuddyBranchId;
  readonly conflicts: Conflicts;
  readonly settle: (merge: Merge) => void;
}): ReactElement {
  const trpc = useTRPC();
  const merge = useMergeBuddyUpstream({ trpc, invalidation: useInvalidation() });
  const [chosen, setChosen] = useState<ReadonlyMap<string, Choice>>(new Map());
  const choiceOf = (path: string): Choice => chosen.get(path) ?? "keep-theirs";
  return (
    <FormDialogPopup
      title={MERGE_CONFLICTS_TITLE}
      description={MERGE_CONFLICTS_DESCRIPTION}
      submit={{
        label: MERGE_SUBMIT,
        loading: merge.isPending,
        onSubmit: (): void => {
          // useMergeBuddyUpstream carries its errorToast.
          merge
            .mutateAsync({
              sessionId,
              resolutions: {
                upstream: { version: conflicts.toVersion, digest: conflicts.digest },
                choices: conflicts.conflicts.map(({ path }) => ({ path, choice: choiceOf(path) })),
              },
            })
            .then(settle)
            .catch(rethrowUnlessTrpcFailure);
        },
      }}
    >
      <Stack gap="block">
        {conflicts.conflicts.map((file) => (
          <ConflictFile
            key={file.path}
            file={file}
            choice={choiceOf(file.path)}
            onChoice={(choice): void => setChosen(new Map(chosen).set(file.path, choice))}
          />
        ))}
      </Stack>
    </FormDialogPopup>
  );
}

function Settled({
  merge,
  fork,
  close,
}: {
  readonly merge: Exclude<Merge, { readonly kind: "conflicts" }>;
  readonly fork: BuddyFork;
  readonly close: () => void;
}): ReactElement {
  const current = merge.kind === "current";
  return (
    <DismissDialog
      open={true}
      onOpenChange={(open): void => {
        if (!open) {
          close();
        }
      }}
      title={current ? MERGE_CURRENT_TITLE : MERGE_MERGED_TITLE}
      dismissLabel={DIALOG_VERBS.done}
      dismissPrimary={true}
    >
      <Stack gap="field">
        <Text role="status">
          {current ? denMergeCurrent(fork.sourceName, merge.version) : denMergeMerged(fork.sourceName, merge.fromVersion, merge.toVersion)}
        </Text>
        {merge.kind === "merged" && merge.handedToBuddy.length > 0 ? (
          <Stack gap="tight">
            <Heading level={3} voice="kicker">
              {MERGE_HANDED_HEADING}
            </Heading>
            {merge.handedToBuddy.map((path) => (
              <Text key={path} voice="datumMono">
                {path}
              </Text>
            ))}
          </Stack>
        ) : null}
        {merge.kind === "merged" ? <Text voice="gloss">{MERGE_INSTALL_ROUTE}</Text> : null}
      </Stack>
    </DismissDialog>
  );
}

// The dialog of one answer: the conflicts wait on the user's choices, and every other answer is said and dismissed.
function MergeResult({
  result,
  sessionId,
  fork,
  settle,
  close,
}: {
  readonly result: Merge;
  readonly sessionId: BuddyBranchId;
  readonly fork: BuddyFork;
  readonly settle: (merge: Merge) => void;
  readonly close: () => void;
}): ReactElement {
  if (result.kind === "conflicts") {
    return (
      <FormDialogRoot
        open={true}
        onOpenChange={(open): void => {
          if (!open) {
            close();
          }
        }}
      >
        <ConflictsPopup sessionId={sessionId} conflicts={result} settle={settle} />
      </FormDialogRoot>
    );
  }
  return <Settled merge={result} fork={fork} close={close} />;
}

export interface DenMergeProps {
  readonly sessionId: BuddyBranchId;
  readonly fork: BuddyFork;
}

export function DenMerge({ sessionId, fork }: DenMergeProps): ReactElement {
  const trpc = useTRPC();
  const merge = useMergeBuddyUpstream({ trpc, invalidation: useInvalidation() });
  const [result, setResult] = useState<Merge | null>(null);
  const close = (): void => setResult(null);
  return (
    <Row gap="field" align="center" wrap={true}>
      <Text voice="gloss" ink="muted">
        {denForkedFrom(fork.sourceName, fork.version)}
      </Text>
      <Button
        type="button"
        variant="outline"
        size="sm"
        loading={merge.isPending}
        onClick={(): void => {
          // useMergeBuddyUpstream carries its errorToast.
          merge.mutateAsync({ sessionId }).then(setResult).catch(rethrowUnlessTrpcFailure);
        }}
      >
        {DEN_MERGE_ACTION}
      </Button>
      {result === null ? null : <MergeResult result={result} sessionId={sessionId} fork={fork} settle={setResult} close={close} />}
    </Row>
  );
}
