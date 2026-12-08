// Rewrites a re-tasked connection spread, `{ ...resolved, task: "chat" }`, to the testkit's `resolvedFor(resolved,
// "chat")`, which re-addresses the connection through the resolver's own narrowing. A spread cannot narrow a connection
// to the wires that serve the new task, so the spread no longer types as `Resolved<T>`. Only an object of exactly a
// spread and a `task` member is rewritten; a `task` set beside other overrides is a different shape and stays.
import type { Codemod, Edit, GetSelector, RuleConfig, SgNode } from "codemod:ast-grep";
import type TS from "codemod:ast-grep/langs/typescript";
import { useMetricAtom } from "codemod:metrics";

const HELPER = "resolvedFor";
const HELPER_DOOR = "@orb/testkit/node/helpers";
// Testkit's own files import the factory by path: a testkit file never enters its own doors.
const TESTKIT_ROOT = "tests/support/";
const HELPER_FILE = "node/factories/resolved-connection.ts";

const RETASK: RuleConfig<TS> = {
  rule: {
    kind: "object",
    has: { kind: "spread_element" },
    any: [
      { has: { kind: "pair", has: { field: "key", kind: "property_identifier", regex: "^task$" } } },
      { has: { kind: "shorthand_property_identifier", regex: "^task$" } },
    ],
  },
};

/** Only files with a spread beside a `task` member can change. */
export const getSelector: GetSelector<TS> = () => RETASK;

const rewritten = useMetricAtom("resolved-narrowed-by-wire.retask-rewritten");

/** The spread's subject and the task's value, when the object is exactly those two members. */
function retaskOf(object: SgNode<TS>): { readonly subject: string; readonly task: string } | null {
  const members = object.children().filter((child) => child.isNamed() && child.kind() !== "comment");
  const [spread, task] = members;
  if (members.length !== 2 || spread?.kind() !== "spread_element" || task === undefined) {
    return null;
  }
  const subject = spread
    .children()
    .find((child) => child.isNamed())
    ?.text();
  if (subject === undefined) {
    return null;
  }
  if (task.kind() === "shorthand_property_identifier") {
    return { subject, task: "task" };
  }
  const value = task.kind() === "pair" && task.field("key")?.text() === "task" ? task.field("value") : null;
  if (value === null) {
    return null;
  }
  // `"summarize" as const` was there to keep the literal through the spread; the helper's type parameter keeps it.
  const literal = value.kind() === "as_expression" && value.children().at(-1)?.text() === "const" ? value.child(0) : value;
  return { subject, task: (literal ?? value).text() };
}

// The import source the file reaches the helper by: the door, or the factory's path from inside testkit.
function helperSource(filename: string): string {
  const at = filename.indexOf(TESTKIT_ROOT);
  if (at === -1) {
    return HELPER_DOOR;
  }
  const from = filename
    .slice(at + TESTKIT_ROOT.length)
    .split("/")
    .slice(0, -1);
  const to = HELPER_FILE.split("/");
  let shared = 0;
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) {
    shared += 1;
  }
  const up = from.length - shared;
  return `${up === 0 ? "./" : "../".repeat(up)}${to.slice(shared).join("/")}`;
}

// Adds the helper to an existing value import of its source, or a new import line after the last import; never into an
// `import type` line, which would erase the call's binding.
function importEdit(rootNode: SgNode<TS>, source: string): Edit | null {
  const imports = rootNode.findAll({ rule: { kind: "import_statement" } });
  const existing = imports.find(
    (statement) =>
      statement
        .field("source")
        ?.find({ rule: { kind: "string_fragment" } })
        ?.text() === source && !statement.children().some((child) => child.kind() === "type"),
  );
  const specifiers = existing?.find({ rule: { kind: "named_imports" } })?.findAll({ rule: { kind: "import_specifier" } }) ?? [];
  if (specifiers.some((specifier) => specifier.text() === HELPER)) {
    return null;
  }
  const last = specifiers.at(-1);
  if (last !== undefined) {
    const { end } = last.range();
    return { startPos: end.index, endPos: end.index, insertedText: `, ${HELPER}` };
  }
  const lastImport = imports.at(-1);
  const at = lastImport === undefined ? 0 : lastImport.range().end.index;
  const line = `import { ${HELPER} } from "${source}";`;
  return { startPos: at, endPos: at, insertedText: lastImport === undefined ? `${line}\n` : `\n${line}` };
}

const codemod: Codemod<TS> = (root, options) => {
  const filename = root.filename();
  if (filename.endsWith(HELPER_FILE)) {
    return Promise.resolve(null);
  }
  const rootNode = root.root();
  const edits: Edit[] = [];
  for (const object of options.matches ?? rootNode.findAll(RETASK)) {
    const retask = retaskOf(object);
    if (retask === null) {
      continue;
    }
    const { start, end } = object.range();
    edits.push({ startPos: start.index, endPos: end.index, insertedText: `${HELPER}(${retask.subject}, ${retask.task})` });
    rewritten.increment({});
  }
  if (edits.length === 0) {
    return Promise.resolve(null);
  }
  const added = importEdit(rootNode, helperSource(filename));
  if (added !== null) {
    edits.push(added);
  }
  return Promise.resolve(rootNode.commitEdits(edits));
};

export default codemod;
