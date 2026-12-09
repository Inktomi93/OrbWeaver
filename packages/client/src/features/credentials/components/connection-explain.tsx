// The connection page's read-only explain block: the resolver's own answer for one task. A generation task leads with
// the samplers and the message handling a turn is built from, each with the source that decided it, then how tokens are
// counted; every kind then offers, behind a disclosure, every fact with every attempt that touched it, the losers and
// their evidence included. It names its task (a connection serves several) and renders only what `resolveExplain`
// returned: an assumed turn cell names itself. The reply cap and the context window are the Advanced rows' to show, with
// their guess notes. Its lines sit on the fact rows' track, so the pane has one value edge.

import type { Task } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@orb/ui/collapsible";
import { Grid, Row, Stack } from "@orb/ui/layout";
import { Select } from "@orb/ui/select";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { QueryBoundary } from "#components";
import type { Trpc } from "#data";
import { QueryErrorState, SkeletonRows, useSuspenseQuery } from "#data";
import { PROVIDER_TASK_LABELS } from "#lib";
import type { ExplainedLeaf } from "../lib/connection-explain-model.ts";
import { countMechanismLine, explainLeaves, explainRows, explainsTurn, resolvedForLines } from "../lib/connection-explain-model.ts";
import {
  CONNECTION_EXPLAIN_GLOSS,
  CONNECTION_EXPLAIN_LABEL,
  CONNECTION_EXPLAIN_LEAVES_NAME,
  CONNECTION_EXPLAIN_READ_LABEL,
  CONNECTION_EXPLAIN_TASK_NAME,
} from "../lib/credentials-names.ts";

export interface ConnectionExplainProps {
  readonly connectionId: UserConnectionId;
  readonly tasks: readonly Task[];
  /** The task the picker names. The editor owns it, so the Advanced rows read the same explanation as this block. */
  readonly selected: Task | undefined;
  /** The task whose facts are on screen: it trails `selected` while the picked task's explanation loads. */
  readonly shown: Task | undefined;
  readonly onSelect: (task: Task) => void;
  readonly trpc: Trpc;
}

/** The resolver's answer for one of the tasks the connection serves, whatever its kind. */
export function ConnectionExplain({ connectionId, tasks, selected, shown, onSelect, trpc }: ConnectionExplainProps): ReactElement | null {
  if (selected === undefined || shown === undefined) {
    return null;
  }
  return (
    <Stack data-slot="connection-explain" gap="tight">
      <Row align="start" gap="field" justify="between" wrap={true}>
        <Stack gap="tight" grow="fill" minWidth="shrinks">
          <Text voice="label">{CONNECTION_EXPLAIN_LABEL}</Text>
          <Text voice="gloss">{CONNECTION_EXPLAIN_GLOSS}</Text>
        </Stack>
        <Select
          aria-label={CONNECTION_EXPLAIN_TASK_NAME}
          items={tasks.map((task) => ({ label: PROVIDER_TASK_LABELS[task], value: task }))}
          // A task picker is a form control, so it keeps the field's boundary at the value's width.
          layout="hug"
          onValueChange={(next): void => {
            if (next !== null) {
              onSelect(next);
            }
          }}
          value={selected}
        />
      </Row>
      <QueryBoundary
        fallback={<SkeletonRows count={3} />}
        renderError={(_error, retry): ReactElement => <QueryErrorState label={CONNECTION_EXPLAIN_READ_LABEL} onRetry={retry} />}
        resetKeys={[connectionId, shown]}
      >
        <ExplainFacts busy={selected !== shown} connectionId={connectionId} task={shown} trpc={trpc} />
      </QueryBoundary>
    </Stack>
  );
}

function ExplainFacts({
  busy,
  connectionId,
  task,
  trpc,
}: {
  /** The picked task's facts are still loading: these are the previous task's, kept on screen until they land. */
  readonly busy: boolean;
  readonly connectionId: UserConnectionId;
  readonly task: Task;
  readonly trpc: Trpc;
}): ReactElement | null {
  const { data } = useSuspenseQuery(trpc.connection.resolveExplain.queryOptions({ connectionId, task }));
  const rows = explainRows(data);
  return (
    <Stack aria-busy={busy} gap="tight">
      <Grid cols="factTrack" gap="row">
        {explainsTurn(task) ? resolvedForLines(data).map((line) => <ExplainRowView fact={line.id} key={line.id} name={line.name} value={line.value} />) : null}
        {rows.map((row) => (
          <ExplainRowView key={row.id} fact={row.id} name={row.name} note={row.note} source={row.source} value={row.value} />
        ))}
        {explainsTurn(task) ? <ExplainRowView fact={COUNT_MECHANISM_FACT} {...countMechanismLine(data)} /> : null}
      </Grid>
      <ExplainLeaves leaves={explainLeaves(data)} />
    </Stack>
  );
}

/** The `data-fact` of the count line, which names no leaf of the capability. */
const COUNT_MECHANISM_FACT = "countMechanism";

/** One line of the block: the fact's name, its value, and under it the source that decided it, when it has one, and a note. */
function ExplainRowView({
  fact,
  name,
  value,
  source,
  note,
}: {
  readonly fact: string;
  readonly name: string;
  readonly value: string;
  readonly source?: string | undefined;
  readonly note?: string | undefined;
}): ReactElement {
  return (
    // The line spans the list's tracks and re-exposes them, so its value starts at the fact rows' value edge.
    <Grid align="start" className="col-span-full grid-cols-subgrid" data-fact={fact} data-slot="connection-explain-row" gapBlock="tight" minWidth="shrinks">
      <Text voice="code">{name}</Text>
      <Stack gap="tight" minWidth="shrinks">
        <Text voice="label">{value}</Text>
        {source === undefined ? null : (
          <Text data-slot="connection-explain-source" voice="gloss">
            {source}
          </Text>
        )}
        {note === undefined ? null : <Text voice="gloss">{note}</Text>}
      </Stack>
    </Grid>
  );
}

/** Every fact with every attempt on it, behind a disclosure so the summary above stays the quick read. */
function ExplainLeaves({ leaves }: { readonly leaves: readonly ExplainedLeaf[] }): ReactElement {
  return (
    <Collapsible data-slot="connection-explain-leaves">
      <CollapsibleTrigger self="start">{CONNECTION_EXPLAIN_LEAVES_NAME}</CollapsibleTrigger>
      <CollapsiblePanel>
        <Grid cols="factTrack" gap="row">
          {leaves.map((leaf) => (
            <Grid
              align="start"
              className="col-span-full grid-cols-subgrid"
              data-fact={leaf.id}
              data-slot="connection-explain-leaf"
              gapBlock="tight"
              key={leaf.id}
              minWidth="shrinks"
            >
              <Text voice="code" wrap="word">
                {leaf.name}
              </Text>
              <Text voice="label" wrap="word">
                {leaf.value}
              </Text>
              {leaf.attempts.map((attempt) => (
                <Stack className="col-span-full" key={attempt.key} data-slot="connection-explain-attempt" data-won={attempt.won} gap="tight">
                  <Text voice="gloss" wrap="word">
                    {`${attempt.verdict}: ${attempt.source}, ${attempt.outcome}${attempt.value === undefined ? "" : ` (${attempt.value})`}`}
                  </Text>
                  {attempt.cite === undefined ? null : (
                    <Text data-slot="connection-explain-cite" voice="gloss" wrap="word">
                      {attempt.cite}
                    </Text>
                  )}
                </Stack>
              ))}
            </Grid>
          ))}
        </Grid>
      </CollapsiblePanel>
    </Collapsible>
  );
}
