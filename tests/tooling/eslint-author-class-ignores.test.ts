// `authorClassIgnores` feeds `better-tailwindcss/no-unknown-classes` the classes the author sheets declare: every sheet
// a relative `@import` reaches, never a package import, each class anchored so it admits no longer name.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { authorClassIgnores } from "@orb/tooling/eslint";

test("collects classes through relative imports only, decoded and anchored", ({ scratch }) => {
  mkdirSync(join(scratch, "parts"), { recursive: true });
  writeFileSync(
    join(scratch, "entry.css"),
    '@import "tailwindcss";\n@import "./parts/card.css";\n@import url("./parts/loop.css");\n.entry-row { display: grid; }\n',
  );
  writeFileSync(join(scratch, "parts/card.css"), '@import "../entry.css";\n.card\\:wide { inline-size: 100%; }\n');
  writeFileSync(join(scratch, "parts/loop.css"), "@layer components { .loop-cell { color: red; } }\n");
  const ignores = authorClassIgnores([join(scratch, "entry.css")]).map((pattern) => new RegExp(pattern, "u"));
  expect(ignores).toHaveLength(3);
  const admitted = (name: string): boolean => ignores.some((ignore) => ignore.test(name));
  expect(["card:wide", "entry-row", "loop-cell", "card\\:wide"].map(admitted)).toEqual([true, true, true, false]);
});

test("an ignore admits its class and no longer name", ({ scratch }) => {
  writeFileSync(join(scratch, "entry.css"), ".row { display: flex; }\n");
  const [pattern] = authorClassIgnores([join(scratch, "entry.css")]);
  const ignore = new RegExp(pattern ?? "", "u");
  expect([ignore.test("row"), ignore.test("row-wide"), ignore.test("arrow")]).toEqual([true, false, false]);
});
