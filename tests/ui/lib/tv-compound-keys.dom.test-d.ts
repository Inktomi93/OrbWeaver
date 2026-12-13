// A compound variant key that names a slot is read as a condition and writes nothing; the recipe factory's own type
// refuses it, both in a literal entry and in an entry list mapped over a scale. A slot's classes go under `class`.
import { CONTROL_SIZES, tv } from "@orb/ui/lib";
import { expectTypeOf, test } from "vitest";

const SLOTS = { root: "", input: "" };

test("a slot name beside a compound variant's conditions fails to compile", () => {
  const literal = tv({
    slots: SLOTS,
    variants: { size: { sm: {}, md: {} }, layout: { field: {}, inline: {} } },
    // @ts-expect-error `input` is a slot, not a variant of this recipe
    compoundVariants: [{ size: "sm", layout: "field", input: "order-first" }],
  });
  const mapped = tv({
    slots: SLOTS,
    variants: { size: { chip: {}, sm: {}, md: {}, lg: {} }, layout: { field: {}, inline: {} } },
    // @ts-expect-error `input` is a slot, not a variant of this recipe
    compoundVariants: CONTROL_SIZES.map((size) => ({ size, layout: "field" as const, input: "order-first" })),
  });
  expectTypeOf(literal).toBeFunction();
  expectTypeOf(mapped).toBeFunction();
});

test("a slot's classes under class compile", () => {
  const recipe = tv({
    slots: SLOTS,
    variants: { size: { chip: {}, sm: {}, md: {}, lg: {} }, layout: { field: {}, inline: {} } },
    compoundVariants: CONTROL_SIZES.map((size) => ({ size, layout: "field" as const, class: { input: "order-first" } })),
  });
  expectTypeOf(recipe().input).toBeFunction();
});
