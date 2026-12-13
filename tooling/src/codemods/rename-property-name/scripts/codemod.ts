// Renames one distinctive name wherever code spells it, by exact text on the node kinds that carry a name: a property
// key or signature, a shorthand, a destructured binding, a member access, a bare identifier, and a string or template literal
// that is exactly the name (a table keyed by it, a field name a test reads back). Use it only for a name no other concept
// shares: it follows no binding, so a second meaning under the same spelling is renamed too. A longer name that merely
// contains it, a comment and a string that holds other text beside it are untouched; `rename-in-comments` owns comments.
// The names come from the `from` and `to` params, or from a JSON file in the target directory (`codemod-rename-name.json`)
// so a directory fixture can carry its own.

import type { Codemod, GetSelector, RuleConfig } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { join } from "path";
import type { PlanReader } from "../../lib/plan.ts";
import { planField, planObject, planString, readPlan } from "../../lib/plan.ts";

const DEFAULT_CONFIG_FILE = "codemod-rename-name.json";
const NAME_SHAPE = /^[A-Za-z_$][\w$]*$/u;

// A shorthand keeps its shorthand form: the binding is renamed with the key, so `{ name }` becomes `{ renamed }`.
const NAME_KINDS = ["identifier", "property_identifier", "shorthand_property_identifier", "shorthand_property_identifier_pattern", "string_fragment"] as const;

interface RenameConfig {
  readonly from: string;
  readonly to: string;
}

function checked(from: unknown, to: unknown): RenameConfig {
  if (typeof from !== "string" || typeof to !== "string" || !NAME_SHAPE.test(from) || !NAME_SHAPE.test(to)) {
    throw new Error("rename config: from and to must be identifier names");
  }
  return { from, to };
}

const readNames: PlanReader<RenameConfig> = (value, at) => {
  const config = planObject(value, at);
  return checked(planField(config, at, "from", planString), planField(config, at, "to", planString));
};

function readConfig(targetDir: string, params: Record<string, string>): RenameConfig {
  if (params["from"] !== undefined || params["to"] !== undefined) {
    return checked(params["from"], params["to"]);
  }
  return readPlan(join(targetDir, DEFAULT_CONFIG_FILE), readNames);
}

const ANY_NAME: RuleConfig<TS> = { rule: { any: NAME_KINDS.map((kind) => ({ kind })) } };

// A run with the names in its params skips every file that spells none; one that reads them from the target filters in the transform.
export const getSelector: GetSelector<TS> = ({ params }) => {
  const from = params["from"];
  return from === undefined ? ANY_NAME : { rule: { any: NAME_KINDS.map((kind) => ({ kind })), regex: `^${checked(from, params["to"]).from}$` } };
};

const codemod: Codemod<TS> = (root, options) => {
  const { from, to } = readConfig(options.targetDir, options.params);
  const rootNode = root.root();
  const nodes = (options.matches ?? rootNode.findAll(ANY_NAME)).filter((node) => node.text() === from);
  if (nodes.length === 0) {
    return Promise.resolve(null);
  }
  return Promise.resolve(rootNode.commitEdits(nodes.map((node) => node.replace(to))));
};

export default codemod;
