// The Analytics CONTEXT "Personas" tab — which of your personas you play as. Reads `personaUsage`
// (a live per-persona GROUP BY: chats, messages, tokens, last-used) rendered as a ranked message-count
// bar-list + per-persona detail rows. Read-only analytics.
//
// THE SCOPED TAB (side-eye rail-analytics 2026-08-19 P1b). `personaUsage` is a live canon GROUP BY, not a
// rollup read, so unlike Models and Time it CAN honour the CONTEXT band's drilled face: the drilled
// character narrows the chat set, and the tab's numbers become that character's. §4.2 CONTEXT-follows-
// CONTENT is the law here — labelling would have been the fallback for a verb that can't scope, and this
// one can. Ownership is unchanged either way (`personas.owner_id`), so the id is a projection filter.

import { BarList } from "@orb/ui/bar-list";
import { Section, Stack } from "@orb/ui/layout";
import { ListRow } from "@orb/ui/list-row";
import { shownValue, Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { ContextTabBody, MutedLine, QueryBoundary } from "#components";
import { QueryErrorState, SkeletonRows, useSuspenseQueries, useTRPC } from "#data";
import { personaRowQualifiers, stampWhen, testId, timeLib } from "#lib";
import { useSelectedAnalyticsCharacterId } from "#state";
import { ANALYTICS_PERSONAS_NAME } from "../lib/analytics-names.ts";
import { formatAccountingLabel, formatCompact, formatCompactNoun, formatTokens, personaBarItems } from "../lib/analytics-view-model.ts";

export function AnalyticsPersonasTab(): ReactElement {
  // The drilled character keys the read, so the boundary resets when the drill changes.
  const drilled = useSelectedAnalyticsCharacterId();
  return (
    // ContextBracket owns the stable viewport; the reservation measures content without trapping scroll chaining.
    <ContextTabBody>
      <Stack className="relative" minHeight="shrinks" data-testid={testId("analyticsPersonasTab")}>
        <QueryBoundary
          resetKeys={[drilled]}
          fallback={<SkeletonRows count={3} shape="datum" />}
          renderError={(_error, retry): ReactElement => <QueryErrorState label="persona usage" onRetry={retry} />}
          reserveKey="analytics.personas"
        >
          <PersonasBody />
        </QueryBoundary>
      </Stack>
    </ContextTabBody>
  );
}

function PersonasBody(): ReactElement {
  const trpc = useTRPC();
  const drilled = useSelectedAnalyticsCharacterId();
  const [{ data: personas }, { data: library }] = useSuspenseQueries({
    queries: [trpc.stats.personaUsage.queryOptions(drilled === null ? {} : { characterId: drilled }), trpc.persona.list.queryOptions()],
  });
  // Over the whole persona list, so a persona whose twin was never played still reads apart from it, as it does in Settings.
  const qualifiers = personaRowQualifiers(library, timeLib.formatRelative, timeLib.formatDateTime);

  return (
    <Stack gap="section">
      {/* The tab states which question it answered — the same duty the two unscopable tabs discharge with
          a library notice, discharged here by naming the narrower scope it actually applied. */}
      <Text voice="gloss" role="note" data-slot="analytics-scope">
        {drilled === null ? "Across every chat in your library." : "Only the chats with the character you opened."}
      </Text>

      <Section level={2} heading="Messages by persona">
        <BarList items={personaBarItems(personas, qualifiers)} label="Messages by persona" valueFormatter={formatCompact} />
      </Section>

      <Section level={2} heading="Breakdown">
        {personas.length === 0 ? (
          <MutedLine>You haven't played as any persona yet.</MutedLine>
        ) : (
          /* `role="list"` needs `listitem` CHILDREN or every row is generic to AT and the list announces
             empty (side-eye ANALYTICS 2026-08-19, P2c). The wrapper carries the role, never the ListRow. */
          <Stack aria-label={ANALYTICS_PERSONAS_NAME} gap="row" role="list">
            {personas.map((persona, index) => {
              const qualifier = qualifiers.get(persona.personaId);
              return (
                <Stack aria-posinset={index + 1} aria-setsize={personas.length} gap="field" key={persona.personaId} role="listitem">
                  <ListRow
                    title={persona.name}
                    {...(qualifier === undefined ? {} : { titleQualifier: qualifier })}
                    subtitle={`${formatCompactNoun(persona.chatCount, "chat", "chats")} · ${formatCompactNoun(persona.messageCount, "message", "messages")}${persona.lastUsedAt === null ? "" : ` · last used ${stampWhen(timeLib, persona.lastUsedAt)}`}`}
                    actions={
                      <Text voice="datumMono" whitespace="nowrap">
                        {shownValue(formatTokens(persona.tokensOut, persona.tokensOutProvenance))}
                      </Text>
                    }
                  />
                  <Text voice="gloss">Aggregate only · {formatAccountingLabel("Output tokens", persona.tokensOut, persona.tokensOutProvenance)}</Text>
                </Stack>
              );
            })}
          </Stack>
        )}
      </Section>
    </Stack>
  );
}
