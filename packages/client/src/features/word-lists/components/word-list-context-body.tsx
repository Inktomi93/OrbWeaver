// The Word lists member's CONTEXT: what happens to this list. First the presets that name it, so a rename or a delete is
// never a surprise; then what the Chat connection does with its phrases, led by counts, each count with a door that
// filters the phrase list to it. A row's own line appears only where it differs from the rest, so no reason lives in a
// tooltip or a colour.

import type { WordListView, WordRoute } from "@orb/contracts/word-lists";
import { WORD_ROUTES } from "@orb/contracts/word-lists";
import type { WordListId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { EmptyState } from "@orb/ui/empty-state";
import { ExternalLink, Icon, Type } from "@orb/ui/icons";
import { Row, Section, Stack } from "@orb/ui/layout";
import { Skeleton } from "@orb/ui/skeleton";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { ContextTabBody, MutedLine } from "#components";
import type { WordListStatus } from "#data";
import { listEntries, useSuspenseQuery, useTRPC, useWordStatus } from "#data";
import {
  CHAT_ROLE_DOOR,
  MODEL_ROLES_OPEN_NAME,
  WORD_NAME_RULE,
  WORD_NO_CHAT_CONNECTION,
  WORD_ROUTE_WORDS,
  WORD_SHOW_ROUTE_NAME,
  WORD_STATUS_GLOSS,
  WORD_STATUS_PENDING_KICKER,
} from "#lib";
import { filterWordListToRoute, openConfigTo } from "#state";
import { WordListUsedBy } from "./word-list-usage.tsx";

export function WordListContextBody({ memberId }: { readonly memberId: string }): ReactElement {
  const trpc = useTRPC();
  const { data: lists } = useSuspenseQuery(trpc.wordLists.list.queryOptions());
  const summary = lists.find((row) => row.id === memberId);
  if (summary === undefined) {
    return (
      <ContextTabBody>
        <EmptyState
          action={null}
          description="This list was deleted. Pick another from the list."
          icon={<Icon icon={Type} size="lg" />}
          title="List not found"
        />
      </ContextTabBody>
    );
  }
  return <WordListContextPanel id={summary.id} />;
}

function WordListContextPanel({ id }: { readonly id: WordListId }): ReactElement {
  const trpc = useTRPC();
  const { data: list } = useSuspenseQuery(trpc.wordLists.get.queryOptions({ id }));
  const { data: usage } = useSuspenseQuery(trpc.wordLists.usage.queryOptions({ id }));
  const usedAsSlop = usage.presets.some((use) => use.uses.includes("slop"));
  return (
    <ContextTabBody data-slot="word-list-context-body">
      <WordListUsedBy presets={usage.presets} />
      <WordListConnectionStatus list={list} usedAsSlop={usedAsSlop} />
    </ContextTabBody>
  );
}

function WordListConnectionStatus({ list, usedAsSlop }: { readonly list: WordListView; readonly usedAsSlop: boolean }): ReactElement {
  const status = useWordStatus(listEntries(list));
  switch (status.state) {
    case "pending":
      return (
        <Section kicker={WORD_STATUS_PENDING_KICKER}>
          <Skeleton />
        </Section>
      );
    case "failed":
      return (
        <Section kicker={WORD_STATUS_PENDING_KICKER}>
          <Row align="center" gap="field" wrap={true}>
            <Text>Couldn't ask the Chat connection about this list.</Text>
            <Button onClick={status.retry} size="sm" variant="outline">
              Retry
            </Button>
          </Row>
        </Section>
      );
    case "ready":
      return <ConnectionStatusBody list={list} status={status} usedAsSlop={usedAsSlop} />;
    default:
      return status satisfies never;
  }
}

function ConnectionStatusBody({
  list,
  status,
  usedAsSlop,
}: {
  readonly list: WordListView;
  readonly status: WordListStatus;
  readonly usedAsSlop: boolean;
}): ReactElement {
  if (status.connection === null) {
    return (
      <Section kicker={WORD_STATUS_PENDING_KICKER}>
        <Row align="center" gap="field" wrap={true}>
          <Text>{WORD_NO_CHAT_CONNECTION}</Text>
          <Button onClick={(): void => openConfigTo(CHAT_ROLE_DOOR.group, CHAT_ROLE_DOOR.sub, CHAT_ROLE_DOOR.setting)} size="sm" variant="ghost">
            {MODEL_ROLES_OPEN_NAME}
            <Icon icon={ExternalLink} size="xs" />
          </Button>
        </Row>
      </Section>
    );
  }
  const counted = WORD_ROUTES.flatMap((route) => {
    const count = status.counts.get(route);
    return count === undefined ? [] : [{ route, count }];
  });
  return (
    <Section data-slot="word-list-connection-status" kicker={`On ${status.connection}`}>
      <Stack gap="field">
        <Text ink="muted" voice="gloss">
          {WORD_STATUS_GLOSS}
        </Text>
        {list.entries.length === 0 ? (
          <MutedLine>No phrases to ask about yet.</MutedLine>
        ) : (
          <Stack gap="tight">
            {counted.map(({ route, count }) => (
              <RouteCount count={count} key={route} listId={list.id} route={route} sole={counted.length === 1} />
            ))}
          </Stack>
        )}
        {status.metered ? null : <Text voice="gloss">{WORD_NAME_RULE}</Text>}
        {status.antislop && usedAsSlop ? (
          <Text voice="gloss">{`Your antislop proxy uses its own list named ${list.name} as a slop list. The phrases here are not sent to it.`}</Text>
        ) : null}
      </Stack>
    </Section>
  );
}

/** One route's count, worded by the one vocabulary, with a door that filters the phrase list to it. A list whose phrases
 *  all take one route needs no filter. */
function RouteCount({
  route,
  count,
  listId,
  sole,
}: {
  readonly route: WordRoute;
  readonly count: number;
  readonly listId: WordListId;
  readonly sole: boolean;
}): ReactElement {
  const words = WORD_ROUTE_WORDS[route];
  return (
    <Row align="center" gap="field" justify="between" wrap={true}>
      <Text>{`${String(count)} ${words.count}`}</Text>
      {sole ? null : (
        <Button onClick={(): void => filterWordListToRoute(listId, route)} size="sm" variant="ghost">
          {`${WORD_SHOW_ROUTE_NAME} ${String(count)}`}
        </Button>
      )}
    </Row>
  );
}
