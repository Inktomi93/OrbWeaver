// Rewrites exact text inside string and template literals by an ordered map, so a cite or message that names a retired
// path or tool is repointed without touching code. Identifiers, comments and the escape sequences of a literal are
// untouched; a rewrite whose text holds a quote or a backslash is refused. The map is read from the target directory
// (`codemod-rewrite-text.json`, `{ "rewrites": [["from", "to"], ...] }`) so a directory fixture can carry its own. Earlier
// entries win where two match at one position, so list the longer text first.

import type { Codemod, GetSelector, RuleConfig } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { files as targetFiles } from "codemod/files";
import { join } from "path";
import { isRecord } from "../../lib/plan.ts";

const CONFIG_FILE = "codemod-rewrite-text.json";
const UNSAFE = /["'`\\$]/u;

const FRAGMENT: RuleConfig<TS> = { rule: { kind: "string_fragment" } };

export const getSelector: GetSelector<TS> = () => FRAGMENT;

function readRewrites(targetDir: string): readonly (readonly [string, string])[] {
  const parsed: unknown = JSON.parse(targetFiles.read(join(targetDir, CONFIG_FILE)));
  const list = isRecord(parsed) ? parsed["rewrites"] : undefined;
  if (!Array.isArray(list)) {
    throw new Error(`${CONFIG_FILE}: expected { "rewrites": [["from", "to"]] }`);
  }
  return list.map((entry: unknown) => {
    const pair: readonly unknown[] = Array.isArray(entry) ? entry : [];
    const [from, to] = pair;
    if (!Array.isArray(entry) || entry.length !== 2 || typeof from !== "string" || typeof to !== "string" || from === "") {
      throw new Error(`${CONFIG_FILE}: each rewrite is a non-empty ["from", "to"] pair of strings`);
    }
    if (UNSAFE.test(from) || UNSAFE.test(to)) {
      throw new Error(`${CONFIG_FILE}: a rewrite may not hold a quote, a backslash or a dollar sign: ${from}`);
    }
    return [from, to] as const;
  });
}

function rewritten(text: string, rewrites: readonly (readonly [string, string])[]): string {
  let out = "";
  let at = 0;
  while (at < text.length) {
    const position = at;
    const hit = rewrites.find(([from]) => text.startsWith(from, position));
    if (hit === undefined) {
      out += text[at];
      at += 1;
    } else {
      out += hit[1];
      at += hit[0].length;
    }
  }
  return out;
}

const codemod: Codemod<TS> = (root, options) => {
  const rewrites = readRewrites(options.targetDir);
  const rootNode = root.root();
  const edits = (options.matches ?? rootNode.findAll(FRAGMENT)).flatMap((node) => {
    const before = node.text();
    const after = rewritten(before, rewrites);
    return after === before ? [] : [node.replace(after)];
  });
  if (edits.length === 0) {
    return Promise.resolve(null);
  }
  return Promise.resolve(rootNode.commitEdits(edits));
};

export default codemod;
