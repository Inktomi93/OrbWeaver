// A rule's CONNECTIONS (inference program §5.3a, item 0025): one role slot per task the rule's arms spend, with the
// rule as the binding actor. Unset is not "nothing": the resolver folds the rule's binding first and then the
// author's own role, so an unset slot reads as running on the author's connection.

import type { RoutableTask } from "@orb/contracts/inference";
import type { AutomationRuleId } from "@orb/kit/ids";
import { Stack } from "@orb/ui/layout";
import type { ReactElement } from "react";
import { ConnectionRoleSlot, QueryBoundary } from "#components";
import { connectionBindingsOptions, QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { ROLE_ROWS_ORDERED } from "#lib";
import { ruleSlotFollowsRoleLabel } from "../lib/automation-names.ts";
import { RULE_UNSET_EFFECTS } from "../lib/rule-copy.ts";

export interface RuleConnectionsProps {
  readonly ruleId: AutomationRuleId;
  readonly ruleName: string;
  readonly tasks: readonly RoutableTask[];
}

export function RuleConnections(props: RuleConnectionsProps): ReactElement {
  return (
    <QueryBoundary
      resetKeys={[props.ruleId]}
      fallback={<SkeletonRows count={props.tasks.length} />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label={`the connections for ${props.ruleName}`} onRetry={retry} />}
    >
      <RuleConnectionsBody {...props} />
    </QueryBoundary>
  );
}

function RuleConnectionsBody({ ruleId, tasks }: RuleConnectionsProps): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const actor = { kind: "automation-rule", ruleId } as const;
  const { data: connections } = useSuspenseQuery(trpc.connection.list.queryOptions());
  const { data: bindings } = useSuspenseQuery(connectionBindingsOptions(trpc, { actor }));
  return (
    <Stack data-slot="rule-connections" gap="block">
      {ROLE_ROWS_ORDERED.filter((row) => tasks.includes(row.task)).map((row) => (
        <ConnectionRoleSlot
          key={row.task}
          actor={actor}
          connections={connections}
          description={RULE_SLOT_DESCRIPTIONS[row.task] ?? undefined}
          invalidation={invalidation}
          row={row}
          trpc={trpc}
          unsetEffect={RULE_UNSET_EFFECTS[row.task] ?? undefined}
          unsetLabel={ruleSlotFollowsRoleLabel(row.label)}
          view={bindings.find((view) => view.task === row.task) ?? null}
        />
      ))}
    </Stack>
  );
}

/** What a slot means for a rule: which of its arms spend through it. What an unset slot does stays visible: the picker
 *  reads "Same as my <role> role" and the readout names the connection it resolves to.
 *  Only the tasks `AUTOMATION_ARM_BINDING_TASK` names can reach a rule's editor; the rest keep the row's copy. */
const RULE_SLOT_DESCRIPTIONS: Record<RoutableTask, string | null> = {
  chat: "Turns this rule starts or suggests run on it.",
  generateImage: "Pictures this rule makes are drawn with it.",
  summarize: null,
  embed: null,
  imageEmbed: null,
  rerank: null,
  buddy: null,
};
