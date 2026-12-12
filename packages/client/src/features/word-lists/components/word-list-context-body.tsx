// The Word lists member's CONTEXT. The Applies tab answers what happens to this list: first the presets that name it, so a
// rename or a delete is never a surprise; then what the Chat connection does with its phrases, led by counts, each count with
// a door that filters the phrase list to it. The unused count says why under each reason it holds, so a reason every phrase
// shares is still said once here; a row's own line appears only where it differs from the rest. No reason lives in a tooltip
// or a colour. The heading names the connection as the Connections list does. The About tab says what the list is: its
// description, the phrases that can wreck replies, and a shipped list's source.

import type { WordListSource, WordListView, WordRoute } from "@orb/contracts/word-lists";
import { WORD_ROUTES } from "@orb/contracts/word-lists";
import type { WordListId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { CopyButton } from "@orb/ui/copy-button";
import { EmptyState } from "@orb/ui/empty-state";
import { ExternalLink, Icon, Type } from "@orb/ui/icons";
import { InlineAction } from "@orb/ui/inline-action";
import { BulletList, Row, Section, Stack } from "@orb/ui/layout";
import { Skeleton } from "@orb/ui/skeleton";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { ContextTabBody, MutedLine } from "#components";
import type { WordListStatus } from "#data";
import { listEntries, useSuspenseQuery, useTRPC, useWordStatus } from "#data";
import {
  CHAT_ROLE_DOOR,
  connectionSummary,
  isNativeCut,
  MODEL_ROLES_OPEN_NAME,
  NATIVE_CUT_TOOLS_LINE,
  riskyEntriesOf,
  WORD_NAME_RULE,
  WORD_NO_CHAT_CONNECTION,
  WORD_ROUTE_WORDS,
  WORD_SHOW_ROUTE_NAME,
  WORD_SOURCE_KICKER,
  WORD_SOURCE_URL_FIELD_NAME,
  WORD_STATUS_GLOSS,
  WORD_STATUS_PENDING_KICKER,
  wordLicenceLine,
  wordRiskHeading,
  wordRiskLine,
  wordSourceLine,
  wordUnusedLine,
} from "#lib";
import { filterWordListToRoute, openConfigTo } from "#state";
import { openableSourceHref } from "../lib/word-source-href.ts";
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

/** The About tab's list-specific part: what the list is for, what in it can wreck replies, and where a shipped list came
 *  from. */
export function WordListAboutBody({ memberId }: { readonly memberId: string }): ReactElement | null {
  const trpc = useTRPC();
  const { data: lists } = useSuspenseQuery(trpc.wordLists.list.queryOptions());
  const summary = lists.find((row) => row.id === memberId);
  return summary === undefined ? null : <WordListAboutPanel id={summary.id} />;
}

function WordListAboutPanel({ id }: { readonly id: WordListId }): ReactElement {
  const trpc = useTRPC();
  const { data: list } = useSuspenseQuery(trpc.wordLists.get.queryOptions({ id }));
  return (
    <Stack data-slot="word-list-about-body" gap="field">
      {list.description === null ? null : <Text data-slot="word-list-description">{list.description}</Text>}
      <WordListRisks list={list} />
      {list.source === null ? null : <WordListSourceSection source={list.source} />}
    </Stack>
  );
}

/** The list's entries that can wreck replies at its effect, each with why. A warning, never a block; nothing when none. */
function WordListRisks({ list }: { readonly list: WordListView }): ReactElement | null {
  const risky = riskyEntriesOf(list.entries, list.effect);
  if (risky.length === 0) {
    return null;
  }
  return (
    <Section data-slot="word-list-risks" kicker={wordRiskHeading(risky.length)}>
      <BulletList>
        {risky.map(({ phrase, risk }) => (
          <li key={phrase}>
            <Text as="span" voice="label">{`“${phrase}”`}</Text> <Text as="span">{wordRiskLine(risk, list.effect)}</Text>
          </li>
        ))}
      </BulletList>
    </Section>
  );
}

// The address opens in a new tab with no referrer, as the framed-link confirm opens a link.
function openSource(href: string): void {
  window.open(href, "_blank", "noreferrer");
}

/** A shipped list names the work it came from and its licence, so its terms travel with it. */
function WordListSourceSection({ source }: { readonly source: WordListSource }): ReactElement {
  const href = openableSourceHref(source.url);
  return (
    <Section data-slot="word-list-source" kicker={WORD_SOURCE_KICKER}>
      <Stack gap="tight">
        <Text>{wordSourceLine(source)}</Text>
        <Text>{wordLicenceLine(source.licence)}</Text>
        <CopyButton fieldName={WORD_SOURCE_URL_FIELD_NAME} quiet={true} text={source.url} variant="ghost" what={WORD_SOURCE_URL_FIELD_NAME}>
          {href === null ? (
            <Text ink="muted" voice="code" wrap="anywhere">
              {source.url}
            </Text>
          ) : (
            <InlineAction onClick={(): void => openSource(href)} step="label" type="button" variant="link" whitespace="normal">
              {source.url}
            </InlineAction>
          )}
        </CopyButton>
      </Stack>
    </Section>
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
    <Section data-slot="word-list-connection-status" kicker={`On ${connectionSummary(status.connection)}`}>
      <Stack gap="field">
        <Text ink="muted" voice="gloss">
          {WORD_STATUS_GLOSS}
        </Text>
        {list.entries.length === 0 ? (
          <MutedLine>No phrases to ask about yet.</MutedLine>
        ) : (
          <Stack gap="tight">
            {counted.map(({ route, count }) => (
              <RouteCount count={count} key={route} listId={list.id} route={route} sole={counted.length === 1} unusedReasons={status.unusedReasons} />
            ))}
          </Stack>
        )}
        {status.metered ? null : <Text voice="gloss">{WORD_NAME_RULE}</Text>}
        {counted.some(({ route }) => isNativeCut(route)) ? <Text voice="gloss">{NATIVE_CUT_TOOLS_LINE}</Text> : null}
        {status.antislop && usedAsSlop ? (
          <Text voice="gloss">{`Your antislop proxy uses its own list named ${list.name} as a slop list. The phrases here are not sent to it.`}</Text>
        ) : null}
      </Stack>
    </Section>
  );
}

/** One route's count, worded by the one vocabulary, with a door that filters the phrase list to it. A list whose phrases
 *  all take one route needs no filter. The unused count is told per reason, each with its sentence. */
function RouteCount({
  route,
  count,
  listId,
  sole,
  unusedReasons,
}: {
  readonly route: WordRoute;
  readonly count: number;
  readonly listId: WordListId;
  readonly sole: boolean;
  readonly unusedReasons: WordListStatus["unusedReasons"];
}): ReactElement {
  const words = WORD_ROUTE_WORDS[route];
  const reasons = route === "unused" ? [...unusedReasons] : [];
  const told = reasons.reduce((sum, [, held]) => sum + held, 0);
  return (
    <Row align="center" gap="field" justify="between" wrap={true}>
      {reasons.length === 0 ? (
        <Text>{`${String(count)} ${words.count}`}</Text>
      ) : (
        <Stack gap="tight">
          {reasons.map(([reason, held]) => (
            <Text key={reason}>{wordUnusedLine(held, reason)}</Text>
          ))}
          {count > told ? <Text>{`${String(count - told)} ${words.count}`}</Text> : null}
        </Stack>
      )}
      {sole ? null : (
        <Button onClick={(): void => filterWordListToRoute(listId, route)} size="sm" variant="ghost">
          {`${WORD_SHOW_ROUTE_NAME} ${String(count)}`}
        </Button>
      )}
    </Row>
  );
}
