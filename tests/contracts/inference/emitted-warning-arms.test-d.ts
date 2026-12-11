// Every warning code a resolver can emit has a branch in the emitted-warning schema that carries the same detail fields, so
// a `ResolvedWarning` branch added or reshaped without its schema branch fails here instead of being refused at runtime.
// @subject packages/contracts/src/inference/warnings.ts
import type { emittedWarningSchema, ResolvedWarning, WarningCode } from "@orb/contracts/inference";
import { expectTypeOf, test } from "vitest";
import type { z } from "zod";

// The detail fields a warning shape carries: the keys beyond `code` and `message` whose type is more than `undefined` (a
// shape states the details it does not carry as `?: never`, which reads as `undefined`).
type CarriedDetails<Shape> = {
  readonly [Key in keyof Shape]-?: Key extends "code" | "message" ? never : [Shape[Key]] extends [undefined] ? never : Key;
}[keyof Shape];

// The details the branches of `Union` that can carry `Code` carry.
type DetailsOfCode<Union, Code extends WarningCode> = Union extends { readonly code: infer Own } ? (Code extends Own ? CarriedDetails<Union> : never) : never;

// The codes whose detail fields differ between the two shapes, in either direction. The name of a differing code is the
// type error's message.
type CodesWithDifferentDetails<Left, Right> = {
  readonly [Code in WarningCode]: [DetailsOfCode<Left, Code>] extends [DetailsOfCode<Right, Code>]
    ? [DetailsOfCode<Right, Code>] extends [DetailsOfCode<Left, Code>]
      ? never
      : Code
    : Code;
}[WarningCode];

test("the emitted-warning schema carries the details each resolved warning code carries", () => {
  expectTypeOf<CodesWithDifferentDetails<z.output<typeof emittedWarningSchema>, ResolvedWarning>>().toBeNever();
});

// A code with no detail fields carries `never` on both sides of the comparison above, so a missing branch for it reads as equal.
test("the emitted-warning schema has a branch for every warning code", () => {
  expectTypeOf<Exclude<WarningCode, z.output<typeof emittedWarningSchema>["code"]>>().toBeNever();
});
