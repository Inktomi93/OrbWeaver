// @subject packages/kit/src/objects/index.ts
// A key chain is the typed pointer into a shape: a renamed or missing key is a compile error where the chain is named,
// and a read returns the leaf's own type rather than `unknown`.
import type { KeyChain } from "@orb/kit/objects";
import { valueAt } from "@orb/kit/objects";
import { expectTypeOf, test } from "vitest";

interface Root {
  readonly context: { readonly window: number; readonly settable?: { readonly max: number } };
  readonly input: readonly ("text" | "image")[];
  readonly tools?: { readonly parallel: boolean } | null;
}

test("a chain names only keys the root has, at any depth", () => {
  expectTypeOf<readonly ["context", "window"]>().toExtend<KeyChain<Root>>();
  expectTypeOf<readonly ["context", "settable", "max"]>().toExtend<KeyChain<Root>>();
  expectTypeOf<readonly ["input", number]>().toExtend<KeyChain<Root>>();
  expectTypeOf<readonly ["context", "windowEstimated"]>().not.toExtend<KeyChain<Root>>();
  expectTypeOf<readonly ["contxt", "window"]>().not.toExtend<KeyChain<Root>>();
  expectTypeOf<readonly ["input", "text"]>().not.toExtend<KeyChain<Root>>();
});

test("a read returns the leaf's own type", () => {
  const root: Root = { context: { window: 1 }, input: ["text"] };
  expectTypeOf(valueAt(root, ["context", "window"])).toEqualTypeOf<number | undefined>();
  expectTypeOf(valueAt(root, ["context", "settable"])).toEqualTypeOf<{ readonly max: number } | undefined>();
  expectTypeOf(valueAt(root, ["input", 0])).toEqualTypeOf<"text" | "image" | undefined>();
  // A stated null is a value the read keeps; a missing record on the way is only absence.
  expectTypeOf(valueAt(root, ["tools"])).toEqualTypeOf<{ readonly parallel: boolean } | null | undefined>();
  expectTypeOf(valueAt(root, ["tools", "parallel"])).toEqualTypeOf<boolean | undefined>();
  // @ts-expect-error a key the root does not have is no chain
  valueAt(root, ["context", "windowEstimated"]);
});
