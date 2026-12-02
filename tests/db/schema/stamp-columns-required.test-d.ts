// A row stamp is required in its table's insert type, so every insert states it from the injected clock and none
// falls back to the stored wall-clock default. One case per stamp name `stampColumn` builds.
// @subject packages/db/src/custom-types/index.ts
// @subject packages/db/src/schema/workloads.ts

import type {
  agentGrants,
  assets,
  automationRules,
  buddyDrawnSheets,
  chatParticipants,
  dailyStats,
  embedSpaceState,
  messages,
  notifications,
  sessions,
  workloadSchedules,
  workloads,
} from "@orb/db/schema";
import { expectTypeOf, test } from "vitest";

type RequiredKeys<T> = { [K in keyof T]-?: Record<never, never> extends Pick<T, K> ? never : K }[keyof T];

test("each stamp name is a required insert key", () => {
  expectTypeOf<"scheduledAt" | "createdAt" | "updatedAt">().toExtend<RequiredKeys<typeof workloads.$inferInsert>>();
  expectTypeOf<"createdAt">().toExtend<RequiredKeys<typeof messages.$inferInsert>>();
  expectTypeOf<"computedAt">().toExtend<RequiredKeys<typeof dailyStats.$inferInsert>>();
  expectTypeOf<"joinedAt">().toExtend<RequiredKeys<typeof chatParticipants.$inferInsert>>();
  expectTypeOf<"completedAt">().toExtend<RequiredKeys<typeof embedSpaceState.$inferInsert>>();
  expectTypeOf<"uploadedAt">().toExtend<RequiredKeys<typeof assets.$inferInsert>>();
  expectTypeOf<"lastSeenAt">().toExtend<RequiredKeys<typeof sessions.$inferInsert>>();
  // The tables whose stored stamp defaults the rule-9 rebuilds removed: a default re-added by hand or by a generator
  // makes the key optional here, which is the only thing that keeps a missing timestamp from becoming wall-clock time.
  expectTypeOf<"createdAt" | "updatedAt">().toExtend<RequiredKeys<typeof automationRules.$inferInsert>>();
  expectTypeOf<"grantedAt">().toExtend<RequiredKeys<typeof agentGrants.$inferInsert>>();
  expectTypeOf<"createdAt">().toExtend<RequiredKeys<typeof notifications.$inferInsert>>();
  expectTypeOf<"createdAt">().toExtend<RequiredKeys<typeof buddyDrawnSheets.$inferInsert>>();
  expectTypeOf<"createdAt" | "updatedAt">().toExtend<RequiredKeys<typeof workloadSchedules.$inferInsert>>();
});

declare const stated: typeof sessions.$inferInsert;

test("an insert that leaves a stamp out does not compile", () => {
  const { lastSeenAt: _left, ...unstamped } = stated;
  // @ts-expect-error a session insert without `lastSeenAt` must not compile
  const insert: typeof sessions.$inferInsert = unstamped;
  expectTypeOf(insert).toBeObject();
});

declare const rule: typeof automationRules.$inferInsert;

test("a rebuilt table's insert that leaves a stamp out does not compile", () => {
  const { createdAt: _created, updatedAt: _updated, ...unstamped } = rule;
  // @ts-expect-error an automation rule insert without its stamps must not compile
  const insert: typeof automationRules.$inferInsert = unstamped;
  expectTypeOf(insert).toBeObject();
});
