// One text that is not blank embeds through its own method, whose result holds the one vector with no null slot, while the
// general embed keeps its nullable slots for the blank input a backend filters. The brand that text carries is minted only
// for a literal every character of which `tsc` has read: a blank literal, a union with a blank member and a widened
// `string` are refused, each beside a literal that is accepted.
// @subject packages/inference/src/contract/backend.ts
// @subject packages/kit/src/strings/index.ts
import type { EmbedResult, SoleEmbedResult } from "@orb/contracts/providers";
import type { ProviderExecutor } from "@orb/inference";
import type { NonBlankText } from "@orb/kit/strings";
import { nonBlankLiteral } from "@orb/kit/strings";
import { expectTypeOf, test } from "vitest";

declare const executor: ProviderExecutor;
declare const soleRequest: Parameters<ProviderExecutor["embedSole"]>[0];
declare const plainRequest: Parameters<ProviderExecutor["embed"]>[0];
declare const widened: string;
declare const either: "" | "x";
declare const both: "a" | "b";

test("the sole embed answers a vector with no null slot, and the general embed answers nullable slots", async () => {
  const sole = await executor.embedSole(soleRequest);
  expectTypeOf(sole).toEqualTypeOf<SoleEmbedResult>();
  expectTypeOf(sole.vectors[0]).toEqualTypeOf<NonNullable<EmbedResult["vectors"][number]>>();
  const general = await executor.embed(plainRequest);
  expectTypeOf(general).toEqualTypeOf<EmbedResult>();
  expectTypeOf(general.vectors[0]).toBeNullable();
});

test("a plain string is no sole embed's input", () => {
  expectTypeOf(soleRequest.input).not.toEqualTypeOf<string>();
  // @ts-expect-error a plain string may be blank, which a backend filters to no vector
  const plain: typeof soleRequest = { ...soleRequest, input: "text" };
  expectTypeOf(plain).toBeObject();
});

test("a literal is read whole: text with a character that is not whitespace is accepted", () => {
  nonBlankLiteral("width check");
  nonBlankLiteral("  padded  ");
  nonBlankLiteral(both);
  expectTypeOf(nonBlankLiteral<"width check">)
    .parameter(0)
    .toEqualTypeOf<"width check">();
  expectTypeOf(nonBlankLiteral("width check")).toEqualTypeOf<NonBlankText>();
});

test("blank literals of every kind `trim` removes are refused", () => {
  // @ts-expect-error the empty text is blank
  nonBlankLiteral("");
  // @ts-expect-error spaces is blank
  nonBlankLiteral("  ");
  // @ts-expect-error a line break is blank
  nonBlankLiteral("\n");
  // @ts-expect-error a vertical tab is blank
  nonBlankLiteral("\v");
  // @ts-expect-error a form feed is blank
  nonBlankLiteral("\f");
  // @ts-expect-error a no-break space is blank
  nonBlankLiteral("\u00A0");
  // @ts-expect-error an ideographic space is blank
  nonBlankLiteral("\u3000");
  // @ts-expect-error a line separator is blank
  nonBlankLiteral("\u2028");
  // @ts-expect-error a byte order mark is blank
  nonBlankLiteral("\uFEFF");
  // @ts-expect-error mixed whitespace is blank
  nonBlankLiteral(" \t\u00A0\u3000");
  expectTypeOf(nonBlankLiteral<"\u00A0">)
    .parameter(0)
    .toBeNever();
});

test("a widened string and a union with a blank member are refused", () => {
  // @ts-expect-error a string that is no literal may be blank
  nonBlankLiteral(widened);
  // @ts-expect-error one member of the union is blank
  nonBlankLiteral(either);
  expectTypeOf(nonBlankLiteral<string>)
    .parameter(0)
    .toBeNever();
  expectTypeOf(nonBlankLiteral<"" | "x">)
    .parameter(0)
    .toBeNever();
});
