import type { RetainedChatRebaseSnapshot, RetainedChatRekeys } from "@orb/contracts/stats";
import type { characters, chatParticipants, chats, Db, messages, messageVariants } from "@orb/db";
import type { RetainedChatOwnersQuery } from "@orb/db/query";
import type { UserId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import type { SQLiteSelectBase, SubqueryWithSelection } from "drizzle-orm/sqlite-core";

export const RETAINED_CHAT_OWNERS_ALIAS = "retained_chat_owners";

type RetainedCohortSelection = SubqueryWithSelection<RetainedChatOwnersQuery["_"]["selectedFields"], typeof RETAINED_CHAT_OWNERS_ALIAS>;
export type RetainedOwnersRead = Omit<
  SQLiteSelectBase<
    typeof RETAINED_CHAT_OWNERS_ALIAS,
    "async",
    Awaited<ReturnType<Db["run"]>>,
    Pick<RetainedCohortSelection, "ownerId">,
    "single",
    Record<typeof RETAINED_CHAT_OWNERS_ALIAS, "not-null">,
    false,
    "orderBy"
  >,
  "orderBy"
>;

export type RetainedRebaseProjection = Omit<
  RetainedChatRebaseSnapshot<typeof chats.$inferSelect, typeof messages.$inferSelect, typeof messageVariants.$inferSelect, SQL>,
  "chat" | "predicate"
> & { readonly planStillMatches: boolean };

export interface RetainedRebaseInput {
  readonly rekeys: RetainedChatRekeys;
  readonly ownerIds: readonly UserId[];
  readonly seats: readonly (typeof chatParticipants.$inferSelect)[];
  readonly slots: readonly (typeof messages.$inferSelect)[];
  readonly variants: readonly (typeof messageVariants.$inferSelect)[];
  readonly cardOwners: readonly Pick<typeof characters.$inferSelect, "id" | "ownerId">[];
}
