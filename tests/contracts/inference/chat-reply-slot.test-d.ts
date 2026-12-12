// A reply slot a re-spelling builds (the response map, the Ollama-native reply) takes only the delta keys, so a
// misspelled key fails tsc at the builder instead of dropping the field the SDK's chunk schema reads.
// @subject packages/contracts/src/inference/features.ts
import type { ChatDeltaKey, ChatReplySlot } from "@orb/contracts/inference";
import { expectTypeOf, test } from "vitest";

test("a reply slot is keyed by the delta keys alone", () => {
  expectTypeOf<keyof ChatReplySlot>().toEqualTypeOf<ChatDeltaKey>();
  // @ts-expect-error the camel spelling, which the wire never reads
  const misspelled: ChatReplySlot = { reasoningContent: "" };
  expectTypeOf(misspelled).not.toBeNever();
});
