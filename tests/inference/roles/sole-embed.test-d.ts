// One text that is not blank embeds through its own method, whose result holds the one vector with no null slot, while the
// general embed keeps its nullable slots for the blank input a backend filters. A blank literal never becomes the text
// that method takes.
// @subject packages/inference/src/contract/backend.ts
import type { EmbedResult, SoleEmbedResult } from "@orb/contracts/providers";
import type { ProviderExecutor } from "@orb/inference";
import { nonBlankLiteral } from "@orb/kit/strings";
import { expectTypeOf, test } from "vitest";

declare const executor: ProviderExecutor;
declare const soleRequest: Parameters<ProviderExecutor["embedSole"]>[0];
declare const plainRequest: Parameters<ProviderExecutor["embed"]>[0];

test("the sole embed answers a vector with no null slot, and the general embed answers nullable slots", async () => {
  const sole = await executor.embedSole(soleRequest);
  expectTypeOf(sole).toEqualTypeOf<SoleEmbedResult>();
  expectTypeOf(sole.vectors[0]).toEqualTypeOf<Float32Array>();
  const general = await executor.embed(plainRequest);
  expectTypeOf(general).toEqualTypeOf<EmbedResult>();
  expectTypeOf(general.vectors[0]).toBeNullable();
});

test("only non-blank text is a sole embed's input", () => {
  expectTypeOf(soleRequest.input).not.toEqualTypeOf<string>();
  // @ts-expect-error a plain string may be blank, which a backend filters to no vector
  const plain: typeof soleRequest = { ...soleRequest, input: "text" };
  expectTypeOf(plain).toBeObject();
  nonBlankLiteral("width check");
  // @ts-expect-error whitespace is blank
  nonBlankLiteral("  ");
  // @ts-expect-error the empty text is blank
  nonBlankLiteral("");
});
