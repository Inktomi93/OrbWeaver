// The 7.1 API session the graph and brand-flow open: a repeated request crosses to the compiler once, a request generator
// cannot run a batch of its own, and each file is homed in one world.
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { once } from "node:events";
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import type { Node } from "@typescript/native/ast";
import { SyntaxKind } from "@typescript/native/ast";
import type { APIRequestGenerator, Type } from "@typescript/native/sync";
import { API, all } from "@typescript/native/sync";
import { vi } from "vitest";
import type { CompilerEnding, CompilerStart } from "../../../tooling/src/unwired/engine/native.ts";
import {
  COMPILER_CHANNEL,
  COMPILER_ENDING_CHANNEL,
  compilerEndingOf,
  compilerStartOf,
  Flight,
  homeFiles,
  NativeWorld,
  WalkOverflow,
  walkNodes,
} from "../../../tooling/src/unwired/engine/native.ts";
import { allOf } from "../../../tooling/src/unwired/engine/resolve.ts";
import { LIB, WORLD } from "./_planted.ts";

const SPREADS = {
  [WORLD]: plantedTsconfig({ lib: LIB }),
  "packages/a/src/spreads.ts": [
    "export interface Source { readonly title: string }",
    "export interface Other { readonly name: string }",
    "export interface Target { readonly title: string; readonly name: string }",
    'const source: Source = { title: "t" };',
    'const other: Other = { name: "n" };',
    "export const first: Target = { ...source, ...other };",
    "export const second: Target = { ...source, ...other };",
    "export const third: Target = { ...source, ...other };",
    "export const titled = first.title + second.name;",
  ].join("\n"),
};

test("a request repeated in one round or a later batch crosses to the compiler once", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(SPREADS);
  using world = NativeWorld.open(root, WORLD);
  const [file] = world.files;
  const node = file?.statements[0] as Node;
  const sent = vi.spyOn(API.prototype, "batch");
  const ask = (): APIRequestGenerator<Type> => world.checker.getTypeAtLocation.gen(node);
  const [first, second] = world.batch([ask(), ask()]);
  const [later] = world.batch([ask()]);
  expect(sent.mock.calls.flat()).toHaveLength(1);
  expect(second?.id).toBe(first?.id);
  expect(later?.id).toBe(first?.id);
  sent.mockRestore();
});

test("a request generator that runs a batch of its own is refused, and the outer batch still settles", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(SPREADS);
  using world = NativeWorld.open(root, WORLD);
  const node = world.files[0]?.statements[0] as Node;
  function* nested(): APIRequestGenerator<Type> {
    world.batch([world.checker.getTypeAtLocation.gen(node)]);
    return yield* world.checker.getTypeAtLocation.gen(node);
  }
  function* releasing(): APIRequestGenerator<Type> {
    world.releaseAnswers();
    return yield* world.checker.getTypeAtLocation.gen(node);
  }
  expect(() => world.batch([nested()])).toThrow(/NativeWorld\.batch ran inside a request generator/u);
  expect(() => world.batch([releasing()])).toThrow(/NativeWorld\.releaseAnswers ran inside a request generator/u);
  // positive control: the same ask from outside a generator settles once the refusal has unwound
  expect(world.batch([world.checker.getTypeAtLocation.gen(node)])[0]?.id).toEqual(expect.any(Number));
});

test("a flight runs once for every share that joins it, and the first join carries its rounds", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(SPREADS);
  using world = NativeWorld.open(root, WORLD);
  const node = world.files[0]?.statements[0] as Node;
  let flown = 0;
  const flight = new Flight(function* (): APIRequestGenerator<number> {
    flown += 1;
    const type = yield* world.checker.getTypeAtLocation.gen(node);
    return (yield* world.checker.getPropertiesOfType.gen(type)).length;
  });
  function* joining(): APIRequestGenerator<number> {
    return (yield* flight.join()) + 1;
  }
  const { results, costs } = world.batchShares([flight.join(), joining()], 0);
  expect(results).toEqual([1, 2]);
  expect(costs.map(({ steps }) => steps)).toEqual([2, 0]);
  expect(world.batch([flight.join()])).toEqual([1]);
  expect(flown).toBe(1);
});

test("a flight that throws throws into every join, waiting or later, and leaves none waiting", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(SPREADS);
  using world = NativeWorld.open(root, WORLD);
  const node = world.files[0]?.statements[0] as Node;
  const thrown = new Error("the flight failed");
  let flown = 0;
  const flight = new Flight(function* (): APIRequestGenerator<number> {
    flown += 1;
    yield* world.checker.getTypeAtLocation.gen(node);
    throw thrown;
  });
  function* caught(): APIRequestGenerator<unknown> {
    try {
      return yield* flight.join();
    } catch (error) {
      return error;
    }
  }
  expect(world.batchShares([caught(), caught()], 0).results).toEqual([thrown, thrown]);
  expect(() => world.batch([flight.join()])).toThrow(thrown);
  expect(flown).toBe(1);
});

test("a flight that joins itself, directly or through another flight, throws a named error", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(SPREADS);
  using world = NativeWorld.open(root, WORLD);
  const node = world.files[0]?.statements[0] as Node;
  const itself: Flight<number> = new Flight(function* (): APIRequestGenerator<number> {
    yield* world.checker.getTypeAtLocation.gen(node);
    return yield* itself.join();
  });
  const first: Flight<number> = new Flight(() => second.join());
  const second: Flight<number> = new Flight(() => first.join());
  const cycle = /a flight joined itself, directly or through another flight/u;
  expect(() => world.batch([itself.join()])).toThrow(cycle);
  expect(() => world.batchShares([first.join(), second.join()], 0)).toThrow(cycle);
  // a later join throws the same error and never resumes the abandoned walk
  expect(() => world.batch([itself.join()])).toThrow(cycle);
  expect(() => world.batch([second.join()])).toThrow(cycle);
  // positive control: the world still answers once the cycles have unwound
  expect(world.batch([world.checker.getTypeAtLocation.gen(node)])[0]?.id).toEqual(expect.any(Number));
});

test("a batch that throws ends every generator it held, so a compiler a share holds with `using` closes", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(SPREADS);
  using world = NativeWorld.open(root, WORLD);
  const node = world.files[0]?.statements[0] as Node;
  const thrown = new Error("a share failed");
  const started: CompilerStart[] = [];
  const ended: CompilerEnding[] = [];
  const take = (message: unknown): void => {
    const start = compilerStartOf(message);
    if (start !== undefined) {
      started.push(start);
    }
  };
  const end = (message: unknown): void => {
    const ending = compilerEndingOf(message);
    if (ending !== undefined) {
      ended.push(ending);
    }
  };
  // the share's own compiler, held by a generator that waits on an `all`, so only its child sits in the round
  function* holding(): APIRequestGenerator<number> {
    using beside = world.openBeside(WORLD);
    const [count] = yield* all(
      (function* (): APIRequestGenerator<number> {
        const type = yield* world.checker.getTypeAtLocation.gen(node);
        return (yield* world.checker.getPropertiesOfType.gen(type)).length;
      })(),
    );
    return count + beside.files.length;
  }
  function* failing(): APIRequestGenerator<number> {
    yield* world.checker.getTypeAtLocation.gen(node);
    throw thrown;
  }
  subscribe(COMPILER_CHANNEL, take);
  subscribe(COMPILER_ENDING_CHANNEL, end);
  try {
    expect(() => world.batchShares([holding(), failing()], 0)).toThrow(thrown);
  } finally {
    unsubscribe(COMPILER_CHANNEL, take);
    unsubscribe(COMPILER_ENDING_CHANNEL, end);
  }
  expect(started).toHaveLength(1);
  expect(ended.map(({ process }) => process.pid)).toEqual(started.map(({ process }) => process.pid));
});

test("a batch whose abandoned generator fails to clean up throws its own error and logs the cleanup's", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(SPREADS);
  using world = NativeWorld.open(root, WORLD);
  const node = world.files[0]?.statements[0] as Node;
  const thrown = new Error("a share failed");
  const logged: string[] = [];
  world.onCleanupFailure = (line): void => {
    logged.push(line);
  };
  // a held resource whose disposal throws, as a world whose compiler died does
  function* dirty(): APIRequestGenerator<number> {
    using _held = {
      [Symbol.dispose](): void {
        throw new Error("the held compiler is gone");
      },
    };
    const type = yield* world.checker.getTypeAtLocation.gen(node);
    return (yield* world.checker.getPropertiesOfType.gen(type)).length;
  }
  function* failing(): APIRequestGenerator<number> {
    yield* world.checker.getTypeAtLocation.gen(node);
    throw thrown;
  }
  const caught = ((): unknown => {
    try {
      world.batchShares([dirty(), failing()], 0);
      return null;
    } catch (error) {
      return error;
    }
  })();
  expect(caught).toBe(thrown);
  expect(logged).toEqual([expect.stringContaining("the held compiler is gone")]);
});

// A walk's callback that recurses past the call stack is named by the node the walk gave it: its file, kind and
// position, with the overflow as the cause.
test("a walk whose callback overflows the call stack names the node it was at", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(SPREADS);
  using world = NativeWorld.open(root, WORLD);
  const [file] = world.files;
  if (file === undefined) {
    throw new Error("the planted world holds no file");
  }
  const deeper = (): number => deeper() + 1;
  const thrown = ((): unknown => {
    try {
      walkNodes([file], (node) => node.kind !== SyntaxKind.VariableStatement || deeper() > 0);
      return null;
    } catch (error) {
      return error;
    }
  })();
  expect(thrown).toBeInstanceOf(WalkOverflow);
  expect(thrown instanceof Error ? thrown.message : null).toMatch(
    new RegExp(`${file.fileName} pos=\\d+ end=\\d+ ${SyntaxKind[SyntaxKind.VariableStatement]} `, "u"),
  );
  expect(thrown instanceof Error ? thrown.cause : null).toBeInstanceOf(RangeError);
});

// The walk's most repeated asks keep their answers in the world's own tables: a repeat in a later batch is a table read
// and reaches the batch runner not at all, where the checker's own request reaches it as a memo hit. Releasing the
// answers drops the tables with the memo.
test("a type's properties, a named property and a symbol's type asked again in a later batch never reach the runner", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const root = await plantedTree(SPREADS);
  using world = NativeWorld.open(root, WORLD);
  const [file] = world.files;
  if (file === undefined) {
    throw new Error("the planted spreads file is missing");
  }
  const { fileName } = file;
  const at = file.text.indexOf("first:");
  const [typed] = world.batch([world.checker.getTypeAtPosition.gen(fileName, at)]);
  if (typed === undefined) {
    throw new Error("the planted `first` has no type");
  }
  const target = typed;
  function* asks(): APIRequestGenerator<number> {
    const properties = yield* world.propertiesOfTypeOf(target);
    const title = yield* world.propertyNamedOf(target, "title");
    const missing = yield* world.propertyNamedOf(target, "absent");
    const titleType = title === undefined ? undefined : yield* world.typeOfSymbolOf(title);
    return properties.length + (missing === undefined ? 0 : 1) + (titleType === undefined ? 0 : 1);
  }
  const reaching = (run: () => unknown): number => {
    const before = world.stats;
    run();
    const after = world.stats;
    return after.sent - before.sent + (after.memoHits - before.memoHits);
  };
  expect(reaching(() => world.batch([asks()]))).toBeGreaterThan(0);
  expect(world.batch([asks()])).toEqual([3]);
  expect(reaching(() => world.batch([asks()]))).toBe(0);
  // positive control: the checker's own request asked again reaches the runner, answered from its memo
  expect(reaching(() => world.batch([world.checker.getPropertyOfType.gen(target, "title")]))).toBe(1);
  world.releaseAnswers();
  expect(reaching(() => world.batch([asks()]))).toBeGreaterThan(0);
});

// A source file's answer is its whole syntax tree in one buffer. The answer memo never keeps one, so a pass that
// resolves declarations in many library files holds no file's buffer past the round that fetched it.
test("a source file fetched through a batch is not kept in the answer memo", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(SPREADS);
  using world = NativeWorld.open(root, WORLD);
  const own = new Set(world.files.map(({ fileName }) => fileName));
  const library = world.program.getSourceFileNames().filter((name) => !own.has(name));
  const kept = (): number => world.gauges.get("answers")?.() ?? 0;
  world.releaseAnswers();
  const before = world.stats.sent;
  world.batch(library.map((name) => world.program.getSourceFile.gen(name)));
  expect(world.stats.sent - before).toBeGreaterThan(0);
  expect(kept()).toBe(0);
  // positive control: a type answer is kept
  const [file] = world.files;
  world.batch([world.checker.getTypeAtLocation.gen(file?.statements[0] as Node)]);
  expect(kept()).toBe(1);
});

// A profiled run reads the compiler totals of every world open beside its own; one whose compiler died answers no
// request, so its totals stand as last read. Closing it folds them into the world that opened it first, then the API's
// own close fails on the dead compiler, as a session logs it.
test("a world opened beside another whose compiler died keeps its totals and closes", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(SPREADS);
  using merged = NativeWorld.open(root, WORLD, new Set(), true);
  const starts: CompilerStart[] = [];
  const take = (message: unknown): void => {
    const start = compilerStartOf(message);
    if (start !== undefined) {
      starts.push(start);
    }
  };
  subscribe(COMPILER_CHANNEL, take);
  const beside = ((): NativeWorld => {
    try {
      return merged.openBeside(WORLD);
    } finally {
      unsubscribe(COMPILER_CHANNEL, take);
    }
  })();
  const [file] = beside.files;
  beside.batch([beside.checker.getTypeAtLocation.gen(file?.statements[0] as Node)]);
  const asked = beside.timing().requestCount;
  const [compiler] = starts;
  if (compiler === undefined) {
    throw new Error("the beside world published no compiler");
  }
  compiler.process.kill("SIGKILL");
  await once(compiler.process, "exit");
  const open = merged.timing().requestCount;
  const closing = ((): unknown => {
    try {
      beside[Symbol.dispose]();
      return null;
    } catch (error) {
      return error;
    }
  })();
  expect(asked).toBeGreaterThan(0);
  expect(closing).toBeInstanceOf(Error);
  expect({ open: open >= asked, closed: merged.timing().requestCount >= asked }).toEqual({ open: true, closed: true });
});

// The whole-tree params run overflowed the stack here: an `all` whose children settle without a round trip (a memo hit,
// or a request generator that asks nothing, as `handleKey` on a library handle does) resumed its parent inside the
// child's frame, so a loop of such asks nested frames per iteration.
test("a generator that runs many asks the batch answers at once settles without growing the stack", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(SPREADS);
  using world = NativeWorld.open(root, WORLD);
  const node = world.files[0]?.statements[0] as Node;
  const ask = (): APIRequestGenerator<Type> => world.checker.getTypeAtLocation.gen(node);
  const [warm] = world.batch([ask()]);
  // an empty `allOf` sends no request, as a walk over no declarations does
  function* asksNothing(): APIRequestGenerator<number> {
    return (yield* allOf<number>([])).length + 1;
  }
  const steps = 100_000;
  function* sequential(): APIRequestGenerator<number> {
    let total = 0;
    for (let step = 0; step < steps; step++) {
      const [type, one] = yield* all(ask(), asksNothing());
      total += type.id === warm?.id ? one : 0;
    }
    return total;
  }
  expect(world.batch([sequential()])).toEqual([steps]);
});

// A batch settles one hop of every generator per round, its requests paged under the wire's limit, so a batch of more
// generators than one page holds still costs its chain's depth in rounds. Each generator asks the same two-hop chain at
// its own position of a long file, so no first hop comes from the memo.
const ASKED_POSITIONS = 12_000;
const LONG_FILE = {
  [WORLD]: plantedTsconfig({ lib: LIB }),
  "packages/a/src/long.ts": Array.from({ length: ASKED_POSITIONS / 10 }, (_, at) => `export const value${String(at)} = ${String(at)};`).join("\n"),
};

test("a batch's rounds follow its chain's depth, not how many generators it holds", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(LONG_FILE);
  using world = NativeWorld.open(root, WORLD);
  const [file] = world.files;
  if (file === undefined || file.end < ASKED_POSITIONS) {
    throw new Error("the planted long file is missing or shorter than the positions asked");
  }
  const { fileName } = file;
  function* twoHops(position: number): APIRequestGenerator<number> {
    const type = yield* world.checker.getTypeAtPosition.gen(fileName, position);
    return type === undefined ? 0 : (yield* world.checker.getNonNullableType.gen(type)).id;
  }
  const roundsOf = (positions: readonly number[]): number => {
    world.releaseAnswers();
    const before = world.stats.rounds;
    world.batch(positions.map((position) => twoHops(position)));
    return world.stats.rounds - before;
  };
  const one = roundsOf([0]);
  expect(one).toBeGreaterThan(1);
  expect(roundsOf(Array.from({ length: ASKED_POSITIONS }, (_, at) => at))).toBe(one);
});

test("each file is homed in the first world that names it a root, else the first that holds it", { timeout: 120_000 }, async ({ plantedTree }) => {
  const worlds = ["packages/b/tsconfig.json", WORLD, "tsconfig.json"];
  const root = await plantedTree({
    [WORLD]: plantedTsconfig({ lib: LIB }),
    "packages/b/tsconfig.json": plantedTsconfig({ lib: LIB }),
    "tsconfig.json": plantedTsconfig({ lib: LIB, include: ["packages/*/src", "tests"] }),
    "packages/a/src/shape.ts": "export interface Shape { readonly title: string }",
    "packages/b/src/use.ts": 'import type { Shape } from "../../a/src/shape.ts";\nexport const read = (shape: Shape): string => shape.title;',
    "tests/use.test.ts": 'import type { Shape } from "../packages/a/src/shape.ts";\nexport const read = (shape: Shape): string => shape.title;',
  });
  const homes = homeFiles(worlds, NativeWorld.fileLists(root, worlds));
  expect(homes.get(WORLD)).toEqual(new Set(["packages/a/src/shape.ts"]));
  expect(homes.get("packages/b/tsconfig.json")).toEqual(new Set(["packages/b/src/use.ts"]));
  expect(homes.get("tsconfig.json")).toEqual(new Set(["tests/use.test.ts"]));
});
