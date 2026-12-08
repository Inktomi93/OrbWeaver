// Narrows the connection of a chat request literal to the arm the literal builds: `transcriptConnection(c)` beside a
// `history`, `sessionConnection(c)` beside a `prompt`. A request's arm follows its connection's protocol, so a literal
// that pairs an arm with an unnarrowed connection no longer types; the testkit helpers run the product's own arm test
// and refuse a mismatch. A chat request literal is an object that names `systemPrompt` and `connection`.
//
// A turn input (`ChatTurnInput`, `ForcedToolRoundInput`) has the same members but carries no arm: the projection picks
// the arm from the connection, so a turn input's connection stays as the caller resolved it, and a narrowing helper an
// earlier run put on one is taken off.
import type { Codemod, Edit, GetSelector, RuleConfig, SgNode } from "codemod:ast-grep";
import type TS from "codemod:ast-grep/langs/typescript";
import { useMetricAtom } from "codemod:metrics";

const HELPER_DOOR = "@orb/testkit/node/helpers";
// Testkit's own files import the factory by path: a testkit file never enters its own doors.
const TESTKIT_ROOT = "tests/support/";
const HELPER_FILE = "node/factories/resolved-connection.ts";
const ARM_HELPERS = { history: "transcriptConnection", prompt: "sessionConnection" } as const;
type Arm = keyof typeof ARM_HELPERS;
// The projections that take a turn input and the annotation that declares one.
const TURN_INPUT_PROJECTIONS = new Set(["toChatRequest", "chatRequest", "toForcedToolRoundRequest"]);
const TURN_INPUT_TYPE = "ChatTurnInput";

const CONNECTION: RuleConfig<TS> = {
  rule: {
    any: [
      { kind: "pair", has: { field: "key", kind: "property_identifier", regex: "^connection$" } },
      { kind: "shorthand_property_identifier", regex: "^connection$" },
    ],
    inside: { kind: "object" },
  },
};

/** Only files with a `connection` member can change. */
export const getSelector: GetSelector<TS> = () => CONNECTION;

const narrowed = useMetricAtom("resolved-narrowed-by-wire.connection-narrowed");
const unwrapped = useMetricAtom("resolved-narrowed-by-wire.turn-input-unwrapped");

function memberName(member: SgNode<TS>): string | null {
  if (member.kind() === "shorthand_property_identifier") {
    return member.text();
  }
  return member.kind() === "pair" ? (member.field("key")?.text() ?? null) : null;
}

/** The arm the literal builds, or null for an object that is no chat request or names both arms. */
function armOf(object: SgNode<TS>): Arm | null {
  const names = new Set(object.children().map(memberName));
  if (!names.has("systemPrompt")) {
    return null;
  }
  if (names.has("history") === names.has("prompt")) {
    return null;
  }
  return names.has("history") ? "history" : "prompt";
}

/** Whether the literal is a turn input: a projection's argument, or a declaration annotated as one. */
function isTurnInput(object: SgNode<TS>): boolean {
  const call = object.parent()?.kind() === "arguments" ? object.parent()?.parent() : null;
  const callee = call?.kind() === "call_expression" ? call.field("function") : null;
  const name = callee?.kind() === "member_expression" ? callee.field("property")?.text() : callee?.text();
  if (name !== undefined && TURN_INPUT_PROJECTIONS.has(name)) {
    return true;
  }
  const declarator = object.parent();
  return declarator?.kind() === "variable_declarator" && declarator.field("type")?.text().replace(/^:\s*/, "") === TURN_INPUT_TYPE;
}

/** The helper call wrapping the connection's value, or null when the value is unwrapped. */
function helperCall(member: SgNode<TS>): SgNode<TS> | null {
  const value = member.kind() === "pair" ? member.field("value") : null;
  const callee = value?.kind() === "call_expression" ? value.field("function")?.text() : undefined;
  return value !== null && Object.values(ARM_HELPERS).some((helper) => helper === callee) ? value : null;
}

/** The text a turn input's connection reads unwrapped, or null when it is not wrapped. */
function unwrappedValue(member: SgNode<TS>): string | null {
  const call = helperCall(member);
  const argumentList = call === null ? [] : call.children().filter((child) => child.kind() === "arguments");
  const argument = argumentList.flatMap((list) => list.children()).find((child) => child.isNamed());
  return argument === undefined ? null : argument.text();
}

/** The connection's value text, or null when it is already narrowed by a helper. */
function connectionValue(member: SgNode<TS>): string | null {
  if (member.kind() === "shorthand_property_identifier") {
    return member.text();
  }
  const value = member.field("value");
  return value === null || helperCall(member) !== null ? null : value.text();
}

// The import source the file reaches the helpers by: the door, or the factory's path from inside testkit.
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

// Adds the helpers to an existing value import of their source, or a new import line after the last import; never into
// an `import type` line, which would erase the calls' bindings.
function importEdit(rootNode: SgNode<TS>, source: string, helpers: ReadonlySet<string>): Edit | null {
  const imports = rootNode.findAll({ rule: { kind: "import_statement" } });
  const existing = imports.find(
    (statement) =>
      statement
        .field("source")
        ?.find({ rule: { kind: "string_fragment" } })
        ?.text() === source && !statement.children().some((child) => child.kind() === "type"),
  );
  const specifiers = existing?.find({ rule: { kind: "named_imports" } })?.findAll({ rule: { kind: "import_specifier" } }) ?? [];
  const missing = [...helpers].filter((helper) => !specifiers.some((specifier) => specifier.text() === helper));
  if (missing.length === 0) {
    return null;
  }
  const last = specifiers.at(-1);
  if (last !== undefined) {
    const { end } = last.range();
    return { startPos: end.index, endPos: end.index, insertedText: `, ${missing.join(", ")}` };
  }
  const lastImport = imports.at(-1);
  const at = lastImport === undefined ? 0 : lastImport.range().end.index;
  const line = `import { ${missing.join(", ")} } from "${source}";`;
  return { startPos: at, endPos: at, insertedText: lastImport === undefined ? `${line}\n` : `\n${line}` };
}

/** The edit for one `connection` member, with the helper it calls; `null` when the member stays. */
function memberRewrite(member: SgNode<TS>): { readonly edit: Edit; readonly helper: string | null } | null {
  const object = member.parent();
  const arm = object === null ? null : armOf(object);
  if (object === null || arm === null) {
    return null;
  }
  const { start, end } = member.range();
  if (isTurnInput(object)) {
    const inner = unwrappedValue(member);
    if (inner === null) {
      return null;
    }
    unwrapped.increment({});
    return { edit: { startPos: start.index, endPos: end.index, insertedText: inner === "connection" ? inner : `connection: ${inner}` }, helper: null };
  }
  const value = connectionValue(member);
  if (value === null) {
    return null;
  }
  const helper = ARM_HELPERS[arm];
  narrowed.increment({ arm });
  return { edit: { startPos: start.index, endPos: end.index, insertedText: `connection: ${helper}(${value})` }, helper };
}

const codemod: Codemod<TS> = (root, options) => {
  const filename = root.filename();
  if (filename.endsWith(HELPER_FILE)) {
    return Promise.resolve(null);
  }
  const rootNode = root.root();
  const edits: Edit[] = [];
  const used = new Set<string>();
  for (const member of options.matches ?? rootNode.findAll(CONNECTION)) {
    const rewrite = memberRewrite(member);
    if (rewrite !== null) {
      edits.push(rewrite.edit);
      if (rewrite.helper !== null) {
        used.add(rewrite.helper);
      }
    }
  }
  if (edits.length === 0) {
    return Promise.resolve(null);
  }
  const added = importEdit(rootNode, helperSource(filename), used);
  if (added !== null) {
    edits.push(added);
  }
  return Promise.resolve(rootNode.commitEdits(edits));
};

export default codemod;
