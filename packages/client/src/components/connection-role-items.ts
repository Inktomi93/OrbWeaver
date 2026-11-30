// The connection items a role picker offers, judged one way for every picker that binds a task: the Model roles slot
// and the buddy's hatch, which binds its role with the hatch itself.

import type { UserConnectionId } from "@orb/kit/ids";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { Trpc } from "#data";
import type { RoleRow } from "#lib";
import { bindRefusal, connectionSummary } from "#lib";

type ConnectionListItem = inferOutput<Trpc["connection"]["list"]>[number];

/** The disabled reason on a bound connection whose model can no longer serve the role. */
const STRANDED_BOUND_REASON = "Its model can't do this job now. Pick another connection.";

/** The picker's connection items: each compatible connection, disabled with its refusal where it has one, then the bound
 *  connection when it is not among them. A binding made before its model stopped serving the role (a model whose list
 *  now says it makes images, bound to Chat) would otherwise have no item, and the closed Select would print its raw id. */
export function connectionItems({
  connections,
  compatible,
  task,
  boundId,
}: {
  readonly connections: readonly ConnectionListItem[];
  readonly compatible: readonly ConnectionListItem[];
  readonly task: RoleRow["task"];
  readonly boundId: UserConnectionId | null;
}): readonly { readonly label: string; readonly value: string; readonly disabled?: true; readonly description?: string }[] {
  const items = compatible.map((connection) => {
    const refusal = bindRefusal(connection, task);
    return { label: connectionSummary(connection), value: connection.id, ...(refusal === null ? {} : { disabled: true as const, description: refusal }) };
  });
  const stranded =
    boundId === null || compatible.some((connection) => connection.id === boundId) ? undefined : connections.find((connection) => connection.id === boundId);
  return stranded === undefined
    ? items
    : [...items, { label: connectionSummary(stranded), value: stranded.id, disabled: true, description: STRANDED_BOUND_REASON }];
}
