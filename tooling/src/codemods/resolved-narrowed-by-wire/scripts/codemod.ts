// Drops the `api` member from chat request literals: the protocol is the connection's own `api`, so a request states no
// second copy of it. A chat request literal is an object that names `systemPrompt` beside `history` or `prompt`; an
// `api` member anywhere else (a route, a provider row) is left alone.
import type { Codemod, Edit, GetSelector, RuleConfig, SgNode } from "codemod:ast-grep";
import type TS from "codemod:ast-grep/langs/typescript";
import { useMetricAtom } from "codemod:metrics";

const API_MEMBER: RuleConfig<TS> = {
  rule: {
    any: [
      { kind: "pair", has: { field: "key", kind: "property_identifier", regex: "^api$" } },
      { kind: "shorthand_property_identifier", regex: "^api$" },
    ],
    inside: { kind: "object" },
  },
};

/** Only files with an `api` member can change. */
export const getSelector: GetSelector<TS> = () => API_MEMBER;

const NEWLINE = 0x0a;
const SPACE = 0x20;
const COMMA = 0x2c;
const dropped = useMetricAtom("resolved-narrowed-by-wire.api-dropped");

function memberName(member: SgNode<TS>): string | null {
  if (member.kind() === "shorthand_property_identifier") {
    return member.text();
  }
  return member.kind() === "pair" ? (member.field("key")?.text() ?? null) : null;
}

function isChatRequest(object: SgNode<TS>): boolean {
  const names = new Set(object.children().map(memberName));
  return names.has("systemPrompt") && (names.has("history") || names.has("prompt"));
}

// The member with its trailing comma; a member alone on its line goes with the line and its indentation.
function deletion(member: SgNode<TS>, bytes: Uint8Array): Edit {
  const { start, end } = member.range();
  let endPos = end.index;
  if (bytes[endPos] === COMMA) {
    endPos += 1;
  }
  let lineStart = start.index;
  while (bytes[lineStart - 1] === SPACE) {
    lineStart -= 1;
  }
  if (bytes[lineStart - 1] === NEWLINE && bytes[endPos] === NEWLINE) {
    return { startPos: lineStart, endPos: endPos + 1, insertedText: "" };
  }
  while (bytes[endPos] === SPACE) {
    endPos += 1;
  }
  return { startPos: start.index, endPos, insertedText: "" };
}

const codemod: Codemod<TS> = (root, options) => {
  const rootNode = root.root();
  const bytes = new TextEncoder().encode(rootNode.text());
  const members = (options.matches ?? rootNode.findAll(API_MEMBER)).filter((member) => {
    const object = member.parent();
    return object !== null && object.kind() === "object" && isChatRequest(object);
  });
  if (members.length === 0) {
    return Promise.resolve(null);
  }
  for (const _member of members) {
    dropped.increment({});
  }
  return Promise.resolve(rootNode.commitEdits(members.map((member) => deletion(member, bytes))));
};

export default codemod;
