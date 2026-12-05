// The connection page's read-only explain block: the resolver's own answer for one task — the window, the
// reply cap and the tool/structured/thinking facts a turn is built from, each with the source that decided it.
// It names its task (a connection serves several) and renders only what `resolveExplain` returned: a guessed
// limit states the size it would run at, and a catalog miss names the miss.

import type { Task } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { Row, Stack } from "@orb/ui/layout";
import { Select } from "@orb/ui/select";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { QueryBoundary } from "#components";
import type { Trpc } from "#data";
import { QueryErrorState, SkeletonRows, useSuspenseQuery } from "#data";
import { PROVIDER_TASK_LABELS } from "#lib";
import { countMechanismLine, explainRows, generationTasksOf } from "../lib/connection-explain-model.ts";
import { CONNECTION_EXPLAIN_GLOSS, CONNECTION_EXPLAIN_LABEL, CONNECTION_EXPLAIN_READ_LABEL, CONNECTION_EXPLAIN_TASK_NAME } from "../lib/credentials-names.ts";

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

/** The facts a generation turn reads; a connection that serves no generation task has no turn to explain. */
export function ConnectionExplain({ connectionId, tasks, selected, shown, onSelect, trpc }: ConnectionExplainProps): ReactElement | null {
  const generationTasks = generationTasksOf(tasks);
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
          items={generationTasks.map((task) => ({ label: PROVIDER_TASK_LABELS[task], value: task }))}
          layout="inline"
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
  if (rows.length === 0) {
    return null;
  }
  const count = countMechanismLine(data);
  return (
    <Stack aria-busy={busy} gap="tight">
      {rows.map((row) => (
        <Stack key={row.fact} data-fact={row.fact} data-slot="connection-explain-row" gap="tight">
          <Row align="start" alignBelow="stretch-cq-32" gap="field" justify="between" stackBelow="cq-32">
            <Text className="shrink-0" voice="code">
              {row.name}
            </Text>
            <Stack grow="fill" gap="tight" minWidth="shrinks">
              <Text voice="label">{row.value}</Text>
              <Text data-slot="connection-explain-source" voice="gloss">
                {row.source}
              </Text>
              {row.note === undefined ? null : <Text voice="gloss">{row.note}</Text>}
            </Stack>
          </Row>
        </Stack>
      ))}
      <Stack data-fact="countMechanism" data-slot="connection-explain-row" gap="tight">
        <Row align="start" alignBelow="stretch-cq-32" gap="field" justify="between" stackBelow="cq-32">
          <Text className="shrink-0" voice="code">
            {count.name}
          </Text>
          <Stack grow="fill" gap="tight" minWidth="shrinks">
            <Text voice="label">{count.value}</Text>
            <Text voice="gloss">{count.note}</Text>
          </Stack>
        </Row>
      </Stack>
    </Stack>
  );
}
