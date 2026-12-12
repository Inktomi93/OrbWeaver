// Consolidated acceptance: CLI lifecycle ownership, strict modal dispatch, explicit refusal
// redirects, report parsing, scenario/session lifetime truth, and descriptor-owned help completeness.

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@orb/testkit/tooling";
import { vi } from "vitest";
import { sectionTables } from "../../../../tooling/src/floor/prose/markdown-structure.ts";
import { parseSnapArgs, parseSnapReportArgs, prepareScenario, snapFlagDescriptors } from "../../../../tooling/src/snap/index.ts";
import { SESSION_ONLY_FLAGS, sessionOnlyFlagsIn } from "../../../../tooling/src/snap/lib/session-plan.ts";
import { INTERNAL_FLAGS } from "../../../../tooling/src/snap/ops/flag-grammar.ts";
import { FLAG_HANDLERS } from "../../../../tooling/src/snap/ops/flags-handlers.ts";
import { scaledBudget } from "../../_load-budget.ts";

const ROOT = fileURLToPath(new URL("../../../..", import.meta.url));
vi.setConfig({ testTimeout: scaledBudget(15_000) });

function grammarCode(grammar: ReturnType<typeof snapFlagDescriptors>[number]["grammar"]): "B" | "V" | "O" {
  if (grammar === "boolean") {
    return "B";
  }
  return grammar === "required-value" ? "V" : "O";
}

// The six CLI children are independent, so they run at once: the test's wall clock is one child's, and the
// file's 15 s ceiling covers one child's own 10 s budget plus the fixture's spawn cost.
test("admin and maintainer modes refuse unrelated drive/output args before any run slot or browser/stage allocation", async ({ runCli }) => {
  const refusals = [
    ["--stage-status", "--click", "body"],
    ["--session-status", "--json"],
    ["--session-export", "p-x", "--eval", "1"],
    ["--materialize-devtools-assets", "--json"],
  ];
  const plain = [["--stage-status"], ["--session-status"]];
  const results = await Promise.all([...refusals, ...plain].map((argv) => runCli("snap", argv, { timeoutMs: scaledBudget(10_000) })));
  results.forEach((result, index) => {
    const argv = [...refusals, ...plain][index] ?? [];
    expect(result.code, `${argv.join(" ")}\n${result.stdout}\n${result.stderr}`).toBe(index < refusals.length ? 3 : 0);
    expect(result.stdout).not.toContain("run slot");
  });
  for (const result of results.slice(0, refusals.length)) {
    expect(result.stdout).toContain("strict modal mode");
  }
});

test("report filters reject a following flag as the missing value without consuming it", () => {
  const arm = parseSnapReportArgs(["--report", "latest", "--arm", "--all"]);
  expect(arm.errors).toContain("--arm requires a non-empty value");
  expect(arm.query?.mode).toBe("all");
  expect(arm.query?.arm).toBeNull();
  const page = parseSnapReportArgs(["--report", "latest", "--text", "--page", "2"]);
  expect(page.errors).toContain("--text requires a non-empty value");
  expect(page.query?.page).toBe(2);
});

test("the public report arm spelling perf canonicalizes to the typed interaction-perf arm", () => {
  expect(parseSnapReportArgs(["--report", "latest", "--arm", "perf"]).query?.arm).toBe("interaction-perf");
  expect(parseSnapReportArgs(["--report", "latest", "--arm", "interaction-perf"]).query?.arm).toBe("interaction-perf");
});

/** THE PERF-METER DOOR'S RECIPE PIN IS RETIRED WITH THE DOOR. It asserted that
 *  the perf meter's full legacy dialect printed a shell-safe modern Snap
 *  recipe for every legacy word — an argv TRANSLATION layer, which is exactly what the owner's
 *  no-doors/no-shims ruling deleted. What survives is one rung weaker and one rung honester: the door
 *  refuses by name and points at the arm, pinned once for every folded tool in
 *  `unified-instrument.suite.int.test.ts` ("the folded tool dirs are NOT programs"), and the retired
 *  FLAG spellings still refuse naming their replacement — which the next test below still proves. */

test("scenario checkpoints refuse every explicit browser-lifetime flag while outer load and call work survive into each plan", async ({ scratch }) => {
  const path = `${scratch}/truth.json`;
  await writeFile(
    path,
    JSON.stringify({
      name: "truth",
      checkpoints: [
        { name: "clean", args: ["/", "--eval", "checkpoint"] },
        { name: "drift", args: ["/", "--cpu-throttle", "1", "--scale", "css"] },
      ],
    }),
  );
  const outer = parseSnapArgs([
    "--scenario",
    path,
    "--cpu-throttle",
    "4",
    "--network",
    "slow-4g",
    "--scale",
    "2",
    "--eval",
    "outer",
    "--watch",
    "2000",
    "--every",
    "250",
  ]);
  const prepared = await prepareScenario(outer, path);
  const clean = prepared.checkpoints[0];
  expect(clean?.cpuThrottle).toBe(4);
  expect(clean?.network).toBe("slow-4g");
  expect(clean?.scale).toEqual(outer.scale);
  expect(clean?.errors).toEqual(["clean: scenario checkpoints do not support --watch/--baseline/--diff"]);
  expect(clean?.eval.map((entry) => entry.expr)).toEqual(["outer", "checkpoint"]);
  expect(clean?.watchMs).toBe(2000);
  expect(clean?.watchEveryMs).toBe(250);
  expect(prepared.checkpoints[1]?.errors).toContainEqual(expect.stringContaining("browser-lifetime flags (--cpu-throttle --scale)"));
  const matrixOuter = parseSnapArgs(["--matrix", "--scenario", path, "--isolated"]);
  const matrixPrepared = await prepareScenario(matrixOuter, path);
  expect(matrixPrepared.checkpoints[0]?.isolated).toBe(true);
  expect(matrixPrepared.checkpoints[0]?.errors).toEqual([]);
});

test("scenario taps inherit the outer touch device and refuse a desktop outer context", async ({ scratch }) => {
  const path = join(scratch, "tap-scenario.json");
  await writeFile(path, JSON.stringify({ name: "tap", checkpoints: [{ name: "touch", args: ["/", "--tap", "#tap"] }] }));

  const mobile = parseSnapArgs(["--scenario", path, "--mobile"]);
  const mobilePlan = await prepareScenario(mobile, path);
  expect(mobilePlan.checkpoints[0]?.device).toBe(mobile.device);
  expect(mobilePlan.checkpoints[0]?.errors).toEqual([]);

  const desktopPlan = await prepareScenario(parseSnapArgs(["--scenario", path]), path);
  expect(desktopPlan.checkpoints[0]?.errors).toContainEqual(expect.stringContaining("--tap needs a touch-capable context"));
});

test("a later session call cannot silently replace no-failure-evidence, and ownerless modifiers refuse while parent twins pass", () => {
  expect(SESSION_ONLY_FLAGS.has("--no-failure-evidence")).toBe(true);
  expect(sessionOnlyFlagsIn(["--eval", "1", "--visitor"]), "the relay header is a context property, set once at boot").toEqual(["--visitor"]);
  expect(sessionOnlyFlagsIn(["--no-failure-evidence", "--eval", "1"])).toEqual(["--no-failure-evidence"]);
  for (const [argv, message] of [
    [["--scenario-summary"], "requires --scenario"],
    [["--every", "250"], "requires --watch"],
    [["--motion-window", "100"], "requires --motion"],
    [["--motion-no-throttle"], "requires --motion"],
    [["--force"], "requires --stage-down or --session-close"],
    [["--fixture-base", "http://127.0.0.1:5175"], "require --contexts"],
  ] as const) {
    expect(parseSnapArgs([...argv]).errors).toContainEqual(expect.stringContaining(message));
  }
  expect(parseSnapArgs(["--scenario", "x.json", "--scenario-summary"]).errors).toEqual([]);
  expect(parseSnapArgs(["--watch", "1000", "--every", "250"]).errors).toEqual([]);
  expect(parseSnapArgs(["--motion", "body", "--motion-window", "100", "--motion-no-throttle"]).errors).toEqual([]);
  expect(parseSnapArgs(["--stage-down", "--force"]).errors).toEqual([]);
  expect(parseSnapArgs(["--as", "owner", "--fixture-base", "http://127.0.0.1:5175"]).errors).toEqual([]);
});

test("approved cleanup has one accepted spelling and each retired spelling refuses with its replacement", () => {
  const replacements = {
    "--press": "--force-click",
    "--ls": "--local-storage",
    "--sse": "--stream-settle",
    "--summary": "--scenario-summary",
    "--owner": "--stage-owner",
  } as const;
  for (const [oldFlag, replacement] of Object.entries(replacements)) {
    expect(FLAG_HANDLERS[oldFlag]).toBeUndefined();
    expect(FLAG_HANDLERS[replacement]).toBeDefined();
    expect(parseSnapArgs([oldFlag]).errors).toContainEqual(expect.stringContaining(`did you mean ${replacement}`));
  }
  // THE SIBLING CLIs' SPELLINGS ARE A DIFFERENT CASE and left this table at (owner ruling): the
  // product is unlaunched, so nobody outside this repo ever typed `--jsclick`/`--wheelburst`/`--cycles`
  // and there is no one to refuse by name. They must still be GONE from the handler map, which is the
  // half that would otherwise rot into a silently-accepted second spelling.
  for (const [oldFlag, replacement] of [
    ["--jsclick", "--dom-click"],
    ["--wheelburst", "--wheel-burst"],
    ["--cycles", "--perf-cycles"],
  ] as const) {
    expect(FLAG_HANDLERS[oldFlag]).toBeUndefined();
    expect(FLAG_HANDLERS[replacement]).toBeDefined();
    expect(parseSnapArgs([oldFlag]).errors).toEqual([`unknown flag ${oldFlag}`]);
  }
});

test("descriptor-owned help grammar covers every public accepted spelling exactly once and hides snap's own spawned entries", () => {
  const described = snapFlagDescriptors().map((row) => row.flag);
  const publicAccepted = Object.keys(FLAG_HANDLERS)
    .filter((flag) => !INTERNAL_FLAGS.has(flag))
    .sort();
  expect(described).toEqual(publicAccepted);
  expect(new Set(described).size).toBe(described.length);
  for (const internal of INTERNAL_FLAGS) {
    expect(described, `${internal} is snap's own child entry, never an operator spelling`).not.toContain(internal);
    expect(FLAG_HANDLERS[internal], `${internal} is still ACCEPTED — hidden is not the same as gone`).toBeDefined();
  }
});

const AUDIT_DOC = "tooling/src/snap/ops/cli-argv-audit-2026-09-03.md";
const FLAG_INVENTORY = { depth: 3, text: "Accepted flags" } as const;
const REPORT_READER_FLAGS = { depth: 3, text: "Report-reader flags handled before normal parsing" } as const;

/** One audit-table row keyed by its header names, so a moved or inserted column changes no read. */
type AuditRow = ReadonlyMap<string, string>;

function auditRows(source: string, heading: typeof FLAG_INVENTORY | typeof REPORT_READER_FLAGS): readonly AuditRow[] {
  return sectionTables(source, heading).flatMap((table) => table.rows.map((cells) => new Map(table.header.map((name, at) => [name, cells[at] ?? ""]))));
}

const code = (cell: string | undefined): string => /^`([^`]+)`/u.exec(cell ?? "")?.[1] ?? "";

test("the audit reader finds each row by header name and section heading, whatever the column order", () => {
  const source = ["### Accepted flags", "", "| Verdict | Flag | Help |", "| - | - | - |", "| KEEP | `--out` | owned |", ""].join("\n");
  expect(auditRows(source, FLAG_INVENTORY).map((row) => [code(row.get("Flag")), row.get("Help"), row.get("Verdict")])).toEqual([["--out", "owned", "KEEP"]]);
  expect(auditRows(source.replace("### Accepted flags", "### Flags"), FLAG_INVENTORY)).toEqual([]);
});

test("the durable accepted-flag ledger matches every executable descriptor grammar, not membership alone", async () => {
  const source = await readFile(join(ROOT, AUDIT_DOC), "utf8");
  const rows = new Map(auditRows(source, FLAG_INVENTORY).map((row) => [code(row.get("Flag")), row]));
  const ledger = new Map([...rows].map(([flag, row]) => [flag, /^`([BVO])(?:,[^`]*)?`/u.exec(row.get("Grammar / repetition") ?? "")?.[1] ?? ""]));
  const descriptors = snapFlagDescriptors({ includeInternal: true });
  const executable = new Map(descriptors.map((row) => [row.flag, grammarCode(row.grammar)]));
  expect(Object.fromEntries(ledger)).toEqual(Object.fromEntries(executable));
  for (const descriptor of descriptors) {
    expect(rows.get(descriptor.flag)?.get("Help"), descriptor.flag).toBe(INTERNAL_FLAGS.has(descriptor.flag) ? "internal" : "owned");
  }
  for (const row of rows.values()) {
    expect([...row.values()].join(" | ")).not.toMatch(/incidental|broken|currently drifts/u);
  }
  for (const flag of ["--cpu-throttle", "--scale"]) {
    expect(rows.get(flag)?.get("Scenario / matrix")).toContain("one shared scenario/session browser lifetime; raw checkpoint drift refused");
  }
  expect(rows.get("--out")?.get("Overlap")).toContain("typed through the session request; custom JSON/HAR/trace artifacts enter the immutable index");
  const sessionExport = rows.get("--session-export");
  expect(sessionExport?.get("Scenario / matrix")).toContain("typed `exportOut` reaches the daemon");
  expect(sessionExport?.get("Verdict")).toBe("KEEP");
  const reportReader = new Map(auditRows(source, REPORT_READER_FLAGS).map((row) => [code(row.get("Flag")), row]));
  for (const flag of ["--arm", "--channel", "--source", "--category", "--text", "--window"]) {
    expect(reportReader.get(flag)?.get("Overlap"), flag).toContain("missing value refuses without consuming the next flag");
  }
});
