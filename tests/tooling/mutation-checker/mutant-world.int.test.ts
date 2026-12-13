// The native checker's decision on planted worlds: a mutant fails by its own file's errors, and by an importer's
// errors only when it changed the file's declaration, the one surface an importer reads.
import type { ChildProcess } from "node:child_process";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { join } from "node:path";
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import { spawnedChild } from "../../../tooling/src/floor/process/proc.ts";
import type { MutantEdit } from "../../../tooling/src/mutation-checker/index.ts";
import { MutantWorld } from "../../../tooling/src/mutation-checker/index.ts";
import type { Link } from "../_library-link.ts";
import { LINKS, PACKAGE_DIR, plantLinked } from "../_library-link.ts";

const WORLD = "tsconfig.json";
// Node publishes each spawned process on this channel, as `{ process }`, synchronously inside the spawn.
const CHILD_PROCESS_CHANNEL = "child_process";
const LIB = "src/lib.ts";
const MID = "src/mid.ts";
const APP = "src/app.ts";

const LIB_TEXT = ["export function make(start: number) {", "  return { count: start + 1 };", "}"].join("\n");

const TREE = {
  [WORLD]: plantedTsconfig({ lib: ["ESNext"] }),
  [LIB]: LIB_TEXT,
  // Two hops from the mutated file: the middle file only forwards the inferred shape, so only the last one breaks.
  [MID]: ['import { make } from "./lib.ts";', "export const made = make(1);"].join("\n"),
  [APP]: ['import { made } from "./mid.ts";', "export const shown = made.count.toFixed(2);"].join("\n"),
};

// Stryker's zero-based line and column of the first `find` in the planted lib file.
function edit(root: string, find: string, replacement: string): MutantEdit {
  const at = LIB_TEXT.indexOf(find);
  const before = LIB_TEXT.slice(0, at).split("\n");
  const line = before.length - 1;
  const column = before.at(-1)?.length ?? 0;
  return { fileName: join(root, LIB), replacement, location: { start: { line, column }, end: { line, column: column + find.length } } };
}

test("a mutant that keeps its file and declaration whole passes after reading only its own file", async ({ plantedTree }) => {
  const root = await plantedTree(TREE);
  using world = MutantWorld.open(root, WORLD);
  const verdict = world.judge(edit(root, "start + 1", "start - 1"));
  expect(verdict).toEqual({ errors: [], checked: [join(root, LIB)] });
});

test("a mutant with a type error in its own file fails on that file alone", async ({ plantedTree }) => {
  const root = await plantedTree(TREE);
  using world = MutantWorld.open(root, WORLD);
  const verdict = world.judge(edit(root, "start + 1", "start.length"));
  expect(verdict.checked).toEqual([join(root, LIB)]);
  expect(verdict.errors.map(({ fileName }) => fileName)).toEqual([join(root, LIB)]);
});

test("a mutant that changes its declaration fails on the importer it breaks, two imports away", async ({ plantedTree }) => {
  const root = await plantedTree(TREE);
  using world = MutantWorld.open(root, WORLD);
  const verdict = world.judge(edit(root, "start + 1", "String(start)"));
  expect(new Set(verdict.checked)).toEqual(new Set([LIB, MID, APP].map((file) => join(root, file))));
  expect(verdict.errors.map(({ fileName }) => fileName)).toEqual([join(root, APP)]);
});

// Neither reader imports the mutated file: each reads the shape it augments through a global, or through the module it augments.
const FLAGS = "src/flags.ts";
const HOST = "src/host.ts";
const READER = "src/reader.ts";
const FLAGS_VALUE = "{ dark: true }";
const augmenting = (augmentation: readonly string[]): string => [`export const FLAGS = ${FLAGS_VALUE};`, ...augmentation].join("\n");
const AUGMENTED_WORLDS = [
  {
    name: "a global",
    flags: augmenting(["declare global {", "  interface OrbFlags {", "    readonly current: typeof FLAGS;", "  }", "}"]),
    reader: "export const dark = (flags: OrbFlags): boolean => flags.current.dark;",
  },
  {
    name: "a module",
    flags: augmenting(['declare module "./host.ts" {', "  interface HostShape {", "    readonly current: typeof FLAGS;", "  }", "}"]),
    reader: ['import type { HostShape } from "./host.ts";', "export const dark = (host: HostShape): boolean => host.current.dark;"].join("\n"),
  },
] as const;

test.for(AUGMENTED_WORLDS)("a mutant whose break shows only through $name it augments fails on the reader", async ({ flags, reader }, { plantedTree }) => {
  const root = await plantedTree({ [WORLD]: plantedTsconfig({ lib: ["ESNext"] }), [FLAGS]: flags, [HOST]: "export interface HostShape {}", [READER]: reader });
  using world = MutantWorld.open(root, WORLD);
  const before = flags.slice(0, flags.indexOf(FLAGS_VALUE)).split("\n");
  const start = { line: before.length - 1, column: before.at(-1)?.length ?? 0 };
  const verdict = world.judge({
    fileName: join(root, FLAGS),
    replacement: "{}",
    location: { start, end: { ...start, column: start.column + FLAGS_VALUE.length } },
  });
  expect(verdict.errors.map(({ fileName }) => fileName)).toEqual([join(root, READER)]);
});

// A script file's declarations are global: the reader names its constant without importing anything.
const SCRIPT_TEXT = `const SCRIPT_FLAGS = ${FLAGS_VALUE};`;

test("a mutant in a script file fails on a reader that names its global", async ({ plantedTree }) => {
  const root = await plantedTree({
    [WORLD]: plantedTsconfig({ lib: ["ESNext"] }),
    [FLAGS]: SCRIPT_TEXT,
    [READER]: "export const dark = (): boolean => SCRIPT_FLAGS.dark;",
  });
  using world = MutantWorld.open(root, WORLD);
  const column = SCRIPT_TEXT.indexOf(FLAGS_VALUE);
  const verdict = world.judge({
    fileName: join(root, FLAGS),
    replacement: "{}",
    location: { start: { line: 0, column }, end: { line: 0, column: column + FLAGS_VALUE.length } },
  });
  expect(verdict.errors.map(({ fileName }) => fileName)).toEqual([join(root, READER)]);
});

// The mutated file only feeds the augmenting file; the reader imports neither, so only the augmentation's reach finds it.
const ROUTE = "src/route.ts";
const ROUTE_VALUE = '{ path: "/a" }';
const ROUTE_TEXT = `export const ROUTE = ${ROUTE_VALUE};`;

test("a mutant whose file feeds an augmenting importer fails on the augmentation's reader", async ({ plantedTree }) => {
  const root = await plantedTree({
    [WORLD]: plantedTsconfig({ lib: ["ESNext"] }),
    [ROUTE]: ROUTE_TEXT,
    [FLAGS]: ['import { ROUTE } from "./route.ts";', "declare global {", "  interface OrbRoutes {", "    readonly current: typeof ROUTE;", "  }", "}"].join(
      "\n",
    ),
    [READER]: "export const path = (routes: OrbRoutes): string => routes.current.path;",
  });
  using world = MutantWorld.open(root, WORLD);
  const column = ROUTE_TEXT.indexOf(ROUTE_VALUE);
  const verdict = world.judge({
    fileName: join(root, ROUTE),
    replacement: "{}",
    location: { start: { line: 0, column }, end: { line: 0, column: column + ROUTE_VALUE.length } },
  });
  expect(verdict.errors.map(({ fileName }) => fileName)).toEqual([join(root, READER)]);
});

// Inside an augmentation the augmented module's names are in scope with no import, so the augmenting file reads the
// mutated file's declaration without importing it.
const SHAPED_HOST = "export interface HostShape { readonly name: string }";

test("a mutant fails on a read inside an augmentation of its own file", async ({ plantedTree }) => {
  const root = await plantedTree({
    [WORLD]: plantedTsconfig({ lib: ["ESNext"] }),
    [HOST]: SHAPED_HOST,
    [FLAGS]: ["export const tag = 1;", 'declare module "./host.ts" {', "  interface HostShape {", '    readonly echo: HostShape["name"];', "  }", "}"].join(
      "\n",
    ),
  });
  using world = MutantWorld.open(root, WORLD);
  const column = SHAPED_HOST.indexOf("name");
  const verdict = world.judge({
    fileName: join(root, HOST),
    replacement: "nick",
    location: { start: { line: 0, column }, end: { line: 0, column: column + "name".length } },
  });
  expect(verdict.errors.map(({ fileName }) => fileName)).toEqual([join(root, FLAGS)]);
});

// Nothing holds the API once the constructor throws, so a world that cannot open must take its compiler process down with it.
test("a world whose config cannot be read closes the compiler process it started", async ({ plantedTree }) => {
  const root = await plantedTree(TREE);
  const spawned: ChildProcess[] = [];
  const take = (message: unknown): void => {
    const child = spawnedChild(message);
    if (child !== undefined) {
      spawned.push(child);
    }
  };
  subscribe(CHILD_PROCESS_CHANNEL, take);
  try {
    expect(() => MutantWorld.open(root, "missing/tsconfig.json")).toThrow(/tsconfig\.json/u);
  } finally {
    unsubscribe(CHILD_PROCESS_CHANNEL, take);
  }
  // Control: the failed open did start a compiler, so a leak is observable.
  expect(spawned).toHaveLength(1);
  const [compiler] = spawned;
  try {
    await expect.poll(() => compiler?.exitCode ?? compiler?.signalCode).not.toBeNull();
  } finally {
    compiler?.kill();
  }
});

// A world whose compiler died cannot release its snapshot, so its dispose throws; it must still close the API, which
// destroys the parent's pipes to the dead process.
test("a world whose compiler died still closes its API when its dispose throws", async ({ plantedTree }) => {
  const root = await plantedTree(TREE);
  const spawned: ChildProcess[] = [];
  const take = (message: unknown): void => {
    const child = spawnedChild(message);
    if (child !== undefined) {
      spawned.push(child);
    }
  };
  subscribe(CHILD_PROCESS_CHANNEL, take);
  const opened = new DisposableStack();
  let world: MutantWorld;
  try {
    world = opened.use(MutantWorld.open(root, WORLD));
  } finally {
    unsubscribe(CHILD_PROCESS_CHANNEL, take);
  }
  const [compiler] = spawned;
  expect(spawned).toHaveLength(1);
  compiler?.kill("SIGKILL");
  await expect.poll(() => compiler?.exitCode ?? compiler?.signalCode).not.toBeNull();
  // The release request meets the dead process's pipe.
  expect(() => opened.dispose()).toThrow(/EBADF|EPIPE/u);
  // A closed API refuses a request before it reaches the pipe; an open one would meet the dead pipe again.
  expect(() => world.judge(edit(root, "start + 1", "start - 1"))).toThrow(/SyncRpcChannel is closed/u);
});

test("a mutant outside the world's program passes unread", async ({ plantedTree }) => {
  const root = await plantedTree(TREE);
  using world = MutantWorld.open(root, WORLD);
  expect(world.judge({ ...edit(root, "start + 1", "start.length"), fileName: join(root, "elsewhere.ts") })).toEqual({ errors: [], checked: [] });
});

// A reader is one of the world's own sources by the program's answer: a workspace package linked through node_modules
// is read, and a dependency's source the store keeps outside every node_modules directory is not.
const LINKED_ENTRY = "index.ts";
const LINKED_USE = "src/uses.ts";
const LINKED_READ: Readonly<Record<Link, boolean>> = { workspace: true, dependency: false };

test.for(LINKS)("a global augmentation's readers take a %s's source only when it is the tree's own", async (link, { plantedTree }) => {
  const [global] = AUGMENTED_WORLDS;
  const root = await plantLinked(
    plantedTree,
    link,
    { name: "linked", types: LINKED_ENTRY, files: { [LINKED_ENTRY]: "export const linked = (flags: OrbFlags): boolean => flags.current.dark;" } },
    {
      [WORLD]: plantedTsconfig({ lib: ["ESNext"] }),
      [FLAGS]: global.flags,
      [READER]: global.reader,
      [LINKED_USE]: 'export { linked } from "linked";',
    },
  );
  using world = MutantWorld.open(root, WORLD);
  const before = global.flags.slice(0, global.flags.indexOf(FLAGS_VALUE)).split("\n");
  const start = { line: before.length - 1, column: before.at(-1)?.length ?? 0 };
  const verdict = world.judge({
    fileName: join(root, FLAGS),
    replacement: "{}",
    location: { start, end: { ...start, column: start.column + FLAGS_VALUE.length } },
  });
  expect(verdict.checked).toContain(join(root, READER));
  expect(verdict.checked.includes(join(root, PACKAGE_DIR[link], LINKED_ENTRY))).toBe(LINKED_READ[link]);
});
