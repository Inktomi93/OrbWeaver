// A model-tasks read takes the cold-read policy only on a `held` reach: a list or full read warms the facts the policy
// stands in for, so `coldAs` or `listWhenCold` beside another reach is a type error.
// @subject packages/inference/src/contract/api.ts
import type { UserConnection } from "@orb/contracts/inference";
import type { InferenceRuntime } from "@orb/inference";
import { expectTypeOf, test } from "vitest";

declare const runtime: InferenceRuntime;
declare const row: UserConnection;

test("a held read takes the cold-read policy, and a list or full read refuses it", () => {
  expectTypeOf(runtime.modelTasks).toBeCallableWith(row, { reach: "held", coldAs: "embedding", listWhenCold: true });
  expectTypeOf(runtime.modelTasks).toBeCallableWith(row, { reach: "full" });
  // @ts-expect-error a full read warms the kind, so a cold-read kind beside it would be dead
  expectTypeOf(runtime.modelTasks).toBeCallableWith(row, { reach: "full", coldAs: "embedding" });
  // @ts-expect-error a list read already fetched the list a cold held read would ask for
  expectTypeOf(runtime.modelTasks).toBeCallableWith(row, { reach: "list", listWhenCold: true });
});
