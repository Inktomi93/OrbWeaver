---
kind: tooling
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 2,1,0,1,2
plan: typed-enforcers
---

# A compound variant key that names a slot is refused

## What

In a `tv()` recipe a slot name written beside a compound variant's conditions is read as a condition, so the classes never apply and nothing fails. The stacked number field carried that mistake. A check of every recipe in `packages/ui/src` and `packages/client/src` finds no other instance today.

## Why

The mistake is silent: the style is simply absent, and it took a walk finding to see it.

## Done when

A lint rule or a test over every `tv()` export refuses a compound variant key that is not a variant of that recipe, with a planted control, on at zero.

## Evidence

The compiler already refuses the shape. tailwind-variants 4.1 types the `compoundVariants` option through `ExactCompoundArray`, which rejects any key that is not a variant of the recipe. A probe recipe planted under `packages/ui/src/primitives/` failed `pnpm typecheck packages/ui/tsconfig.json` on both the literal and the mapped form:

```ts
export const probeLiteral = tv({
  slots: { root: "a", input: "b" },
  variants: { size: { sm: {}, md: {} }, layout: { field: {}, inline: {} } },
  compoundVariants: [{ size: "sm", layout: "field", input: "x" }],
});

export const probeMapped = tv({
  slots: { root: "a", input: "b" },
  variants: { size: { chip: {}, sm: {}, md: {}, lg: {} }, layout: { field: {}, inline: {} } },
  compoundVariants: CONTROL_SIZES.map((size) => ({ size, layout: "field" as const, input: "x" })),
});
```

```text
variants.ts(6,53): error TS2322: Type 'string' is not assignable to type 'never'.
variants.ts(12,3): error TS2322: ... is not assignable to type '{ input?: never; }'.
```

The same probe with the slot under `class` compiled. `tests/ui/lib/tv-compound-keys.dom.test-d.ts` holds both refusals as `@ts-expect-error` cases beside a compiling `class` case. Loosening the `tv` declaration in `packages/ui/src/lib/class-merge.ts` to an untyped options parameter turned both directives into TS2578 under `pnpm typecheck tsconfig.tests-dom.json`, so the test fails when the library or the wrapper stops refusing the key.
