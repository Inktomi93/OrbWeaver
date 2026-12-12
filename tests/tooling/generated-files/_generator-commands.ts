// NOT a test file (no `.test` suffix). Reads a generated-files row's command down to the node module it runs: a
// `pnpm [--filter <package>] <script>` command through that package's script, a `node <file>` command as written.
import { readdirSync, readFileSync } from "node:fs";
import { join, normalize } from "node:path";
import { z } from "zod";
import type { GeneratedFileRow } from "../../../tooling/src/generated-files/table.ts";

const MANIFEST = z.object({ name: z.string(), scripts: z.record(z.string(), z.string()).optional() });
// What a package script runs: `node <file>.ts` and its arguments, relative to the package.
const NODE_SCRIPT = /^node (\S+\.ts)((?:\s+\S+)*)\s*$/u;
const PNPM_FILTER = "--filter";

interface Script {
  readonly directory: string;
  readonly body: string;
  /** The command's arguments after the script name, which pnpm appends to the script's own. */
  readonly extra: readonly string[];
}

/** How a row's generator runs without pnpm: the directory, the module and its arguments. */
export interface GeneratorInvocation {
  readonly directory: string;
  readonly entry: string;
  readonly args: readonly string[];
}

function packageDirectories(repoRoot: string): ReadonlyMap<string, string> {
  const directories = readdirSync(join(repoRoot, "packages"), { withFileTypes: true }).filter((entry) => entry.isDirectory());
  return new Map(
    directories.map(({ name }) => {
      const manifest = MANIFEST.parse(JSON.parse(readFileSync(join(repoRoot, "packages", name, "package.json"), "utf8")));
      return [manifest.name, join("packages", name)] as const;
    }),
  );
}

/** The package script a `pnpm [--filter <package>] <script>` command runs, or null for a command pnpm does not run. */
export function scriptOf(repoRoot: string, command: readonly string[]): Script | null {
  const [bin, ...args] = command;
  if (bin !== "pnpm") {
    return null;
  }
  const filtered = args[0] === PNPM_FILTER;
  const directory = filtered ? packageDirectories(repoRoot).get(args[1] ?? "") : ".";
  const [name, ...extra] = filtered ? args.slice(2) : args;
  if (directory === undefined || name === undefined) {
    throw new Error(`${command.join(" ")} names no workspace package`);
  }
  const body = MANIFEST.parse(JSON.parse(readFileSync(join(repoRoot, directory, "package.json"), "utf8"))).scripts?.[name];
  if (body === undefined) {
    throw new Error(`${command.join(" ")} names no script of ${directory}/package.json`);
  }
  return { directory, body, extra };
}

/** The node module and arguments a row's command runs, relative to the directory it runs in. */
export function generatorInvocation(repoRoot: string, row: GeneratedFileRow): GeneratorInvocation {
  const script = scriptOf(repoRoot, row.command);
  const [directory, line, extra] = script === null ? [".", row.command.join(" "), []] : [script.directory, script.body, script.extra];
  const parsed = NODE_SCRIPT.exec(line);
  const entry = parsed?.[1];
  if (entry === undefined) {
    throw new Error(`${row.name}: ${line} runs no node module`);
  }
  const own = (parsed?.[2] ?? "").split(/\s+/u).filter((arg) => arg !== "");
  return { directory, entry, args: [...own, ...extra] };
}

/** The repository path of the module a row's command runs. */
export function generatorEntry(repoRoot: string, row: GeneratedFileRow): string {
  const { directory, entry } = generatorInvocation(repoRoot, row);
  return normalize(join(directory, entry));
}
