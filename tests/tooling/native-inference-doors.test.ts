// The inference door rules judge a planted import by the module shape INFERENCE_TIERS gives the importer and its target. The
// rules are built from that table's regex text, so a change to it that blinded one would otherwise pass unseen.
import { expect, test } from "@orb/testkit/tooling";
import { cruiseRules, fires, unresolvable } from "./_native-cruise.ts";

const SRC = "packages/inference/src";
const PACKAGE = JSON.stringify({ name: "@orb/inference", imports: { "#*": "./src/*/index.ts", "#src/*": "./src/*" } });

const SIBLING = "inference-sibling-door";
const LOOSE = "inference-loose-file-sibling-door";
const SEAM_FLOOR = "inference-backends-http-below-wire";
const FIREWALL = "credential-firewall-openrouter-not-agent-sdk";

interface Row {
  readonly name: string;
  readonly rule: string;
  // The importing file, relative to the inference src.
  readonly entry: string;
  readonly source: string;
  // The files the import reaches, relative to the inference src, each with its source.
  readonly targets: Readonly<Record<string, string>>;
  readonly blocked: boolean;
}

const LEAF = "export const value = 1;\nexport type Value = number;";
const REACH_AGENT_SDK = 'export { value } from "#src/backends/agent-sdk/inner.ts";';

const CASES: readonly Row[] = [
  {
    name: "a value import of a sibling wire's internals",
    rule: SIBLING,
    entry: "backends/openai-compat/probe.ts",
    source: 'export { value } from "../anthropic-messages/inner.ts";',
    targets: { "backends/anthropic-messages/inner.ts": LEAF },
    blocked: true,
  },
  {
    name: "a type-only import of a sibling wire's internals",
    rule: SIBLING,
    entry: "backends/openai-compat/probe.ts",
    source: 'import type { Value } from "../anthropic-messages/inner.ts";\nexport type Probe = Value;',
    targets: { "backends/anthropic-messages/inner.ts": LEAF },
    blocked: true,
  },
  {
    name: "a dynamic import of a sibling wire's internals",
    rule: SIBLING,
    entry: "backends/openai-compat/probe.ts",
    source: 'export const load = () => import("../anthropic-messages/inner.ts");',
    targets: { "backends/anthropic-messages/inner.ts": LEAF },
    blocked: true,
  },
  {
    name: "a nested index that is not the module's door",
    rule: SIBLING,
    entry: "backends/openai-compat/probe.ts",
    source: 'export { value } from "../anthropic-messages/session/index.ts";',
    targets: { "backends/anthropic-messages/session/index.ts": LEAF },
    blocked: true,
  },
  {
    name: "the aliased spelling of a sibling wire's internals",
    rule: SIBLING,
    entry: "backends/openai-compat/probe.ts",
    source: 'export { value } from "#src/backends/anthropic-messages/inner.ts";',
    targets: { "backends/anthropic-messages/inner.ts": LEAF },
    blocked: true,
  },
  {
    name: "two directories deep into another area",
    rule: SIBLING,
    entry: "catalog/readers/probe.ts",
    source: 'export { value } from "#src/capability/sources/inner.ts";',
    targets: { "capability/sources/inner.ts": LEAF },
    blocked: true,
  },
  {
    name: "a sibling wire through its door",
    rule: SIBLING,
    entry: "backends/openai-compat/probe.ts",
    source: 'export { value } from "../anthropic-messages/index.ts";',
    targets: { "backends/anthropic-messages/index.ts": LEAF },
    blocked: false,
  },
  {
    name: "the importer's own module internals",
    rule: SIBLING,
    entry: "backends/openai-compat/probe.ts",
    source: 'export { value } from "./inner.ts";',
    targets: { "backends/openai-compat/inner.ts": LEAF },
    blocked: false,
  },
  {
    name: "a loose file under a grouping area, which is its own door",
    rule: SIBLING,
    entry: "backends/openai-compat/probe.ts",
    source: 'export { value } from "#src/contract/http.ts";',
    targets: { "contract/http.ts": LEAF },
    blocked: false,
  },
  {
    name: "a loose grouping-area file into a module's internals",
    rule: LOOSE,
    entry: "plan/probe.ts",
    source: 'export { value } from "#src/capability/inner.ts";',
    targets: { "capability/inner.ts": LEAF },
    blocked: true,
  },
  {
    name: "a loose backends file into a wire's internals",
    rule: LOOSE,
    entry: "backends/probe.ts",
    source: 'export { value } from "./anthropic-messages/inner.ts";',
    targets: { "backends/anthropic-messages/inner.ts": LEAF },
    blocked: true,
  },
  {
    name: "a loose backends file into a wire's door",
    rule: LOOSE,
    entry: "backends/probe.ts",
    source: 'export { value } from "./anthropic-messages/index.ts";',
    targets: { "backends/anthropic-messages/index.ts": LEAF },
    blocked: false,
  },
  {
    name: "the transport floor into a wire's door",
    rule: SEAM_FLOOR,
    entry: "backends/http/probe.ts",
    source: 'export { value } from "#backends/wire";',
    targets: { "backends/wire/index.ts": LEAF },
    blocked: true,
  },
  {
    name: "the transport floor into its own files",
    rule: SEAM_FLOOR,
    entry: "backends/http/probe.ts",
    source: 'export { value } from "./inner.ts";',
    targets: { "backends/http/inner.ts": LEAF },
    blocked: false,
  },
  {
    name: "an OpenRouter reader into the agent-sdk wire",
    rule: FIREWALL,
    entry: "catalog/readers/openrouter.ts",
    source: 'export { value } from "#src/backends/agent-sdk/inner.ts";',
    targets: { "backends/agent-sdk/inner.ts": LEAF },
    blocked: true,
  },
  {
    name: "an OpenRouter capability source into the agent-sdk wire through a helper",
    rule: FIREWALL,
    entry: "capability/sources/measured/openrouter.ts",
    source: 'export { value } from "../helper.ts";',
    targets: { "capability/sources/helper.ts": REACH_AGENT_SDK, "backends/agent-sdk/inner.ts": LEAF },
    blocked: true,
  },
  {
    name: "a hosted wire into the agent-sdk wire",
    rule: FIREWALL,
    entry: "backends/openai-compat/probe.ts",
    source: 'export { value } from "#src/backends/agent-sdk/inner.ts";',
    targets: { "backends/agent-sdk/inner.ts": LEAF },
    blocked: true,
  },
  {
    name: "a reader that is not OpenRouter's into the agent-sdk wire",
    rule: FIREWALL,
    entry: "catalog/readers/other.ts",
    source: 'export { value } from "#src/backends/agent-sdk/inner.ts";',
    targets: { "backends/agent-sdk/inner.ts": LEAF },
    blocked: false,
  },
];

test.for(CASES)("the $rule rule judges $name (blocked=$blocked)", async (row, { plantedTree }) => {
  const entry = `${SRC}/${row.entry}`;
  const root = await plantedTree({
    "packages/inference/package.json": PACKAGE,
    [entry]: row.source,
    ...Object.fromEntries(Object.entries(row.targets).map(([target, source]) => [`${SRC}/${target}`, source])),
  });
  const violations = await cruiseRules(root, [entry], [row.rule]);
  expect(unresolvable(violations)).toEqual([]);
  expect(fires(violations, row.rule, [entry])).toBe(row.blocked);
});
