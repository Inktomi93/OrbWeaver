// What the buddy remembers (D362): the memory switch, and every fact the buddy drew from the user's finished sessions,
// newest first. A new fact waits for the user and is never recalled until they keep it; Forget deletes a fact, kept or
// waiting, with no confirm. The switch and the list are the buddy's user's alone, and `buddy.listMemories` is the one
// door that shows a waiting fact.

import type { BuddyMemoryView } from "@orb/contracts/buddy";
import { Badge } from "@orb/ui/badge";
import { Button } from "@orb/ui/button";
import { Card } from "@orb/ui/card";
import { EmptyState } from "@orb/ui/empty-state";
import { Row, Section, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { MutedLine, QueryBoundary, SettingSwitchRow } from "#components";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure, stampWhen, timeLib } from "#lib";
import { openConfigTo } from "#state";
import { useForgetBuddyMemory, useKeepBuddyMemory, useSetBuddyMemoryOn } from "../hooks/use-buddy-mutations.ts";
import {
  DEN_OPEN_SETTINGS,
  MEMORY_EMPTY_DESCRIPTION,
  MEMORY_EMPTY_TITLE,
  MEMORY_ERROR_LABEL,
  MEMORY_FORGET,
  MEMORY_HEADING,
  MEMORY_KEEP,
  MEMORY_KIND_WORDS,
  MEMORY_LIST_NAME,
  MEMORY_OFF_LINE,
  MEMORY_ON_DESCRIPTION,
  MEMORY_ON_LABEL,
  memoryForgetName,
  memoryKeepName,
  memoryStanding,
} from "../lib/buddy-copy.ts";

// A fact waiting for the user lifts off the page like the inbox's waiting proposals; a kept one sits as a plain row.
function MemoryRow({ memory }: { readonly memory: BuddyMemoryView }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const keep = useKeepBuddyMemory({ trpc, invalidation });
  const forget = useForgetBuddyMemory({ trpc, invalidation });
  return (
    <Card role="listitem" frame="soft" {...(memory.kept ? {} : { variant: "soft", tone: "primary" })} data-memory={memory.kept ? "kept" : "pending"}>
      <Stack gap="tight">
        <Row align="start" justify="between" gap="row" wrap={true}>
          <Stack gap="tight" grow={true} minWidth="shrinks">
            <Row gap="field" align="center" wrap={true}>
              <Badge size="sm">{MEMORY_KIND_WORDS[memory.kind]}</Badge>
            </Row>
            <Text>{memory.text}</Text>
          </Stack>
          <Row gap="field" wrap={true}>
            {memory.kept ? null : (
              <Button
                size="sm"
                aria-label={memoryKeepName(memory.text)}
                loading={keep.isPending}
                onClick={(): void => {
                  // useKeepBuddyMemory carries its errorToast.
                  keep.mutateAsync({ memoryId: memory.id }).catch(rethrowUnlessTrpcFailure);
                }}
              >
                {MEMORY_KEEP}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              aria-label={memoryForgetName(memory.text)}
              loading={forget.isPending}
              onClick={(): void => {
                // useForgetBuddyMemory carries its errorToast.
                forget.mutateAsync({ memoryId: memory.id }).catch(rethrowUnlessTrpcFailure);
              }}
            >
              {MEMORY_FORGET}
            </Button>
          </Row>
        </Row>
        <MutedLine>{memoryStanding(memory.kept, memory.useCount, stampWhen(timeLib, memory.lastUsedAt))}</MutedLine>
      </Stack>
    </Card>
  );
}

function MemoryList(): ReactElement {
  const trpc = useTRPC();
  const { data: memories } = useSuspenseQuery(trpc.buddy.listMemories.queryOptions());
  const { data: companion } = useSuspenseQuery(trpc.buddy.companion.queryOptions());
  if (memories.length === 0) {
    // With memory off no fact is coming, so the off line above is the whole story and the empty state promises nothing.
    return <EmptyState title={MEMORY_EMPTY_TITLE} description={companion.memoryOn ? MEMORY_EMPTY_DESCRIPTION : null} action={null} />;
  }
  return (
    <Stack role="list" aria-label={MEMORY_LIST_NAME} gap="block">
      {memories
        .toSorted((a, b) => b.createdAt - a.createdAt)
        .map((memory) => (
          <MemoryRow key={memory.id} memory={memory} />
        ))}
    </Stack>
  );
}

/** The memory switch, as its row in the Familiar settings group. */
export function DenMemorySwitch(): ReactElement {
  const trpc = useTRPC();
  const setOn = useSetBuddyMemoryOn({ trpc, invalidation: useInvalidation() });
  const { data: companion } = useSuspenseQuery(trpc.buddy.companion.queryOptions());
  return (
    <SettingSwitchRow
      label={MEMORY_ON_LABEL}
      description={MEMORY_ON_DESCRIPTION}
      checked={companion.memoryOn}
      disabled={setOn.isPending}
      onChange={(on): void => {
        // useSetBuddyMemoryOn carries its errorToast.
        setOn.mutateAsync({ on }).catch(rethrowUnlessTrpcFailure);
      }}
    />
  );
}

// With memory off the list says so and points at the switch in Settings, rather than drawing a dead list.
function MemoryOff(): ReactElement | null {
  const trpc = useTRPC();
  const { data: companion } = useSuspenseQuery(trpc.buddy.companion.queryOptions());
  return companion.memoryOn ? null : (
    <Row gap="row" align="center" wrap={true}>
      <MutedLine>{MEMORY_OFF_LINE}</MutedLine>
      <Button size="sm" variant="outline" onClick={(): void => openConfigTo("buddy")}>
        {DEN_OPEN_SETTINGS}
      </Button>
    </Row>
  );
}

/** What the familiar remembers, for its Memories tab. */
export function DenMemories(): ReactElement {
  return (
    <Section level={2} kicker={MEMORY_HEADING} data-slot="den-memories">
      <Stack gap="block">
        <QueryBoundary
          resetKeys={[]}
          fallback={<SkeletonRows count={1} shape="line" />}
          renderError={(_error, retry): ReactElement => <QueryErrorState label={MEMORY_ERROR_LABEL} onRetry={retry} />}
        >
          <MemoryOff />
        </QueryBoundary>
        <QueryBoundary
          resetKeys={[]}
          fallback={<SkeletonRows count={3} shape="line" />}
          renderError={(_error, retry): ReactElement => <QueryErrorState label={MEMORY_ERROR_LABEL} onRetry={retry} />}
        >
          <MemoryList />
        </QueryBoundary>
      </Stack>
    </Section>
  );
}
