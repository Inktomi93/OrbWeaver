// Every model the local-light seed names, current or earlier, has a curated row of the kind its slot's task needs, so a
// seed id that loses its row (a rename, a reorder) fails here instead of serving a model with no stated facts.
// @subject packages/inference/src/capability/sources/curated/local-light.ts
import { LOCAL_LIGHT_SEED_ROWS, providerIdSchema, taskDef } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { curatedKind } from "#inference/capability/sources/curated/loader.ts";

const ROUTE = { provider: providerIdSchema.parse("local-light"), wire: "local-light" } as const;

test.for(LOCAL_LIGHT_SEED_ROWS.flatMap((seed) => [seed.model, ...seed.earlierModels].map((model) => ({ task: seed.task, model }))))(
  "the seed's $model has a curated $task row",
  ({ task, model }) => {
    expect(curatedKind({ model, route: ROUTE })).toBe(taskDef(task).kind);
  },
);
