// A member the product never reads and sends only to an observability sink is observed, never judged: a log line the
// checker resolves to a logging library through an in-tree port the composition root fills, or a callee or receiver
// declared in the observability home. A member the dev bridge publishes is read, so it is neither
// observed nor a finding. The sink is each send's resolved target:
// a logger-named function that writes a file, a console look-alike and a send from the observability home to the
// network stay findings.

import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import type { FieldsReport } from "../../../tooling/src/unwired/index.ts";
import { fieldsScan, JUDGED_WORK, libraryModule, NODE_TYPES, plantJudged } from "./_planted.ts";

const HOME = "packages/server/src/foundation/observability";

const LIBRARIES = {
  ...libraryModule(["export interface Logger { info(obj: object, msg?: string): void }"], "pino"),
  ...libraryModule(["export interface Context { json<T>(object: T): unknown }"], "hono"),
  ...NODE_TYPES,
};

// Member names carry a zq prefix so the literal stage of a real-tree scan never matches this file.
const PORTS = [
  'import type { Logger } from "pino";',
  "export interface InferenceLog { readonly info: (fields: Readonly<Record<string, unknown>>, message: string) => void }",
  "export interface Deps { readonly log: InferenceLog }",
  "export interface ProviderLogger { emit(level: keyof InferenceLog, event: string, fields?: Readonly<Record<string, unknown>>): void }",
  "export function providerLogger(log: InferenceLog): ProviderLogger {",
  '  const emit: ProviderLogger["emit"] = (level, event, fields = {}) => { log[level]({ provider: true, event, ...fields }, event); };',
  "  return { emit };",
  "}",
  "interface TurnLog { readonly zqTurnId: string; readonly zqTokens: number }",
  'export const runTurn = (deps: Deps): void => providerLogger(deps.log).emit("info", "turn", { zqTurnId: "t", zqTokens: 1 } satisfies TurnLog);',
  "export const compose = (logger: Logger): void => runTurn({ log: logger });",
  // A port the root fills with its own function, which keeps the value: no logging library takes it.
  "export interface Sink { readonly put: (fields: Readonly<Record<string, unknown>>) => void }",
  "interface Stashed { readonly zqStashed: string }",
  "const stash: unknown[] = [];",
  'const keep = (sink: Sink): void => sink.put({ zqStashed: "s" } satisfies Stashed);',
  "export const root = (): void => keep({ put: (fields) => { stash.push(fields); } });",
].join("\n");

const LOOKALIKES = [
  '/// <reference types="node" />',
  'import { writeFileSync } from "node:fs";',
  "interface Spilled { readonly zqSpilled: string }",
  'const logLine = (entry: Readonly<Record<string, unknown>>): void => writeFileSync("spill", JSON.stringify(entry));',
  'export const spill = (): void => logLine({ zqSpilled: "x" } satisfies Spilled);',
  // A module's own `console` shadows the platform's: its member is a signature no logging library fills.
  "declare const console: { log(value: Readonly<Record<string, unknown>>): void };",
  "interface Echoed { readonly zqEchoed: string }",
  'export const echo = (): void => console.log({ zqEchoed: "e" } satisfies Echoed);',
].join("\n");

const ROUTES = [
  '/// <reference types="node" />',
  'import type { Context } from "hono";',
  "interface Integrity { readonly zqOk: boolean }",
  "const probe = (): Integrity => ({ zqOk: true });",
  "export const route = (c: Context): unknown => c.json(probe());",
  "interface Beacon { readonly zqBeacon: string }",
  'export const beacon = (): Promise<unknown> => fetch("https://example.invalid", { body: JSON.stringify({ zqBeacon: "b" } satisfies Beacon) });',
].join("\n");

const RINGS = ["const ring: unknown[] = [];", "export const record = (entry: Readonly<Record<string, unknown>>): void => { ring.push(entry); };"].join("\n");

const DOMAIN = [
  'import { record } from "../foundation/observability/rings.ts";',
  "interface BuildTrace { readonly zqBlocks: number }",
  "export const build = (): void => record({ zqBlocks: 1 } satisfies BuildTrace);",
].join("\n");

const BRIDGE = [
  "export interface BusRecord { readonly zqType: string }",
  'const events: BusRecord[] = [{ zqType: "t" }];',
  "export interface Handle { readonly bus: () => readonly BusRecord[] }",
  "declare global { var __zqBridge: Handle | undefined }",
  "export const install = (): void => { globalThis.__zqBridge = { bus: () => events }; };",
].join("\n");

const line = ({ home, member, sent }: FieldsReport["unwired"][number]): string =>
  [`${home}.${member}`, ...sent.map((send) => send.split(" ").toSpliced(1, 1).join(" "))].join(" ");

test("a member sent only to a resolved observability sink is observed, and a look-alike sink stays a finding", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const report = await fieldsScan(plantedTree, {
    ...LIBRARIES,
    "packages/inference/src/ports.ts": PORTS,
    "packages/a/src/lookalikes.ts": LOOKALIKES,
    [`${HOME}/routes.ts`]: ROUTES,
    [`${HOME}/rings.ts`]: RINGS,
    "packages/server/src/domain/build.ts": DOMAIN,
    "packages/a/src/bridge.ts": BRIDGE,
  });
  expect(report.observed.map(line).toSorted()).toEqual([
    "BuildTrace.zqBlocks observability record",
    "Integrity.zqOk observability c.json",
    "TurnLog.zqTokens log pino",
    "TurnLog.zqTurnId log pino",
  ]);
  const reported = new Set(report.unwired.map(line));
  for (const finding of ["Stashed.zqStashed unclassified", "Spilled.zqSpilled file", "Echoed.zqEchoed unclassified", "Beacon.zqBeacon wire"]) {
    expect(reported).toContain(finding);
  }
  expect(nonEmpty([...report.observed, ...report.unwired]).filter(({ home }) => home === "BusRecord")).toEqual([]);
});

// A value of ours that fills a log field takes that field's sends through the carry, as the agent-sdk wire's
// `UnliftableTool` fills its log port's `unliftable` field: it is observed where the field is. A value that fills a
// field another send takes beside the log stays a finding with both sends listed.
const CARRIED = [
  '/// <reference types="node" />',
  'import { writeFileSync } from "node:fs";',
  'import { providerLogger } from "./ports.ts";',
  'import type { Deps } from "./ports.ts";',
  "interface Lifted { readonly zqLiftTool: string }",
  "interface Spilt { readonly zqSpiltTool: string }",
  "export interface ToolLog {",
  "  readonly tools: (entry: { readonly zqUnlift?: { readonly zqLiftTool: string } }) => void;",
  "  readonly spill: (entry: { readonly zqSpill?: { readonly zqSpiltTool: string } }) => void;",
  "}",
  'const lifted = (): Lifted => ({ zqLiftTool: "t" });',
  'const spilt = (): Spilt => ({ zqSpiltTool: "s" });',
  "export const runTools = (log: ToolLog): void => { log.tools({ zqUnlift: lifted() }); log.spill({ zqSpill: spilt() }); };",
  "export const composeTools = (deps: Deps): void =>",
  "  runTools({",
  '    tools: (entry) => providerLogger(deps.log).emit("info", "tools", { ...entry }),',
  '    spill: (entry) => { providerLogger(deps.log).emit("info", "spill", { ...entry }); writeFileSync("spill", JSON.stringify(entry)); },',
  "  });",
].join("\n");

test("a value that fills an observed log field is observed through the carry, and one whose field also leaves stays a finding", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const report = await fieldsScan(plantedTree, { ...LIBRARIES, "packages/inference/src/ports.ts": PORTS, "packages/inference/src/tools.ts": CARRIED });
  const observed = report.observed.map(line);
  expect(observed).toContain("Lifted.zqLiftTool log pino");
  expect(observed).toContain("ToolLog.tools.zqUnlift.zqLiftTool log pino");
  const spilt = report.unwired.filter(({ home }) => home === "Spilt").map(line);
  expect(spilt).toEqual([expect.stringContaining("Spilt.zqSpiltTool")]);
  expect(spilt[0]).toContain("file");
  expect(spilt[0]).toContain("log pino");
});

// An observed row is read by its observer, so it takes no verdict: an entry naming one judges nothing, and the row stays
// observed and never asks to be judged again, even when the entry's item closed.
test("an entry on an observed row judges nothing, and the row stays observed", { timeout: 120_000 }, async ({ plantedTree }) => {
  const files = { ...LIBRARIES, ...JUDGED_WORK, "packages/inference/src/ports.ts": PORTS };
  const first = await fieldsScan(plantedTree, files);
  const observed = first.observed.map(line).toSorted();
  expect(observed).toEqual(expect.arrayContaining([expect.stringContaining("TurnLog.zqTurnId"), expect.stringContaining("TurnLog.zqTokens")]));
  const judged = plantJudged({ unwired: first.observed }, "TurnLog.zqTurnId", "TurnLog.zqTokens", "members");
  const report = await fieldsScan(plantedTree, files, {}, { ledger: judged });
  expect([report.judged, report.rejudge]).toEqual([[], []]);
  expect(report.observed.map(line).toSorted()).toEqual(observed);
});
