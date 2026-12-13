// `orb/no-structural-match-on-private-class` refuses a structural matcher whose received value the checker types as an
// instance of a class with `#private` members, where a failing match throws on the private member instead of showing
// the mismatch. The repository config runs it on every typed test file.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import ts from "typescript";
import tseslint from "typescript-eslint";
import { privateClassMatchRule } from "../../tooling/src/eslint/private-class-match.ts";
import { levelOf, resolvedConfig } from "./_eslint-config.ts";

const RULE = "orb/no-structural-match-on-private-class";
const FILE = "tests/server/probe/route.test.ts";

const PRELUDE = [
  "interface Matchers {",
  "  toEqual(expected: unknown): void;",
  "  toStrictEqual(expected: unknown): void;",
  "  toMatchObject(expected: object): void;",
  "  toBe(expected: unknown): void;",
  "  readonly not: Matchers;",
  "  readonly resolves: Matchers;",
  "}",
  // vitest types an asymmetric matcher as `any`, so only its argument says what it names.
  "declare const expect: { <T>(value: T): Matchers; soft<T>(value: T): Matchers; objectContaining<T>(expected: T): any; arrayContaining<T>(expected: readonly T[]): any };",
  "class Route {",
  "  readonly #facts: { readonly api: string };",
  "  constructor(api: string) {",
  "    this.#facts = { api };",
  "  }",
  "  get api(): string {",
  "    return this.#facts.api;",
  "  }",
  "}",
  "class PinnedRoute extends Route {}",
  "class Box<T> {",
  "  readonly #held: T;",
  "  constructor(held: T) {",
  "    this.#held = held;",
  "  }",
  "  get held(): T {",
  "    return this.#held;",
  "  }",
  "}",
  "class Plain {",
  "  private readonly api = 'a';",
  "  read(): string {",
  "    return this.api;",
  "  }",
  "}",
  "class Failure {",
  "  readonly kind: string;",
  "  readonly #items: readonly string[];",
  "  constructor(kind: string, items: readonly string[]) {",
  "    this.kind = kind;",
  "    this.#items = items;",
  "  }",
  "  get items(): readonly string[] {",
  "    return this.#items;",
  "  }",
  "}",
  // Its private state is mirrored member for member by its own public fields, so a match on those fields sees all of it.
  "class Mirror {",
  "  readonly #pair: { readonly a: string };",
  "  readonly a: string;",
  "  constructor(a: string) {",
  "    this.#pair = { a };",
  "    this.a = this.#pair.a;",
  "  }",
  "  read(): { readonly a: string } {",
  "    return this.#pair;",
  "  }",
  "}",
  "declare const mirror: Mirror;",
  "declare const route: Route;",
  "declare const failure: Failure;",
].join("\n");

function lint(root: string, source: string): readonly string[] {
  const text = `${PRELUDE}\n${source}\nexport {};`;
  mkdirSync(dirname(join(root, FILE)), { recursive: true });
  writeFileSync(join(root, FILE), text);
  const options: ts.CompilerOptions = { strict: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, noEmit: true, types: [] };
  const program = ts.createProgram({ rootNames: [join(root, FILE)], options });
  const found = new Linter({ cwd: root }).verify(
    text,
    {
      files: ["**/*.ts"],
      plugins: { orb: { rules: { "no-structural-match-on-private-class": privateClassMatchRule } } },
      languageOptions: { parser: tseslint.parser, parserOptions: { programs: [program], project: false, projectService: false } },
      rules: { [RULE]: "error" },
    },
    { filename: join(root, FILE) },
  );
  expect(found).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.map(({ message }) => message);
}

test.for([
  { name: "toEqual on an instance", source: "expect(route).toEqual({ api: 'a' });", refused: true },
  { name: "toStrictEqual between instances", source: "expect(route).toStrictEqual(new Route('b'));", refused: true },
  { name: "toEqual between instances whose private state differs", source: "expect(failure).toEqual(new Failure('x', ['a']));", refused: true },
  { name: "toMatchObject on a new instance", source: "expect(new Route('a')).toMatchObject({ api: 'a' });", refused: true },
  { name: "a negated matcher", source: "expect(route).not.toEqual({ api: 'b' });", refused: true },
  { name: "a soft expectation", source: "expect.soft(route).toEqual({ api: 'a' });", refused: true },
  { name: "a resolved promise of an instance", source: "declare const later: Promise<Route>;\nexpect(later).resolves.toEqual({ api: 'a' });", refused: true },
  { name: "a subclass instance", source: "declare const pinned: PinnedRoute;\nexpect(pinned).toMatchObject({ api: 'a' });", refused: true },
  { name: "a generic class instance", source: "declare const box: Box<number>;\nexpect(box).toEqual({ held: 1 });", refused: true },
  { name: "a nullable instance", source: "declare const maybe: Route | null;\nexpect(maybe).toEqual({ api: 'a' });", refused: true },
  { name: "a list of instances", source: "declare const routes: readonly Route[];\nexpect(routes).toEqual([{ api: 'a' }]);", refused: true },
  { name: "a getter beside an own field", source: "expect(failure).toMatchObject({ kind: 'x', items: [] });", refused: true },
  {
    name: "an instance held in an object field, matched by its getter",
    source: "expect({ f: failure }).toMatchObject({ f: { items: ['b'] } });",
    refused: true,
  },
  {
    name: "an instance held in an object field, matched by an instance",
    source: "expect({ f: failure }).toEqual({ f: new Failure('x', ['z']) });",
    refused: true,
  },
  {
    name: "a list of objects that hold an instance",
    source: "declare const held: readonly { readonly f: Failure }[];\nexpect(held).toEqual([{ f: { items: [] } }]);",
    refused: true,
  },
  {
    name: "a map of instances",
    source: "declare const byName: Map<string, Failure>;\nexpect(byName).toEqual(new Map([['a', new Failure('x', [])]]));",
    refused: true,
  },
  { name: "a getter named through objectContaining", source: "expect(failure).toEqual(expect.objectContaining({ items: ['b'] }));", refused: true },
  {
    name: "a getter named through arrayContaining",
    source: "declare const routes: readonly Route[];\nexpect(routes).toEqual(expect.arrayContaining([{ api: 'a' }]));",
    refused: true,
  },
  { name: "an instance in an object field, matched by its own field", source: "expect({ f: failure }).toMatchObject({ f: { kind: 'x' } });", refused: false },
  { name: "an own field named through objectContaining", source: "expect(failure).toEqual(expect.objectContaining({ kind: 'x' }));", refused: false },
  { name: "an own public field of the instance", source: "expect(failure).toMatchObject({ kind: 'x' });", refused: false },
  { name: "instances whose own fields mirror their private state", source: "expect(mirror).toEqual(new Mirror('x'));", refused: false },
  {
    name: "fields holding instances whose own fields mirror their private state",
    source: "expect({ m: mirror }).toEqual({ m: new Mirror('x') });",
    refused: false,
  },
  { name: "an empty list of instances", source: "declare const routes: readonly Route[];\nexpect(routes).toEqual([]);", refused: false },
  { name: "a public read of the instance", source: "expect(route.api).toEqual('a');", refused: false },
  { name: "an identity matcher on the instance", source: "expect(route).toBe(route);", refused: false },
  { name: "a class with only TypeScript private members", source: "expect(new Plain()).toEqual(new Plain());", refused: false },
  { name: "a plain object", source: "expect({ api: 'a' }).toEqual({ api: 'a' });", refused: false },
  // A recursive alias reaches itself through its arms and elements; the walk must end.
  {
    name: "a self-referencing value type",
    source: "type Json = string | number | null | readonly Json[];\ndeclare const json: Json;\nexpect(json).toEqual([]);",
    refused: false,
  },
  {
    name: "a self-referencing type that holds an instance",
    source: "type Nest = Route | readonly Nest[];\ndeclare const nest: Nest;\nexpect(nest).toEqual([{ api: 'a' }]);",
    refused: true,
  },
])("the rule judges $name", ({ source, refused }, { scratch }) => {
  expect(lint(scratch, source).map((message) => message.includes("`#private` fields"))).toEqual(refused ? [true] : []);
});

test("the repository config refuses the matcher in a typed test file", async () => {
  const root = join(import.meta.dirname, "../..");
  const { rules } = await resolvedConfig(
    new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: root }),
    join(root, "tests/server/probe/route.test.ts"),
  );
  expect(levelOf(rules[RULE])).toBe(2);
});
