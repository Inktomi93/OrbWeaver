import { imported } from "./elsewhere.ts";
import type { OnlyAType } from "./types.ts";

export function patterns({ a, b: renamed, c = 1, d: { e: [f, , g = 2] }, ...rest }: Shape, [h, ...tail]: readonly number[], plain = 0): void {}

export function outer(ctx: Context, deps: Deps): void {
  probe("ctx", "deps");
  const early = 1;
  {
    const ctx = canvas();
    probe("ctx", "deps");
  }
  for (const [index, item] of items) {
    probe("index", "item");
  }
  for (existing of items) {
    probe("existing");
  }
  try {
    run();
  } catch ({ message }) {
    probe("message");
  }
  const late = 2;
  items.map(function named(entry) {
    probe("named", "entry", "hoisted");
  });
  function hoisted(): void {}
}

probe("imported", "OnlyAType");
