// Model identity stays capped at two lines for both name and id. Metadata sits beside it at wide widths
// and wraps underneath when the row narrows, so facts never consume the distinguishing model label.

import { Badge } from "@orb/ui/badge";
import { Container, Row, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { timeLib } from "#lib";
import {
  MODEL_ALREADY_ADDED_LABEL,
  MODEL_MARK_LABELS,
  MODEL_MINIMUM_PLAN_LABEL,
  MODEL_SELECTED_LABEL,
  MODEL_TOOLS_LABEL,
  MODEL_VISION_LABEL,
} from "../lib/credentials-names.ts";
import type { PickerEntry } from "../lib/model-picker-model.ts";
import { formatCachePrice, formatContextLength, formatRowPrice, hasTools, hasVision, modelMarkOf, servesChat } from "../lib/model-picker-model.ts";
import { retirementWords } from "../lib/model-retirement.ts";

export function ModelPickerRow({ entry, picked, current }: { readonly entry: PickerEntry; readonly picked: boolean; readonly current: boolean }): ReactElement {
  return (
    <Container minWidth="shrinks" grow={true}>
      <Row align="start" gap="row" stackBelow="cq-32" alignBelow="stretch-cq-32">
        <Stack minWidth="shrinks" grow={true} gap="field">
          <Text as="span" className="min-inline-0" clamp={2} wrap="word" ink="inherit">
            {entry.label}
          </Text>
          {entry.label === entry.id ? null : (
            <Text as="span" wrap="all" clamp={2} voice="datumMono">
              {entry.id}
            </Text>
          )}
          {entry.description === null ? null : (
            <Text as="span" voice="gloss">
              {entry.description}
            </Text>
          )}
          <CachePrice entry={entry} />
          <RetirementSuccessor entry={entry} />
        </Stack>
        <ModelMetadata entry={entry} current={current} picked={picked} />
      </Row>
    </Container>
  );
}

function RetirementSuccessor({ entry }: { readonly entry: PickerEntry }): ReactElement | null {
  const successor = entry.retirement === null ? null : retirementWords(entry.retirement, timeLib).successor;
  return successor === null ? null : (
    <Text as="span" voice="gloss">
      {successor}
    </Text>
  );
}

function CachePrice({ entry }: { readonly entry: PickerEntry }): ReactElement | null {
  const cache = formatCachePrice(entry.pricing);
  return cache === null ? null : (
    <Text as="span" voice="datumMono">
      {cache}
    </Text>
  );
}

function ModelMetadata({ entry, picked, current }: Parameters<typeof ModelPickerRow>[0]): ReactElement | null {
  const context = formatContextLength(entry.contextLength);
  const price = formatRowPrice(entry.pricing);
  const vision = hasVision(entry);
  const tools = hasTools(entry);
  const mark = modelMarkOf(entry);
  if (
    !(mark !== null || entry.retirement !== null || entry.minimumPlan !== null || vision || tools || context !== null || price !== null || current || picked)
  ) {
    return null;
  }
  return (
    <Row align="center" className="@cq-32:shrink-0" minWidth="shrinks" wrap={true} gap="field">
      {entry.retirement === null ? null : (
        <Badge tone="warning" size="sm">
          {retirementWords(entry.retirement, timeLib).headline}
        </Badge>
      )}
      {mark === null ? null : (
        <Badge tone={servesChat(entry) ? "info" : "warning"} size="sm">
          {MODEL_MARK_LABELS[mark]}
        </Badge>
      )}
      {vision ? (
        <Badge tone="info" variant="solid" size="sm">
          {MODEL_VISION_LABEL}
        </Badge>
      ) : null}
      {tools ? <Badge size="sm">{MODEL_TOOLS_LABEL}</Badge> : null}
      {entry.minimumPlan === null ? null : <Badge size="sm">{`${MODEL_MINIMUM_PLAN_LABEL} ${entry.minimumPlan}`}</Badge>}
      {context === null ? null : (
        <Text as="span" voice="datumMono">
          {context}
        </Text>
      )}
      {price === null ? null : (
        <Text as="span" voice="datumMono">
          {price}
        </Text>
      )}
      {current ? <Badge size="sm">{MODEL_ALREADY_ADDED_LABEL}</Badge> : null}
      {picked ? (
        <Badge tone="primary" size="sm">
          {MODEL_SELECTED_LABEL}
        </Badge>
      ) : null}
    </Row>
  );
}
