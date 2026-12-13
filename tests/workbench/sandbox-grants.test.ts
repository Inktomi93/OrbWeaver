// @subject packages/workbench/src/sandbox-grants.ts
// The read grants a workbench child starts with, built from module resolution over each shipped install layout: a
// pnpm install on Windows, and the release image's hoisted node_modules with its workspace links at the filesystem
// root. Each grant is a package's exact install link or the directory it resolves to, never a directory that holds a
// link pointing up, and a set that cannot be built refuses instead of widening.
import path from "node:path";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ModuleLayout } from "#workbench/sandbox-grants.ts";
import { buildLaunch, SandboxGrantError } from "#workbench/sandbox-grants.ts";

interface FakePackage {
  readonly dependencies?: readonly string[];
  readonly devDependencies?: readonly string[];
}

// An install as a map of package directories by real path, plus the links that point at them.
function layoutOf(platform: typeof path, packages: Record<string, FakePackage>, links: Record<string, string>): ModuleLayout {
  const realpath = (target: string): string => {
    for (const [link, real] of Object.entries(links)) {
      if (target === link || target.startsWith(`${link}${platform.sep}`)) {
        return `${real}${target.slice(link.length)}`;
      }
    }
    return target;
  };
  return {
    path: platform,
    nodePath: platform === path.win32 ? "C:\\Program Files\\nodejs\\node.exe" : "/usr/local/bin/node",
    exists: (target) => realpath(target) in packages,
    realpath,
    dependencies: (directory, development): readonly string[] => {
      const declared = packages[directory];
      return [...(declared?.dependencies ?? []), ...(development ? (declared?.devDependencies ?? []) : [])];
    },
  };
}

const grantsOf = (execArgv: readonly string[]): string[] =>
  execArgv.filter((flag) => flag.startsWith("--allow-fs-read=")).map((flag) => flag.slice("--allow-fs-read=".length));

const WIN = "C:\\orb";
const windowsPnpm = layoutOf(
  path.win32,
  {
    [`${WIN}\\packages\\workbench`]: {},
    [`${WIN}\\packages\\plugin-toolchain`]: { dependencies: ["typescript", "zod"], devDependencies: ["@orb/contracts", "@types/node"] },
    [`${WIN}\\packages\\contracts`]: { dependencies: ["zod"] },
    [`${WIN}\\node_modules\\.pnpm\\just-bash@3.6.1\\node_modules\\just-bash`]: { dependencies: ["diff", "run", "typescript"] },
    [`${WIN}\\node_modules\\.pnpm\\diff@8.0.4\\node_modules\\diff`]: {},
    [`${WIN}\\node_modules\\.pnpm\\zod@4.6.7\\node_modules\\zod`]: {},
    [`${WIN}\\node_modules\\.pnpm\\typescript@6.0.3\\node_modules\\typescript`]: {},
    [`${WIN}\\node_modules\\.pnpm\\@types+node@26.0.0\\node_modules\\@types\\node`]: {},
  },
  {
    [`${WIN}\\packages\\workbench\\node_modules\\just-bash`]: `${WIN}\\node_modules\\.pnpm\\just-bash@3.6.1\\node_modules\\just-bash`,
    [`${WIN}\\packages\\workbench\\node_modules\\zod`]: `${WIN}\\node_modules\\.pnpm\\zod@4.6.7\\node_modules\\zod`,
    [`${WIN}\\node_modules\\.pnpm\\just-bash@3.6.1\\node_modules\\diff`]: `${WIN}\\node_modules\\.pnpm\\diff@8.0.4\\node_modules\\diff`,
    [`${WIN}\\node_modules\\@orb\\plugin-toolchain`]: `${WIN}\\packages\\plugin-toolchain`,
    [`${WIN}\\packages\\plugin-toolchain\\node_modules\\@orb\\contracts`]: `${WIN}\\packages\\contracts`,
    // The root's hoisted copy, which Node's upward lookup from just-bash would reach.
    [`${WIN}\\node_modules\\typescript`]: `${WIN}\\node_modules\\.pnpm\\typescript@6.0.3\\node_modules\\typescript`,
    [`${WIN}\\packages\\plugin-toolchain\\node_modules\\@types\\node`]: `${WIN}\\node_modules\\.pnpm\\@types+node@26.0.0\\node_modules\\@types\\node`,
    [`${WIN}\\packages\\plugin-toolchain\\node_modules\\typescript`]: `${WIN}\\node_modules\\.pnpm\\typescript@6.0.3\\node_modules\\typescript`,
    [`${WIN}\\packages\\plugin-toolchain\\node_modules\\zod`]: `${WIN}\\node_modules\\.pnpm\\zod@4.6.7\\node_modules\\zod`,
    [`${WIN}\\packages\\contracts\\node_modules\\zod`]: `${WIN}\\node_modules\\.pnpm\\zod@4.6.7\\node_modules\\zod`,
  },
);

test("a Windows pnpm install grants the bash child each exact link and real directory, with backslash paths", () => {
  const launch = buildLaunch("bash", `${WIN}\\packages\\workbench\\src`, windowsPnpm);
  expect(launch.entry).toBe(`${WIN}\\packages\\workbench\\src\\bash-child.ts`);
  expect(launch.execArgv).toEqual(expect.arrayContaining(["--permission", "--no-experimental-sqlite", "--disallow-code-generation-from-strings"]));
  expect(nonEmpty(launch.execArgv).filter((flag) => /^--allow-(?!fs-read=)/u.test(flag))).toEqual([]);
  // `--import` reads a URL, so a bare drive path would fail every start on Windows.
  expect(launch.execArgv).toContain("--import=file:///C:/orb/packages/workbench/src/sandbox-preload.ts");
  // `run` is declared but not installed, and `typescript` is declared, dropped by the overrides and still hoisted at
  // the root; neither is granted, and the toolchain stays out of the bash child.
  expect(grantsOf(launch.execArgv)).toEqual([
    `${WIN}\\packages\\workbench\\src`,
    `${WIN}\\packages\\workbench\\package.json`,
    `${WIN}\\packages\\workbench\\node_modules\\just-bash`,
    `${WIN}\\node_modules\\.pnpm\\just-bash@3.6.1\\node_modules\\just-bash`,
    `${WIN}\\node_modules\\.pnpm\\just-bash@3.6.1\\node_modules\\diff`,
    `${WIN}\\node_modules\\.pnpm\\diff@8.0.4\\node_modules\\diff`,
    `${WIN}\\packages\\workbench\\node_modules\\zod`,
    `${WIN}\\node_modules\\.pnpm\\zod@4.6.7\\node_modules\\zod`,
  ]);
});

test("a workspace package is granted its src and manifest, never the directory whose node_modules links point up", () => {
  const grants = grantsOf(buildLaunch("check", `${WIN}\\packages\\workbench\\src`, windowsPnpm).execArgv);
  expect(grants).toEqual(
    expect.arrayContaining([
      `${WIN}\\node_modules\\@orb\\plugin-toolchain`,
      `${WIN}\\packages\\plugin-toolchain\\src`,
      `${WIN}\\packages\\plugin-toolchain\\package.json`,
      `${WIN}\\packages\\plugin-toolchain\\node_modules\\@orb\\contracts`,
      `${WIN}\\packages\\contracts\\src`,
      `${WIN}\\node_modules\\.pnpm\\typescript@6.0.3\\node_modules\\typescript`,
    ]),
  );
  // A type-declaration package a workspace lists for development holds no code the child loads.
  expect(nonEmpty(grants).filter((grant) => grant.includes("@types"))).toEqual([]);
  for (const refused of [WIN, `${WIN}\\packages`, `${WIN}\\node_modules`, `${WIN}\\node_modules\\@orb`, `${WIN}\\packages\\plugin-toolchain`]) {
    expect(grants).not.toContain(refused);
  }
});

const APP = "/app";
const releaseImage = layoutOf(
  path.posix,
  {
    [`${APP}/packages/workbench`]: {},
    [`${APP}/packages/plugin-toolchain`]: { dependencies: ["typescript", "zod"], devDependencies: ["@orb/contracts", "@types/node"] },
    [`${APP}/packages/contracts`]: { dependencies: ["zod"] },
    [`${APP}/node_modules/just-bash`]: { dependencies: ["diff", "sql.js"] },
    [`${APP}/node_modules/diff`]: {},
    [`${APP}/node_modules/zod`]: {},
    [`${APP}/node_modules/typescript`]: {},
  },
  { "/node_modules/@orb/plugin-toolchain": `${APP}/packages/plugin-toolchain`, "/node_modules/@orb/contracts": `${APP}/packages/contracts` },
);

test("the release image's hoisted install grants each real package directory and the root-level workspace links", () => {
  expect(grantsOf(buildLaunch("bash", `${APP}/packages/workbench/src`, releaseImage).execArgv)).toEqual([
    `${APP}/packages/workbench/src`,
    `${APP}/packages/workbench/package.json`,
    `${APP}/node_modules/just-bash`,
    `${APP}/node_modules/diff`,
    `${APP}/node_modules/zod`,
  ]);
  expect(grantsOf(buildLaunch("check", `${APP}/packages/workbench/src`, releaseImage).execArgv)).toEqual([
    `${APP}/packages/workbench/src`,
    `${APP}/packages/workbench/package.json`,
    "/node_modules/@orb/plugin-toolchain",
    `${APP}/packages/plugin-toolchain/src`,
    `${APP}/packages/plugin-toolchain/package.json`,
    `${APP}/node_modules/typescript`,
    `${APP}/node_modules/zod`,
    "/node_modules/@orb/contracts",
    `${APP}/packages/contracts/src`,
    `${APP}/packages/contracts/package.json`,
  ]);
});

test("a package the child loads that does not resolve refuses the launch instead of widening the grants", () => {
  const missing = layoutOf(path.posix, { [`${APP}/packages/workbench`]: {}, [`${APP}/node_modules/zod`]: {} }, {});
  expect(() => buildLaunch("bash", `${APP}/packages/workbench/src`, missing)).toThrow(
    expect.objectContaining({ name: SandboxGrantError.name, message: `the workbench cannot resolve just-bash from ${APP}/packages/workbench` }),
  );
  // Positive control: the same layout with just-bash installed launches.
  const present = layoutOf(path.posix, { [`${APP}/packages/workbench`]: {}, [`${APP}/node_modules/zod`]: {}, [`${APP}/node_modules/just-bash`]: {} }, {});
  expect(buildLaunch("bash", `${APP}/packages/workbench/src`, present).entry).toBe(`${APP}/packages/workbench/src/bash-child.ts`);
});

test("an entry that resolves outside the granted sources refuses the launch", () => {
  const moved = layoutOf(
    path.posix,
    { [`${APP}/packages/workbench`]: {}, [`${APP}/node_modules/zod`]: {}, [`${APP}/node_modules/just-bash`]: {} },
    { [`${APP}/packages/workbench/src/bash-child.ts`]: "/elsewhere/bash-child.ts" },
  );
  expect(() => buildLaunch("bash", `${APP}/packages/workbench/src`, moved)).toThrow(
    expect.objectContaining({ name: SandboxGrantError.name, message: "the bash child's read grants do not hold its own entry /elsewhere/bash-child.ts" }),
  );
});

// A pnpm install on Windows under `root` whose just-bash declares `count` dependencies.
function windowsInstallWithDependencies(root: string, count: number): ModuleLayout {
  const store = `${root}\\node_modules\\.pnpm`;
  const names = Array.from({ length: count }, (_, index) => `dependency-${String(index)}`);
  return layoutOf(
    path.win32,
    {
      [`${root}\\packages\\workbench`]: {},
      [`${store}\\just-bash@3.6.1\\node_modules\\just-bash`]: { dependencies: names },
      [`${store}\\zod@4.6.7\\node_modules\\zod`]: {},
      ...Object.fromEntries(names.map((name) => [`${store}\\${name}@1.0.0\\node_modules\\${name}`, {}])),
    },
    {
      [`${root}\\packages\\workbench\\node_modules\\just-bash`]: `${store}\\just-bash@3.6.1\\node_modules\\just-bash`,
      [`${root}\\packages\\workbench\\node_modules\\zod`]: `${store}\\zod@4.6.7\\node_modules\\zod`,
      ...Object.fromEntries(names.map((name) => [`${store}\\just-bash@3.6.1\\node_modules\\${name}`, `${store}\\${name}@1.0.0\\node_modules\\${name}`])),
    },
  );
}

test("a launch whose command line passes the Windows bound under a deep install root is refused, never truncated", () => {
  const dependencies = 40;
  const deep = `C:\\${Array.from({ length: 40 }, (_, index) => `level-${String(index)}`).join("\\")}`;
  expect(() => buildLaunch("bash", `${deep}\\packages\\workbench\\src`, windowsInstallWithDependencies(deep, dependencies))).toThrow(
    expect.objectContaining({
      name: SandboxGrantError.name,
      message: expect.stringMatching(/^the bash child's command line runs to \d+ characters, past the 28000 a child may start with$/u),
    }),
  );
  // Positive control: the same install under a short root launches with every grant.
  const shallow = buildLaunch("bash", `${WIN}\\packages\\workbench\\src`, windowsInstallWithDependencies(WIN, dependencies));
  expect(grantsOf(shallow.execArgv)).toHaveLength(2 + 2 + 2 * dependencies + 2);
});
