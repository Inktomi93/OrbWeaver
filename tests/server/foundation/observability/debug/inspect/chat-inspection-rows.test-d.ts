// @subject packages/contracts/src/debug/index.ts
// The chat dump's wire shapes live in contracts, which cannot import `@orb/db`; this package sees both, so it holds
// the equality link between each projected shape and the row columns it copies.
import type { ChatInspection } from "@orb/contracts/debug";
import type { chatParticipants, chats, messages, messageVariants } from "@orb/db";
import { expectTypeOf, test } from "vitest";

type FoundInspection = Extract<ChatInspection, { found: true }>;
type Nullable<T> = { [K in keyof T]: T[K] | null };
// The equality check tells an intersection from the one object it flattens to, so each expected shape is flattened.
type Flat<T> = { [K in keyof T]: T[K] };

test("the inspected chat is exactly its projection of the chats row", () => {
  expectTypeOf<FoundInspection["chat"]>().toEqualTypeOf<
    Pick<
      typeof chats.$inferSelect,
      "id" | "title" | "starred" | "archived" | "temporary" | "startedAt" | "parentChatId" | "forkedAt" | "createdAt" | "updatedAt"
    >
  >();
});

test("an inspected message is its messages row projection plus the selected variant's nullable columns", () => {
  expectTypeOf<ChatInspection["messages"][number]>().toEqualTypeOf<
    Flat<
      Pick<typeof messages.$inferSelect, "id" | "seq" | "role" | "authorUserId" | "characterId" | "personaId" | "selectedVariantId" | "excludedFromPrompt"> &
        Nullable<Pick<typeof messageVariants.$inferSelect, "content" | "model" | "provider">>
    >
  >();
});

test("an inspected participant is its roster row projection plus the joined character name", () => {
  expectTypeOf<ChatInspection["participants"][number]>().toEqualTypeOf<
    Flat<Pick<typeof chatParticipants.$inferSelect, "id" | "kind" | "role" | "userId" | "characterId"> & { characterName: string | null }>
  >();
});
