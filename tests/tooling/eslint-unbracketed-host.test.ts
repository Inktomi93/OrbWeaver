// orb/unbracketed-host-judgement refuses an address judgement whose argument is a URL host still spelled with its IPv6
// brackets, read directly, through string calls, a conditional, any write of a variable, a destructured `hostname` or
// a helper's parameter, and passes a host unbracketed first.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";
import { scaledBudget } from "./_load-budget.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "orb/unbracketed-host-judgement";
const VERB = "packages/server/src/domain/connection/verbs/probe.ts";
const HEADER = [
  'import { parseIp, unbracketHost } from "@orb/kit/ip";',
  'import { isInRanges, isPrivateOrLoopback } from "#infra/network";',
  "declare const url: URL;",
  "declare const ranges: readonly string[];",
].join("\n");

const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, VERB));
}, scaledBudget(60_000));

async function findings(body: string): Promise<readonly Linter.LintMessage[]> {
  const filename = join(ROOT, VERB);
  const config = await resolvedConfig(eslint, filename);
  const source = `${HEADER}\n${body}\n`;
  const messages = new Linter().verify(
    source,
    {
      files: ["**/*.{ts,tsx}"],
      plugins: config.plugins,
      languageOptions: { parser: tseslint.parser, parserOptions: { project: false, projectService: false } },
      rules: { [RULE]: config.rules[RULE] ?? "off" },
    },
    { filename },
  );
  expect(
    messages.filter(({ fatal }) => fatal === true),
    source,
  ).toEqual([]);
  return messages.filter(({ ruleId }) => ruleId === RULE);
}

test.for([
  ["a direct read", "export const judged = parseIp(url.hostname);"],
  ["a lower-cased read", "export const judged = isInRanges(url.hostname.toLowerCase(), ranges);"],
  ["a read bound to a const first", "const host = url.hostname.toLowerCase();\nexport const judged = isPrivateOrLoopback(host);"],
  ["a hand-made unbracket", 'export const judged = parseIp(url.hostname.replace(/^\\[|\\]$/gu, ""));'],
  ["a conditional arm", 'export const judged = (local: boolean): boolean => isPrivateOrLoopback(local ? "127.0.0.1" : url.hostname);'],
  ["an optional read", 'declare const maybe: URL | null;\nexport const judged = parseIp(maybe?.hostname ?? "");'],
  ["a destructured read", "const { hostname } = url;\nexport const judged = parseIp(hostname);"],
  ["a renamed destructured read with a default", 'const { hostname: host = "" } = url;\nexport const judged = isPrivateOrLoopback(host);'],
  ["a destructured parameter", "export const judged = ({ hostname }: URL): boolean => isPrivateOrLoopback(hostname);"],
  ["a let host trimmed in place", "let host = url.hostname;\nhost = host.trim();\nexport const judged = parseIp(host);"],
  ["a let host assigned after its declaration", 'let host = "";\nhost = url.hostname;\nexport const judged = parseIp(host);'],
  ["a let host destructured after its declaration", 'let host = "";\n({ hostname: host } = url);\nexport const judged = parseIp(host);'],
  ["a helper's parameter", "function judge(host: string): boolean {\n  return parseIp(host) !== null;\n}\nexport const judged = judge(url.hostname);"],
  [
    "an arrow helper's later parameter",
    "const inRange = (list: readonly string[], host: string): boolean => isInRanges(host, list);\nexport const judged = inRange(ranges, url.hostname.toLowerCase());",
  ],
] as const)("refuses %s", async ([, body]) => {
  expect((await findings(body)).map(({ line }) => line)).toHaveLength(1);
});

test.for([
  ["an unbracketed read", "export const judged = parseIp(unbracketHost(url.hostname));"],
  ["an unbracketed read bound to a const", "const host = unbracketHost(url.hostname).toLowerCase();\nexport const judged = isPrivateOrLoopback(host);"],
  ["a socket address", "declare const peer: string;\nexport const judged = isInRanges(peer, ranges);"],
  ["a host read by a function that is no address judgement", 'export const named = url.hostname.endsWith(".lan");'],
  ["a destructured field that is no host", "const { port } = url;\nexport const judged = parseIp(port);"],
  ["a let host destructured from a field that is no host", 'let host = "";\n({ port: host } = url);\nexport const judged = parseIp(host);'],
  ["a let host unbracketed in every write", "let host = unbracketHost(url.hostname);\nhost = host.trim();\nexport const judged = parseIp(host);"],
  [
    "a helper every call passes an unbracketed host or a socket address",
    "declare const peer: string;\nfunction judge(host: string): boolean {\n  return parseIp(host) !== null;\n}\nexport const judged = [judge(unbracketHost(url.hostname)), judge(peer)];",
  ],
] as const)("passes %s", async ([, body]) => {
  expect(await findings(body)).toEqual([]);
});

test("the rule runs on every package source file, so the defect class cannot return outside the egress", async () => {
  const config = await resolvedConfig(eslint, join(ROOT, "packages/kit/src/ip/probe.ts"));
  expect(config.rules[RULE]).toEqual([2]);
});
