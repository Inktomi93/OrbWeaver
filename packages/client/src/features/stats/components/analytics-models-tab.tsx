// The Analytics CONTEXT "Models" tab — per-model economics. Reads `byModel` (the model_stats rollup:
// generations, tokens, cost, character reach) rendered as a ranked bar-list + per-model detail rows,
// and owner-scoped `latency` (on-read TTFT/gen percentiles across all models). Read-only analytics.
//
// SCOPE HONESTY (side-eye rail-analytics 2026-08-19 P1b). `model_stats` is owner+model grain — it has no
// character axis — so this tab CANNOT narrow to the leaderboard-drilled character the way the CONTEXT
// band's face implies. It therefore SAYS SO, unmissably, whenever a character is drilled, instead of
// printing library numbers as if they were that character's.
//
// The latency quartet is the one block that could scope (`latency` has a character arm) and it is ALSO
// the block CONTENT already renders for the drilled character — two different values for one metric,
// on screen at the same time. So it renders only in the UNDRILLED state; drilled, CONTENT owns it.

import type { ModelStatRow } from "@orb/contracts/stats";
import { modelDisplayName } from "@orb/kit/model-name";
import { BarList } from "@orb/ui/bar-list";
import { Row, Section, Stack } from "@orb/ui/layout";
import { ListRow } from "@orb/ui/list-row";
import { StatFigure } from "@orb/ui/stat-figure";
import { shownValue, Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { ContextTabBody, MutedLine, QueryBoundary } from "#components";
import { QueryErrorState, SkeletonRows, useSuspenseQuery, useTRPC } from "#data";
import { stampWhen, testId, timeLib } from "#lib";
import { useSelectedAnalyticsCharacterId } from "#state";
import {
  ANALYTICS_EMBEDDING_CALLS_HEADING,
  ANALYTICS_EMBEDDING_CALLS_NAME,
  ANALYTICS_EMBEDDING_CALLS_READ_LABEL,
  ANALYTICS_GENERATIONS_BY_MODEL_NAME,
  ANALYTICS_GENERATIONS_HEADING,
  ANALYTICS_MODELS_NAME,
  ANALYTICS_MODELS_SCOPE_REASON,
  ANALYTICS_REPLY_SPEED_HEADING,
} from "../lib/analytics-names.ts";
import {
  byModelBarItems,
  embeddingCallOutcome,
  embeddingCallSubtitle,
  embeddingCallTokenSplit,
  formatAccountingLabel,
  formatCompact,
  formatCompactNoun,
  formatCost,
  formatCostLabel,
  formatMs,
  formatThroughput,
  formatTokens,
  LATENCY_LABELS,
  throughputProvenance,
  UNRECORDED_NOTE,
} from "../lib/analytics-view-model.ts";
import { AccountingCoverageNotice } from "./accounting-coverage-notice.tsx";
import { LibraryScopeNotice } from "./library-scope-notice.tsx";

const EMBEDDING_CALLS_LIMIT = 25;
const NO_OUTCOME = "none";

export function AnalyticsModelsTab(): ReactElement {
  return (
    // ContextBracket owns the stable viewport; the reservation measures content without trapping scroll chaining.
    <ContextTabBody>
      <Stack className="relative" minHeight="shrinks" data-testid={testId("analyticsModelsTab")}>
        <QueryBoundary
          resetKeys={[]}
          fallback={<SkeletonRows count={3} shape="datum" />}
          renderError={(_error, retry): ReactElement => <QueryErrorState label="model stats" onRetry={retry} />}
          reserveKey="analytics.models"
        >
          <ModelsBody />
        </QueryBoundary>
      </Stack>
    </ContextTabBody>
  );
}

function ModelsBody(): ReactElement {
  const trpc = useTRPC();
  const drilled = useSelectedAnalyticsCharacterId();
  const { data: models } = useSuspenseQuery(trpc.stats.byModel.queryOptions());

  return (
    <Stack gap="section">
      <LibraryScopeNotice reason={ANALYTICS_MODELS_SCOPE_REASON} />
      <AccountingCoverageNotice />

      {drilled === null ? <OwnerLatency /> : null}

      <Section level={2} heading={ANALYTICS_GENERATIONS_HEADING}>
        <BarList items={byModelBarItems(models)} label={ANALYTICS_GENERATIONS_BY_MODEL_NAME} truncation="middle" valueFormatter={formatCompact} />
      </Section>

      <Section level={2} heading="Breakdown">
        {models.length === 0 ? (
          <MutedLine>No model usage recorded yet.</MutedLine>
        ) : (
          /* `role="list"` needs `listitem` CHILDREN or every row is generic to AT and the list announces
             empty (side-eye ANALYTICS 2026-08-19, P2c — 50 rows, none of them a list item). The wrapper
             carries the role, never the ListRow, and posinset/setsize is the collection-rows spelling. */
          <Stack aria-label={ANALYTICS_MODELS_NAME} gap="row" role="list">
            {models.map((model, index) => {
              const modelName = modelDisplayName(model.model);
              return (
                <Stack aria-posinset={index + 1} aria-setsize={models.length} gap="field" key={`${model.model}-${model.provider ?? "unknown"}`} role="listitem">
                  <ListRow
                    title={modelName}
                    {...(modelName === model.model ? {} : { fullTitle: model.model })}
                    subtitle={`${model.provider ?? "unknown"} · ${formatCompactNoun(model.generations, "generation", "generations")} · ${model.charactersUsedWith === 1 ? "1 character" : `${model.charactersUsedWith} characters`}`}
                    actions={
                      <Text voice="datumMono" whitespace="nowrap">
                        {shownValue(formatTokens(model.tokensOut, model.tokensOutProvenance))} · {shownValue(formatCost(model.costUsd, model.estimatedCostUsd))}
                      </Text>
                    }
                  />
                  <Text voice="gloss">
                    {/* The row's figures show output and cost only, so the input count is printed beside its origin. */}
                    Aggregate only ·{" "}
                    {formatAccountingLabel(`Input ${formatTokens(model.tokensIn, model.tokensInProvenance)}`, model.tokensIn, model.tokensInProvenance)} ·{" "}
                    {formatAccountingLabel("Output tokens", model.tokensOut, model.tokensOutProvenance)} ·{" "}
                    {formatCostLabel(model.costUsd, model.estimatedCostUsd)}
                  </Text>
                  <ModelSpeed model={model} />
                </Stack>
              );
            })}
          </Stack>
        )}
        <Text voice="gloss">{UNRECORDED_NOTE}</Text>
      </Section>

      <QueryBoundary
        resetKeys={[]}
        fallback={<SkeletonRows count={3} shape="datum" />}
        renderError={(_error, retry): ReactElement => <QueryErrorState label={ANALYTICS_EMBEDDING_CALLS_READ_LABEL} onRetry={retry} />}
        reserveKey="analytics.embeddingCalls"
      >
        <EmbeddingCalls />
      </QueryBoundary>
    </Stack>
  );
}

/** The owner's recent paid embedding and rerank calls, newest first: the model that served each, its inputs, tokens,
 *  cost with its provenance, outcome and connection. A library with none renders no section. */
function EmbeddingCalls(): ReactElement | null {
  const trpc = useTRPC();
  const { data: calls } = useSuspenseQuery(trpc.stats.embeddingCalls.queryOptions({ limit: EMBEDDING_CALLS_LIMIT }));
  if (calls.length === 0) {
    return null;
  }
  return (
    <Section level={2} heading={ANALYTICS_EMBEDDING_CALLS_HEADING}>
      <Stack aria-label={ANALYTICS_EMBEDDING_CALLS_NAME} gap="row" role="list">
        {calls.map((call, index) => {
          const served = call.servedModel ?? call.model;
          const servedName = modelDisplayName(served);
          const tokenSplit = embeddingCallTokenSplit(call.tokenDetails);
          return (
            <Stack
              aria-posinset={index + 1}
              aria-setsize={calls.length}
              data-call-id={call.id}
              data-outcome={call.outcome ?? NO_OUTCOME}
              data-task={call.task}
              gap="field"
              key={call.id}
              role="listitem"
            >
              <ListRow
                title={servedName}
                {...(servedName === served ? {} : { fullTitle: served })}
                subtitle={embeddingCallSubtitle(call)}
                actions={
                  <Text voice="datumMono" whitespace="nowrap">
                    {shownValue(formatTokens(call.totalTokens, "measured"))} ·{" "}
                    {shownValue(formatCost(call.costUsd, call.costProvenance === "estimated" ? call.costUsd : null))}
                  </Text>
                }
              />
              {tokenSplit === null ? null : <Text voice="gloss">{tokenSplit}</Text>}
              <Text voice="gloss">
                {embeddingCallOutcome(call.outcome)} · {formatAccountingLabel("Cost", call.costUsd, call.costProvenance)} · {stampWhen(timeLib, call.at)}
              </Text>
            </Stack>
          );
        })}
      </Stack>
    </Section>
  );
}

/** One model's speed: time to first token and output throughput, each with its provenance. */
function ModelSpeed({ model }: { readonly model: ModelStatRow }): ReactElement {
  const throughputOrigin = throughputProvenance(model.totalGenTimeMs, model.tokensOutProvenance);
  const throughput = throughputOrigin === "unrecorded" ? null : model.throughputTps;
  return (
    <Text voice="gloss">
      {formatAccountingLabel("Time to first token", model.avgTtftMs)}: {shownValue(formatMs(model.avgTtftMs))} avg, {shownValue(formatMs(model.p90TtftMs))} p90
      · {formatAccountingLabel("Throughput", throughput, throughputOrigin)}: {shownValue(formatThroughput(throughput, throughputOrigin))}
    </Text>
  );
}

/** The owner-wide latency quartet — rendered ONLY with nothing drilled. Drilled, CONTENT already shows
 *  this character's quartet, and the same four labels carrying DIFFERENT numbers on screen at once was
 *  the sharpest half of the misattribution finding (P1b) as well as a straight duplicate (P2b). Its own
 *  component so the query it needs neither fires nor suspends the tab in the state that must not show it. */
function OwnerLatency(): ReactElement {
  const trpc = useTRPC();
  const { data: latency } = useSuspenseQuery(trpc.stats.latency.queryOptions({ kind: "owner" }));
  return (
    <Section level={2} heading={ANALYTICS_REPLY_SPEED_HEADING}>
      <Row gap="block" wrap={true}>
        <StatFigure label={LATENCY_LABELS.avgTtft} value={formatMs(latency.avgTtftMs)} />
        <StatFigure label={LATENCY_LABELS.p90Ttft} value={formatMs(latency.p90TtftMs)} />
        <StatFigure label={LATENCY_LABELS.avgGen} value={formatMs(latency.avgGenMs)} />
        <StatFigure label={LATENCY_LABELS.p90Gen} value={formatMs(latency.p90GenMs)} />
      </Row>
    </Section>
  );
}
