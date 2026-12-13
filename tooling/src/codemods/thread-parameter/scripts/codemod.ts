// Hands each planned call a value read from its nearest enclosing parameter: `getLog()` becomes `getLog(ctx.logger)`
// when the nearest parameter named by one of the plan's binders is `ctx`, and no nearer declaration shadows it. The
// callee must be the plan's import, proved through the semantic lookup, so a local function of the same name stays. A
// call with no binder in scope, a value already in the planned position, or a skipped position with no filler is
// refused with its reason. A call is keyed among its own thread's calls (`lib/site-key.ts`), so a plan the site plan
// writes names it; a call through a member, `ns.getLog()`, is not matched.

import type { Codemod, Edit, GetSelector, RuleConfig, SgNode } from "codemod/ast-grep";
// The TSX grammar is a superset; the TypeScript step's nodes carry the same kinds.
import type TSX from "codemod/ast-grep/langs/tsx";
import { warn } from "codemod/runtime";
import { bindsPlanned, importBinding } from "../../lib/binding.ts";
import type { PlanReader } from "../../lib/plan.ts";
import { optionalField, planField, planList, planNumber, planObject, planString, planStrings, readPlan } from "../../lib/plan.ts";
import { nearestBinder } from "../../lib/scope.ts";
import { SiteKeys } from "../../lib/site-key.ts";
import { count, withCounts } from "../../tally.ts";

const DEFAULT_PLAN = "codemod-thread-parameter.json";

/** One value to thread: which calls take it, where, and from which parameter. */
interface Thread {
  /** The callee's exported name. */
  readonly callee: string;
  /** The declaring file's path relative to the target, or its tail from a directory: an import that resolves must reach it. */
  readonly declaredIn: string;
  /** The specifier an import must spell when its module does not resolve in the workspace. */
  readonly from: string;
  /** The 0-based argument position the value takes. */
  readonly argument: number;
  /** The parameter names that carry the value, nearest enclosing function first. */
  readonly binders: readonly string[];
  /** The member read off the binder: `logger` gives `ctx.logger`. */
  readonly field: string;
  /** The text for each position before `argument` a call leaves out, by position. */
  readonly fill: readonly string[];
  /** `<path>#<enclosing names>#call#<ordinal>` keys of the calls to change; absent, every call of the callee. */
  readonly sites: readonly string[] | undefined;
}

const CALL: RuleConfig<TSX> = { rule: { kind: "call_expression", has: { field: "function", kind: "identifier" } } };

/** Every call of a plain name; the plan decides which ones change. */
export const getSelector: GetSelector<TSX> = () => CALL;

const readThread: PlanReader<Thread> = (value, at) => {
  const record = planObject(value, at);
  return {
    callee: planField(record, at, "callee", planString),
    declaredIn: planField(record, at, "declaredIn", planString),
    from: planField(record, at, "from", planString),
    argument: planField(record, at, "argument", planNumber),
    binders: planField(record, at, "binders", planStrings),
    field: planField(record, at, "field", planString),
    fill: optionalField(record, at, "fill", planStrings) ?? [],
    sites: optionalField(record, at, "sites", planStrings),
  };
};

// A call whose position already holds a value is threaded already, or takes its own; a rerun counts it and moves on.
const PRESENT = { present: true } as const;

/** The edit that puts `value` at the thread's position, the mark of a call that has one, or the reason the call stays. */
function threadEdit(call: SgNode<TSX>, thread: Thread): Edit | typeof PRESENT | { readonly skip: string } {
  const args = call.field("arguments");
  const given = (args?.children() ?? []).filter((child) => child.isNamed() && child.kind() !== "comment");
  if (args === null || given.length > thread.argument) {
    return PRESENT;
  }
  // A nearer declaration of a binder's name shadows the parameter, so the text would read it instead.
  const binder = nearestBinder(call, thread.binders, (binding) => binding.kind === "parameter");
  if (binder === undefined) {
    return { skip: `no enclosing parameter is one of ${thread.binders.join(", ")}, unshadowed` };
  }
  const value = `${binder.name}.${thread.field}`;
  const filler = Array.from({ length: thread.argument - given.length }, (_unused, offset) => thread.fill[given.length + offset]);
  if (filler.some((text) => text === undefined)) {
    return { skip: "a skipped position has no filler" };
  }
  const added = [...filler, value];
  const last = given.at(-1);
  if (last === undefined) {
    return args.replace(`(${added.join(", ")})`);
  }
  const end = last.range().end.index;
  return { startPos: end, endPos: end, insertedText: added.map((text) => `, ${text}`).join("") };
}

/** The thread whose callee `callee` is, by its own name or the name its import reads, once the binding proof agrees. */
function plannedThread(callee: SgNode<TSX>, threads: readonly Thread[], language: string): Thread | undefined {
  const imported = importBinding(callee.getRoot().root(), callee.text())?.name;
  const thread = threads.find((each) => callee.text() === each.callee || imported === each.callee);
  const planned = thread !== undefined && bindsPlanned(callee, { name: thread.callee, from: thread.from, declaredIn: thread.declaredIn }, language);
  return planned ? thread : undefined;
}

const codemod: Codemod<TSX> = withCounts((root, options) => {
  const file = root.relativeFilename();
  const threads = readPlan(options.params["plan"] ?? DEFAULT_PLAN, planList(readThread));
  const rootNode = root.root();
  const edits: Edit[] = [];
  // Each thread is one target: its calls are keyed among its own sites, as the site plan keys one symbol's references.
  const keys = new Map(threads.map((thread) => [thread, new SiteKeys(file)]));
  for (const call of options.matches ?? rootNode.findAll(CALL)) {
    const callee = call.field("function");
    const thread = callee === null ? undefined : plannedThread(callee, threads, options.language);
    const key = callee === null || thread === undefined ? undefined : keys.get(thread)?.keyOf(callee);
    if (thread !== undefined && key !== undefined && (thread.sites?.includes(key) ?? true)) {
      edits.push(...threadSite(call, thread, key));
    }
  }
  return Promise.resolve(edits.length === 0 ? null : rootNode.commitEdits(edits));
});

/** The edit one planned call takes, counted by outcome; none for a call that has its value or is refused. */
function threadSite(call: SgNode<TSX>, thread: Thread, key: string): readonly Edit[] {
  const edit = threadEdit(call, thread);
  if ("present" in edit) {
    count("present", thread.callee);
    return [];
  }
  if ("skip" in edit) {
    count("refused", thread.callee);
    warn(`refused ${key} ${thread.callee}: ${edit.skip}`, { site: key });
    return [];
  }
  count("threaded", thread.callee);
  return [edit];
}

export default codemod;
