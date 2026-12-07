// Which connection a turn's binding fold lands on: the actor's own binding for the task first, then the funder's, and
// nothing after: the fold ends at the funder's rows. A task that is not routable folds through the one it rides, an
// owner-scoped task ignores the actor, and a binding whose connection is gone (null) reads as unbound, so the fold goes on.
// @subject packages/inference/src/resolve/precedence.ts
import type { BindingActor, RoutableTask } from "@orb/contracts/inference";
import { connectionBindingSchema } from "@orb/contracts/inference";
import type { BindingStore } from "@orb/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { brandedId, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { foldBindings } from "#inference/resolve/precedence.ts";

const ids = createSeededIds();
const FUNDER = brandedId("UserId").parse("funder");
const OTHER = brandedId("UserId").parse("another-user");
const RULE = ids.typeId(ID_PREFIX.automationRule);
const PLUGIN = ids.typeId(ID_PREFIX.plugin);
const ACTOR_ROW = ids.typeId(ID_PREFIX.userConnection);
const FUNDER_ROW = ids.typeId(ID_PREFIX.userConnection);

interface Seeded {
  readonly actorKind: "user" | "automation-rule" | "plugin-grant";
  readonly actorId: string;
  readonly task: RoutableTask;
  readonly connectionId: UserConnectionId | null;
}

/** The row as the store hands it back: parsed through the production schema, so a row no store could hold is refused. */
function bindingRow(row: Seeded): ReturnType<typeof connectionBindingSchema.parse> {
  const common = { id: ids.typeId(ID_PREFIX.connectionBinding), task: row.task, connectionId: row.connectionId };
  switch (row.actorKind) {
    case "user":
      return connectionBindingSchema.parse({ ...common, actorKind: "user", userId: row.actorId, ruleId: null, pluginId: null });
    case "automation-rule":
      return connectionBindingSchema.parse({ ...common, actorKind: "automation-rule", userId: null, ruleId: row.actorId, pluginId: null });
    case "plugin-grant":
      return connectionBindingSchema.parse({ ...common, actorKind: "plugin-grant", userId: null, ruleId: null, pluginId: row.actorId });
    default:
      return row.actorKind satisfies never;
  }
}

/** A store holding exactly these rows, and every lookup the fold made against it, in order. */
function storeOf(rows: readonly Seeded[]): { readonly store: BindingStore; readonly lookups: string[] } {
  const lookups: string[] = [];
  const store: BindingStore = {
    lookup: ({ actorKind, actorId, task }) => {
      lookups.push(`${actorKind}:${task}`);
      const hit = rows.find((row) => row.actorKind === actorKind && row.actorId === actorId && row.task === task);
      return Promise.resolve(hit === undefined ? null : bindingRow(hit));
    },
  };
  return { store, lookups };
}

const PLUGIN_ACTOR: BindingActor = { kind: "plugin-grant", pluginId: PLUGIN };
const RULE_ACTOR: BindingActor = { kind: "automation-rule", ruleId: RULE };

test("the actor's binding for the task wins over the funder's, whichever kind of actor it is", async () => {
  const rows: readonly Seeded[] = [
    { actorKind: "plugin-grant", actorId: PLUGIN, task: "summarize", connectionId: ACTOR_ROW },
    { actorKind: "automation-rule", actorId: RULE, task: "summarize", connectionId: ACTOR_ROW },
    { actorKind: "user", actorId: FUNDER, task: "summarize", connectionId: FUNDER_ROW },
  ];
  for (const actor of [PLUGIN_ACTOR, RULE_ACTOR]) {
    const { store, lookups } = storeOf(rows);
    expect(await foldBindings(store, { task: "summarize", funder: FUNDER, actor })).toBe(ACTOR_ROW);
    expect(lookups).toEqual([`${actor.kind}:summarize`]);
  }
});

test("an actor with no binding falls to the funder's, and the funder's rows are where the fold ends", async () => {
  const { store, lookups } = storeOf([{ actorKind: "user", actorId: FUNDER, task: "summarize", connectionId: FUNDER_ROW }]);
  expect(await foldBindings(store, { task: "summarize", funder: FUNDER, actor: PLUGIN_ACTOR })).toBe(FUNDER_ROW);
  expect(lookups).toEqual(["plugin-grant:summarize", "user:summarize"]);

  const empty = storeOf([{ actorKind: "user", actorId: OTHER, task: "summarize", connectionId: FUNDER_ROW }]);
  expect(await foldBindings(empty.store, { task: "summarize", funder: FUNDER, actor: PLUGIN_ACTOR })).toBeNull();
  expect(empty.lookups).toEqual(["plugin-grant:summarize", "user:summarize"]);
});

test("a binding whose connection is gone reads as unbound, so the fold goes on to the next hop", async () => {
  const { store } = storeOf([
    { actorKind: "plugin-grant", actorId: PLUGIN, task: "summarize", connectionId: null },
    { actorKind: "user", actorId: FUNDER, task: "summarize", connectionId: FUNDER_ROW },
  ]);
  expect(await foldBindings(store, { task: "summarize", funder: FUNDER, actor: PLUGIN_ACTOR })).toBe(FUNDER_ROW);
  const gone = storeOf([{ actorKind: "user", actorId: FUNDER, task: "summarize", connectionId: null }]);
  expect(await foldBindings(gone.store, { task: "summarize", funder: FUNDER })).toBeNull();
});

test("a task that is not routable folds through the binding of the task it rides, for the actor and the funder", async () => {
  const actorRow = storeOf([{ actorKind: "plugin-grant", actorId: PLUGIN, task: "summarize", connectionId: ACTOR_ROW }]);
  expect(await foldBindings(actorRow.store, { task: "structured", funder: FUNDER, actor: PLUGIN_ACTOR })).toBe(ACTOR_ROW);
  expect(actorRow.lookups).toEqual(["plugin-grant:summarize"]);
  const funderRow = storeOf([{ actorKind: "user", actorId: FUNDER, task: "summarize", connectionId: FUNDER_ROW }]);
  expect(await foldBindings(funderRow.store, { task: "structured", funder: FUNDER })).toBe(FUNDER_ROW);
  // Control: a binding on the task's own name, which no row can hold, is never looked up.
  expect(funderRow.lookups).toEqual(["user:summarize"]);
});

test("an owner-scoped task ignores the actor: an owner has one vector space", async () => {
  const { store, lookups } = storeOf([
    { actorKind: "plugin-grant", actorId: PLUGIN, task: "embed", connectionId: ACTOR_ROW },
    { actorKind: "user", actorId: FUNDER, task: "embed", connectionId: FUNDER_ROW },
  ]);
  expect(await foldBindings(store, { task: "embed", funder: FUNDER, actor: PLUGIN_ACTOR })).toBe(FUNDER_ROW);
  expect(lookups).toEqual(["user:embed"]);
});
