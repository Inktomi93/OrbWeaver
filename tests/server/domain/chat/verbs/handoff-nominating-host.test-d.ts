// A pending handoff accept carries the nominating host as a `ConsentingHostId`, and the transfer it feeds takes that
// host, never a missing one: a raw or absent old host does not compile at the rpg heal.
import type { HandoffHealArgs } from "@orb/contracts/chat";
import type { ConsentingHostId, UserId } from "@orb/kit/ids";
import { expectTypeOf, test } from "vitest";
import type { HandoffAcceptance } from "#server/domain/chat/contract/handoff-barrier.ts";
import type { requireHandoffAcceptance } from "#server/domain/chat/guard.ts";
import type { loadPendingHandoff } from "#server/domain/chat/persistence/queries.ts";

type Pending = Extract<HandoffAcceptance, { kind: "pending" }>;
type PendingHandoff = Awaited<ReturnType<typeof loadPendingHandoff>>;

test("the accept gate's pending answer carries the consenting outgoing host", () => {
  expectTypeOf<Awaited<ReturnType<typeof requireHandoffAcceptance>>>().toEqualTypeOf<HandoffAcceptance>();
  expectTypeOf<Pending["outgoingHostUserId"]>().toEqualTypeOf<ConsentingHostId>();
  expectTypeOf<HandoffHealArgs["oldHostUserId"]>().toEqualTypeOf<ConsentingHostId>();
  expectTypeOf<Extract<PendingHandoff, { kind: "nominated" }>["nomineeUserId"]>().toEqualTypeOf<UserId>();
});

test("a missing or unproven old host cannot reach the transfer", () => {
  const heal = (userId: UserId): readonly HandoffHealArgs["oldHostUserId"][] => [
    // @ts-expect-error a host who left has no offer to execute
    null,
    // @ts-expect-error a roster lookup is not the consent read
    userId,
  ];
  expectTypeOf(heal).toBeFunction();
});
