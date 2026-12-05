// package-swap: replace a workspace package with its rebuilt twin under the retired name, in one pass over a clean tree.
// A dry run by default: the swap-workspace-package workflow runs with `--dry-run`, so every census refusal shows before
// any write. `--apply` applies the plan's exact edits, folds the JSON gate lines, runs the workflow, deletes the retired
// trees, renames the adopted ones, regenerates the Biome config and the lockfile, formats what changed, and proves the
// swap: every application import specifier byte-identical, and no tracked code path or text still naming the adopted
// package. A failed apply leaves a dirty tree on a commit that held none, so `git reset --hard` and `git clean` undo it.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { EXIT } from "../floor/cli/exit-contract.ts";
import { UsageError } from "../floor/cli/run-tool.ts";
import { runNicedSync } from "../floor/process/proc.ts";

const PLANS_DIR = join(import.meta.dirname, "plans");
const WORKFLOW_DIR = resolve(import.meta.dirname, "../codemods/swap-workspace-package");
// The workflow reads this name by default (`tooling/src/codemods/swap-workspace-package/workflow.yaml`).
const CODEMOD_PLAN_FILE = "codemod-package-swap.json";
const USAGE = "usage: pnpm package-swap <plan> [--apply] [--target=<dir>]";
// Installs and the workflow over the whole tree outlast the runner's quiet-box default.
const LONG_STEP_MS = 1_800_000;
// 512 MiB: a whole-tree workflow log in JSON lines runs to tens of megabytes.
const OUTPUT_BYTES = 536_870_912;
// Records and plans keep the name they were written with; every other tracked text must not.
const HISTORY_PATHS = ["docs/work/", "docs/plans/", "docs/adr/", "reports/"];

/** One exact text change the plan owns: a judgment edit, written once and refused when its text has moved. */
interface PlannedEdit {
  readonly file: string;
  readonly find: string;
  readonly replace: string;
  readonly reason: string;
}

/** The plan: the codemod's own fields, which the workflow reads, and the driver's. */
interface SwapPlan {
  readonly retire: string;
  readonly adopt: string;
  readonly gates: readonly string[];
  readonly rows: readonly unknown[];
  readonly deleteFiles: readonly string[];
  readonly cites: Readonly<Record<string, string>>;
  /** JSON files folded line by line: a line the rename makes equal to another replaces it. */
  readonly jsonGates: readonly string[];
  readonly edits: readonly PlannedEdit[];
}

interface Args {
  readonly plan: string;
  readonly target: string;
  readonly apply: boolean;
}

function parseArgs(argv: readonly string[]): Args {
  const operands = argv.filter((arg) => !arg.startsWith("--"));
  const flags = argv.filter((arg) => arg.startsWith("--"));
  const target = flags.find((flag) => flag.startsWith("--target="))?.slice("--target=".length) ?? ".";
  const [plan] = operands;
  if (plan === undefined || operands.length !== 1 || flags.some((flag) => flag !== "--apply" && !flag.startsWith("--target="))) {
    throw new UsageError(USAGE);
  }
  return { plan, target: resolve(target), apply: flags.includes("--apply") };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function stringList(value: unknown, field: string): readonly string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new UsageError(`plan: ${field} must be a list of strings`);
  }
  return value as readonly string[];
}

function editOf(value: unknown, index: number): PlannedEdit {
  const { file, find, replace, reason } = isRecord(value) ? value : {};
  if (typeof file !== "string" || typeof find !== "string" || typeof replace !== "string" || typeof reason !== "string" || find === "") {
    throw new UsageError(`plan: edits[${index}] needs file, find, replace and reason`);
  }
  return { file, find, replace, reason };
}

export function parsePlan(text: string): SwapPlan {
  const parsed: unknown = JSON.parse(text);
  const fields = isRecord(parsed) ? parsed : {};
  const { retire, adopt, cites, rows, edits } = fields;
  if (typeof retire !== "string" || typeof adopt !== "string" || !isRecord(cites)) {
    throw new UsageError("plan: expected { retire, adopt, gates, rows, deleteFiles, cites, jsonGates, edits }");
  }
  if (!(Array.isArray(rows) && Array.isArray(edits))) {
    throw new UsageError("plan: rows and edits must be lists");
  }
  return {
    retire,
    adopt,
    gates: stringList(fields["gates"], "gates"),
    rows,
    deleteFiles: stringList(fields["deleteFiles"], "deleteFiles"),
    cites: Object.fromEntries(Object.entries(cites).map(([from, to]) => [from, String(to)])),
    jsonGates: stringList(fields["jsonGates"], "jsonGates"),
    edits: edits.map(editOf),
  };
}

/**
 * Apply each planned edit to its text, refusing one whose `find` is not there exactly once.
 *
 * @returns The new text of every edited file, keyed by path.
 */
export function applyEdits(edits: readonly PlannedEdit[], read: (file: string) => string): ReadonlyMap<string, string> {
  const texts = new Map<string, string>();
  for (const edit of edits) {
    const text = texts.get(edit.file) ?? read(edit.file);
    const count = text.split(edit.find).length - 1;
    if (count !== 1) {
      throw new UsageError(`${edit.file}: planned edit (${edit.reason}) finds its text ${count} times, not once`);
    }
    texts.set(
      edit.file,
      text.replace(edit.find, () => edit.replace),
    );
  }
  return texts;
}

/** The adopted name's spelling in a line of JSON, replaced by the retired one. */
function renameLine(line: string, plan: Pick<SwapPlan, "retire" | "adopt">): string {
  return line.replaceAll(new RegExp(String.raw`(?<![\w])${plan.adopt.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`)}(?![\w])`, "gu"), plan.retire);
}

const withoutComma = (line: string): string => line.trimEnd().replace(/,$/u, "");

/**
 * Fold one JSON file: each line naming the adopted package is renamed, and a line the rename makes equal to another is
 * that other line's replacement, so the other goes. Comma placement follows the line that leaves.
 */
export function foldJsonLines(text: string, plan: Pick<SwapPlan, "retire" | "adopt">): string {
  const lines = text.split("\n");
  const renamed = lines.map((line) => renameLine(line, plan));
  const retired = new Set<number>();
  for (const [index, line] of renamed.entries()) {
    if (line === lines[index]) {
      continue;
    }
    const twin = lines.findIndex((other, at) => at !== index && renamed[at] === other && withoutComma(other) === withoutComma(line));
    if (twin !== -1) {
      retired.add(twin);
      const twinLine = lines[twin] ?? "";
      // The retired line ended its block: the line that replaces it ends it now.
      renamed[index] = twinLine.trimEnd().endsWith(",") ? line : withoutComma(line);
    }
  }
  return renamed.filter((_, index) => !retired.has(index)).join("\n");
}

const SPECIFIER = /(?:\bfrom[ \t]*|\bimport[ \t]*\([ \t]*|^[ \t]*import[ \t]+)["']([^"']+)["']/gmu;

/** Every module specifier of each application file, in order: the swap must leave them byte for byte. */
export function specifiersOf(text: string): readonly string[] {
  return [...text.matchAll(SPECIFIER)].map((match) => match[1] ?? "");
}

function run(command: string, args: readonly string[], cwd: string): number {
  process.stdout.write(`package-swap: ${command} ${args.join(" ")}\n`);
  const result = runNicedSync(command, args, { cwd, stdio: "inherit", timeout: LONG_STEP_MS });
  return result.status ?? EXIT.toolError;
}

function collect(command: string, args: readonly string[], cwd: string): string {
  const result = runNicedSync(command, args, { cwd, timeout: LONG_STEP_MS, maxBuffer: OUTPUT_BYTES });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} exited ${result.status ?? "with no status"}: ${result.stderr}`);
  }
  return result.stdout;
}

function trackedFiles(target: string, paths: readonly string[]): readonly string[] {
  return collect("git", ["ls-files", "--", ...paths], target)
    .split("\n")
    .filter((file) => file !== "");
}

function applicationSpecifiers(target: string, plan: SwapPlan): ReadonlyMap<string, readonly string[]> {
  const trees = [`packages/${plan.retire}/`, `packages/${plan.adopt}/`];
  const files = trackedFiles(target, ["packages"]).filter((file) => /\.tsx?$/u.test(file) && !trees.some((tree) => file.startsWith(tree)));
  return new Map(files.map((file) => [file, specifiersOf(readFileSync(join(target, file), "utf8"))]));
}

function changedSpecifiers(before: ReadonlyMap<string, readonly string[]>, after: ReadonlyMap<string, readonly string[]>): readonly string[] {
  const files = new Set([...before.keys(), ...after.keys()]);
  return [...files].filter((file) => JSON.stringify(before.get(file)) !== JSON.stringify(after.get(file)));
}

// A workflow run exits 0 when a file's transform throws; the refusal is an error-level event in its JSON-lines stream.
const REFUSAL_LEVEL = "error";

/** The message of every error event in a workflow's JSON-lines output, first line only. */
export function refusalsOf(stream: string): readonly string[] {
  return stream.split("\n").flatMap((line) => {
    if (!line.startsWith("{")) {
      return [];
    }
    const event: unknown = JSON.parse(line);
    const message = isRecord(event) && event["level"] === REFUSAL_LEVEL ? event["msg"] : undefined;
    return typeof message === "string" ? [message.split("\n")[0] ?? message] : [];
  });
}

/** Run the swap workflow over the target with the plan in place, and return each file it refused. */
function workflow(target: string, plan: SwapPlan, mode: readonly string[]): readonly string[] {
  writeFileSync(join(target, CODEMOD_PLAN_FILE), codemodPlanOf(plan));
  try {
    const args = ["codemod", "workflow", "run", "-w", WORKFLOW_DIR, "-t", target, "--no-interactive", "--allow-dirty", "--format", "jsonl", ...mode];
    process.stdout.write(`package-swap: pnpm ${args.join(" ")}\n`);
    return refusalsOf(collect("pnpm", args, target));
  } finally {
    rmSync(join(target, CODEMOD_PLAN_FILE));
  }
}

function codemodPlanOf(plan: SwapPlan): string {
  const { retire, adopt, gates, rows, deleteFiles, cites } = plan;
  return `${JSON.stringify({ retire, adopt, gates, rows, deleteFiles, cites }, null, 2)}\n`;
}

/** Tracked texts outside the history paths that still spell the adopted name: the swap's own census, which closes at zero. */
function adoptedSpellings(target: string, plan: SwapPlan): readonly string[] {
  // Every spelling the codemod renames: kebab, constant, camel and Pascal.
  const spelling = plan.adopt.replaceAll("-", "[-_]?");
  const pathspec = [".", ...HISTORY_PATHS.map((path) => `:!${path}`)];
  const result = runNicedSync("git", ["grep", "-n", "-I", "-i", "-E", "-e", spelling, "--", ...pathspec], { cwd: target, maxBuffer: OUTPUT_BYTES });
  return result.stdout.split("\n").filter((line) => line !== "");
}

function runAll(target: string, steps: readonly (readonly string[])[]): number {
  for (const step of steps) {
    const code = run("git", step, target);
    if (code !== EXIT.clean) {
      return code;
    }
  }
  return EXIT.clean;
}

function moveTrees(target: string, plan: SwapPlan): number {
  const retiredTrees = [`packages/${plan.retire}`, `tests/${plan.retire}`];
  const removed = runAll(target, [["rm", "-r", "-q", ...retiredTrees], ...plan.deleteFiles.map((file) => ["rm", "-q", file])]);
  if (removed !== EXIT.clean) {
    return removed;
  }
  // `git rm` leaves the untracked install directory behind, and a `git mv` onto an existing directory moves the adopted
  // tree inside it; pnpm links the renamed package again.
  for (const tree of retiredTrees) {
    rmSync(join(target, tree), { recursive: true, force: true });
  }
  const moved = runAll(target, [
    ["mv", `packages/${plan.adopt}`, `packages/${plan.retire}`],
    ["mv", `tests/${plan.adopt}`, `tests/${plan.retire}`],
  ]);
  if (moved !== EXIT.clean) {
    return moved;
  }
  // A tracked file outside the trees whose own name spells the adopted package follows the rename.
  for (const file of trackedFiles(target, ["."]).filter((path) => path.includes(plan.adopt) && !HISTORY_PATHS.some((history) => path.startsWith(history)))) {
    const code = run("git", ["mv", file, renameLine(file, plan)], target);
    if (code !== EXIT.clean) {
      return code;
    }
  }
  return EXIT.clean;
}

function reportRefusals(refused: readonly string[]): number {
  for (const refusal of refused) {
    process.stdout.write(`package-swap: refused: ${refusal}\n`);
  }
  process.stdout.write(`package-swap: ${refused.length} file(s) refused\n`);
  return refused.length === 0 ? EXIT.clean : EXIT.violations;
}

function applySwap(target: string, plan: SwapPlan): number {
  const before = applicationSpecifiers(target, plan);
  const read = (file: string): string => readFileSync(join(target, file), "utf8");
  for (const [file, text] of applyEdits(plan.edits, read)) {
    writeFileSync(join(target, file), text);
  }
  for (const file of plan.jsonGates) {
    writeFileSync(join(target, file), foldJsonLines(read(file), plan));
  }
  // The dry run refused nothing, so a refusal here is the planned edits' doing: report it, and reset the tree.
  if (reportRefusals(workflow(target, plan, [])) !== EXIT.clean) {
    return EXIT.violations;
  }
  // The deleted files go before the trees move, while their paths still name them.
  const moved = moveTrees(target, plan);
  if (moved !== EXIT.clean) {
    return moved;
  }
  for (const [command, args] of [
    ["pnpm", ["biome:write"]],
    ["pnpm", ["install", "--offline", "--lockfile-only"]],
  ] as const) {
    const code = run(command, args, target);
    if (code !== EXIT.clean) {
      return code;
    }
  }
  const changed = collect("git", ["diff", "--name-only", "--diff-filter=M", "HEAD"], target)
    .split("\n")
    .filter((file) => /\.(?:tsx?|json)$/u.test(file));
  const formatted = changed.length === 0 ? EXIT.clean : run("pnpm", ["exec", "biome", "format", "--write", ...changed], target);
  if (formatted !== EXIT.clean) {
    return formatted;
  }
  const moves = changedSpecifiers(before, applicationSpecifiers(target, plan));
  const spellings = adoptedSpellings(target, plan);
  for (const file of moves) {
    process.stdout.write(`package-swap: an application import specifier changed in ${file}\n`);
  }
  for (const line of spellings) {
    process.stdout.write(`package-swap: still spells ${plan.adopt}: ${line}\n`);
  }
  process.stdout.write(
    `package-swap: ${before.size} application files, ${moves.length} with a changed specifier; ${spellings.length} adopted spellings left\n`,
  );
  return moves.length === 0 && spellings.length === 0 ? EXIT.clean : EXIT.violations;
}

export function runPackageSwap(argv: readonly string[]): number {
  const args = parseArgs(argv);
  const plan = parsePlan(readFileSync(join(PLANS_DIR, `${args.plan}.json`), "utf8"));
  if (args.apply && collect("git", ["status", "--porcelain"], args.target) !== "") {
    throw new UsageError(`${args.target}: the tree is dirty; apply the swap only on a clean commit, so a failed apply resets cleanly`);
  }
  // `--dry-run` skips nothing this workflow needs: it has no `run:` step, so the census refuses before any write.
  const previewed = reportRefusals(workflow(args.target, plan, ["--dry-run"]));
  return args.apply && previewed === EXIT.clean ? applySwap(args.target, plan) : previewed;
}
