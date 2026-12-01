// The mod against a scripted doc CLI: each tool's input becomes the argv the CLI parses, a CLI refusal reaches the
// model verbatim, a subagent can neither see nor call a write tool, a bulk dry run changes nothing while its apply
// runs exactly the command it showed, and the /board pane draws a seeded board and redraws when docs/work changes.
// Nothing runs beneath the plugin: the hooks here stand for the engine, the session and the CLI process.
// biome-ignore lint/correctness/noUndeclaredDependencies: `claude-code` is the engine's virtual module for mods, provided at load, never an npm package.
import type { On, ProcessRunResult } from "claude-code";
// biome-ignore lint/correctness/noUndeclaredDependencies: `claude-code/testing` is the engine's test kit, provided by `claude plugin test`, never an npm package.
import type { Engine, MockClock } from "claude-code/testing";
// biome-ignore lint/correctness/noUndeclaredDependencies: `claude-code/testing` is the engine's test kit, provided by `claude plugin test`, never an npm package.
import { expect, mock, test } from "claude-code/testing";

const ROOT = "/repo";
const NODE_CLI = `${ROOT}/tooling/src/doc/cli.ts`;
const USAGE = "usage: pnpm doc <verb> …\n  set <id…> [open|doing|blocked|done] [--lane x]";
const REFUSAL = "doc set — NOTHING WRITTEN; 1 refusal(s):\n  999: no such item under docs/work/ — pnpm doc overview lists them";
const SEED = [
  {
    id: 12,
    path: "docs/work/0012-a.md",
    title: "Split the ledger",
    kind: "work",
    state: "open",
    priority: "P1",
    challenge: "B",
    area: "docs",
    lane: null,
    blocked: null,
    plan: "alpha",
  },
  {
    id: 14,
    path: "docs/work/0014-b.md",
    title: "Pane refresh",
    kind: "bug",
    state: "doing",
    priority: null,
    challenge: null,
    area: null,
    lane: "wt/pane",
    blocked: null,
    plan: null,
  },
];
const POLL_MS = 5000;

interface Ran {
  argv: string[];
  stdin?: string;
}

interface Board {
  overview: string[];
  work: string;
}

const exited = (exitCode: number, stdout: string, stderr = ""): ProcessRunResult => ({
  exitCode,
  stdout,
  stderr,
  isStdoutTruncated: false,
  isStderrTruncated: false,
});

/** The scripted doc CLI: what each verb prints for the seeded board. */
function cliReply(argv: readonly string[], board: Board): ProcessRunResult {
  const [verb, first] = argv;
  if (verb === "set" && first === "999") {
    return exited(1, "", `${REFUSAL}\n`);
  }
  if (verb === "search" && argv.includes("--json")) {
    return exited(0, `${JSON.stringify(argv.includes("--lane") ? SEED.filter((item) => item.lane === "wt/pane") : SEED)}\n`);
  }
  const printed: Readonly<Record<string, string>> = {
    help: USAGE,
    overview: board.overview.join("\n"),
    drift: "0014: lane wt/pane has no worktree",
    stats: "live items 2\nstatus by priority",
  };
  return exited(0, `${printed[verb ?? ""] ?? `doc ${verb} — wrote 1 file(s)`}\n`);
}

/** A scripted engine beneath the plugin: the session, the registrations, the work tree and the doc CLI. */
function engine(on: On, board: Board): Ran[] {
  const ran: Ran[] = [];
  on("session.start", (_, e) => ({ cwd: e.cwd }));
  on("session.cwd", () => ({ value: ROOT }));
  on("tool.register", (_, e) => ({ value: { tool: `mcp__orb-board__${e.name}` } }));
  on("command.register", () => ({ value: { command: "board" } }));
  on("ui.open", () => ({ value: { isPlaced: true } }));
  on("tool.offer", () => ({ isOffered: true }));
  on("fs.list", () => ({ value: [{ name: board.work, kind: "file", size: 1, mtimeMs: 1, isLink: false }] }));
  on("fs.read", () => ({ value: "| Rank | Plan | Status |\n| 1 | [Alpha](alpha/design.md) | active |\n" }));
  on("process.run", (_, e) => {
    const [bin, cli, ...argv] = e.argv;
    if (bin === "git") {
      return { value: exited(0, `${ROOT}\n`) };
    }
    expect([bin, cli]).toEqual(["node", NODE_CLI]);
    ran.push({ argv, ...(e.init?.stdin === undefined ? {} : { stdin: e.init.stdin }) });
    return { value: cliReply(argv, board) };
  });
  return ran;
}

async function started($: Engine, on: On): Promise<{ ran: Ran[]; clock: MockClock; board: Board }> {
  const board: Board = { overview: ["open (1)", "  0012 [P1] Split the ledger {alpha} (docs)"], work: "0012-a.md" };
  const clock = mock.clock(on);
  const ran = engine(on, board);
  await $.session.start({ cwd: ROOT, surface: "terminal", isInteractive: true });
  return { ran, clock, board };
}

const calls = (ran: readonly Ran[]): string[][] => ran.filter((run) => run.argv[0] !== "help").map((run) => run.argv);

test("each tool maps its input onto the CLI argv it names, and returns the CLI's output", async ($, on) => {
  const { ran } = await started($, on);
  const cases: readonly [Record<string, unknown> & { tool: string }, string[]][] = [
    [
      { tool: "mcp__orb-board__board_set", ids: [12, 14], status: "doing", lane: "wt/x", plan: null, commit: true },
      ["set", "12", "14", "doing", "--lane", "wt/x", "--plan", "-", "--commit"],
    ],
    [{ tool: "mcp__orb-board__board_set", ids: [12], scores: [3, 2, 0, 1, 3] }, ["set", "12", "--scores", "3,2,0,1,3"]],
    [
      { tool: "mcp__orb-board__board_set", ids: [12], scores: [3, 2, 0, 1, 3], challenge: "SSS", override: "SSS" },
      ["set", "12", "--challenge", "SSS", "--override", "SSS", "--scores", "3,2,0,1,3"],
    ],
    [{ tool: "mcp__orb-board__board_show", ids: [12, 14] }, ["show", "12", "14"]],
    [{ tool: "mcp__orb-board__board_show", ids: "4218-4228,4230", brief: true }, ["show", "--ids", "4218-4228,4230", "--brief"]],
    [{ tool: "mcp__orb-board__board_show", ids: [12], sections: ["what", "done"] }, ["show", "12", "--sections", "what,done"]],
    [{ tool: "mcp__orb-board__board_search", text: "ledger", ids: [3, 4] }, ["search", "ledger", "--ids", "3,4"]],
    [{ tool: "mcp__orb-board__board_view", view: "overview", ids: "1-3" }, ["overview", "--ids", "1-3"]],
    [{ tool: "mcp__orb-board__board_view", view: "drift", summary: true }, ["drift", "--summary"]],
    [{ tool: "mcp__orb-board__board_view", view: "path", ids: [12, 14] }, ["path", "12", "14"]],
    [{ tool: "mcp__orb-board__board_view", view: "path", ids: "5-6" }, ["path", "--ids", "5-6"]],
    [{ tool: "mcp__orb-board__board_stats", days: 7 }, ["stats", "--days", "7"]],
    [{ tool: "mcp__orb-board__board_stats" }, ["stats"]],
    [{ tool: "mcp__orb-board__board_next", plan: "alpha", area: "docs", limit: 3 }, ["next", "--plan", "alpha", "--area", "docs", "--limit", "3"]],
    [{ tool: "mcp__orb-board__board_land", mode: "stage", ids: [12] }, ["land", "12", "--stage"]],
    [{ tool: "mcp__orb-board__board_land", mode: "evidence", ids: [12, 14], evidence: "abc123" }, ["land", "12", "14", "--evidence", "abc123"]],
    [{ tool: "mcp__orb-board__board_land", mode: "merged", headMerge: true }, ["land", "--merged", "--head-merge"]],
    [
      { tool: "mcp__orb-board__board_search", text: "ledger split", status: ["open", "doing"], lane: "wt/x", kind: "bug", challenge: ["B", "S"] },
      ["search", "ledger split", "--status", "open,doing", "--lane", "wt/x", "--challenge", "B,S", "--kind", "bug"],
    ],
    [{ tool: "mcp__orb-board__board_view", view: "overview", by: "plan", priority: "P1" }, ["overview", "--by", "plan", "--priority", "P1"]],
    [{ tool: "mcp__orb-board__board_view", view: "drift" }, ["drift"]],
    [{ tool: "mcp__orb-board__board_view", view: "lane", lane: "wt/pane" }, ["search", "--lane", "wt/pane"]],
    [{ tool: "mcp__orb-board__board_view", view: "lane" }, ["overview", "--by", "lane", "--status", "doing"]],
    [
      { tool: "mcp__orb-board__plan_new", slug: "p", rank: 3, title: "P", goal: "Ship it.", "test-plan": "Red first." },
      ["new", "plan", "p", "--rank", "3", "--title", "P", "--goal", "Ship it.", "--test-plan", "Red first."],
    ],
  ];
  for (const [input, argv] of cases) {
    ran.length = 0;
    const done = await $.tool.call(input as Parameters<typeof $.tool.call>[0]);
    expect(calls(ran), input.tool).toEqual([argv]);
    expect(done.deny, input.tool).toBeUndefined();
  }
  ran.length = 0;
  const item = { title: "A", kind: "work", what: "W.", why: "Y.", done: "D.", scores: [1, 0, 1, 1, 0], challenge: "C", plan: "p" };
  expect((await $.tool.call({ tool: "mcp__orb-board__board_item", items: [item, { ...item, title: "B" }], commit: true })).result).toBe(
    "doc item — wrote 1 file(s)",
  );
  expect(ran).toEqual([{ argv: ["item", "--from", "-", "--commit"], stdin: JSON.stringify([item, { ...item, title: "B" }]) }]);
  ran.length = 0;
  await $.tool.call({ tool: "mcp__orb-board__board_item", items: [item], check: true, noDupCheck: true });
  expect(ran).toEqual([{ argv: ["item", "--from", "-", "--check", "--no-dup-check"], stdin: JSON.stringify([item]) }]);
  ran.length = 0;
  const pathless = await $.tool.call({ tool: "mcp__orb-board__board_view", view: "path" });
  expect(pathless.deny).toContain("name the item ids");
  expect(calls(ran)).toEqual([]);
});

test("the multi-step tools run their steps in order with the commit on the last one", async ($, on) => {
  const { ran } = await started($, on);
  await $.tool.call({ tool: "mcp__orb-board__board_edit", id: 12, title: "New", kind: "bug", what: "W.", commit: true });
  expect(calls(ran)).toEqual([
    ["set", "12", "--title", "New", "--kind", "bug"],
    ["edit", "12", "--what", "W.", "--commit"],
  ]);
  ran.length = 0;
  await $.tool.call({
    tool: "mcp__orb-board__plan_edit",
    slug: "p",
    shape: "S.",
    rank: 2,
    status: "parked",
    blocked: "on 12",
    addTasks: [12],
    removeTasks: [14],
  });
  expect(calls(ran)).toEqual([
    ["edit-plan", "p", "--shape", "S.", "--rank", "2"],
    ["status", "parked", "docs/plans/p/design.md", "--blocked", "on 12"],
    ["set", "12", "--plan", "p"],
    ["set", "14", "--plan", "-"],
  ]);
  ran.length = 0;
  const order = await $.tool.call({ tool: "mcp__orb-board__board_view", view: "order" });
  expect(order.result).toContain("[Alpha](alpha/design.md)");
  expect(calls(ran)).toEqual([]);
});

test("a CLI refusal reaches the model verbatim as the call's error, and a later step does not run", async ($, on) => {
  const { ran } = await started($, on);
  const refused = await $.tool.call({ tool: "mcp__orb-board__board_set", ids: [999], status: "open" });
  expect(refused.deny).toBe(REFUSAL);
  ran.length = 0;
  const stopped = await $.tool.call({ tool: "mcp__orb-board__plan_edit", slug: "p", removeTasks: [999], addTasks: [12] });
  expect(stopped.deny).toBe(`doc set — wrote 1 file(s)\n\n${REFUSAL}`);
  expect(calls(ran)).toEqual([
    ["set", "12", "--plan", "p"],
    ["set", "999", "--plan", "-"],
  ]);
});

test("a subagent is not offered a write tool and its call of one is refused before the CLI runs; reads stay open", async ($, on) => {
  const { ran } = await started($, on);
  const provider = { plugin: "orb-board", tier: "user" } as const;
  for (const tool of ["board_item", "board_edit", "board_set", "board_land", "board_bulk", "plan_new", "plan_edit"]) {
    expect((await $.tool.offer({ tool: `mcp__orb-board__${tool}`, provider, for: "list", agentId: "a1" })).isOffered, tool).toBe(false);
    expect((await $.tool.offer({ tool: `mcp__orb-board__${tool}`, provider, for: "list" })).isOffered, tool).toBe(true);
  }
  for (const tool of ["board_show", "board_search", "board_view", "board_stats", "board_next"]) {
    expect((await $.tool.offer({ tool: `mcp__orb-board__${tool}`, provider, for: "list", agentId: "a1" })).isOffered, tool).toBe(true);
  }
  ran.length = 0;
  const refused = await $.tool.call({ tool: "mcp__orb-board__board_set", ids: [12], status: "doing", agentId: "a1" });
  expect(refused.deny).toContain("lanes do not change the board");
  expect(calls(ran)).toEqual([]);
  const read = await $.tool.call({ tool: "mcp__orb-board__board_show", ids: [12], agentId: "a1" });
  expect(read.deny).toBeUndefined();
  expect(calls(ran)).toEqual([["show", "12"]]);
});

test("a bulk dry run shows the matches, each change and the command, and writes nothing; apply needs the same ids", async ($, on) => {
  const { ran } = await started($, on);
  const filter = { lane: "wt/pane" };
  const set = { status: "blocked", blocked: "owner" };
  const dry = await $.tool.call({ tool: "mcp__orb-board__board_bulk", filter, set, commit: true });
  expect(dry.result).toBe(
    [
      "board_bulk dry run: 1 item(s) match.",
      "  0014 Pane refresh: status doing -> blocked, blocked none -> owner",
      "Would run: pnpm doc set 14 blocked --blocked owner --commit",
      "Apply with apply: true and ids: [14].",
    ].join("\n"),
  );
  expect(calls(ran)).toEqual([["search", "--lane", "wt/pane", "--json"]]);
  ran.length = 0;
  const stale = await $.tool.call({ tool: "mcp__orb-board__board_bulk", filter, set, apply: true, ids: [12, 14] });
  expect(stale.deny).toContain("the filter now matches [14], not the ids given [12, 14]");
  expect(calls(ran)).toEqual([["search", "--lane", "wt/pane", "--json"]]);
  ran.length = 0;
  await $.tool.call({ tool: "mcp__orb-board__board_bulk", filter, set, apply: true, ids: [14], commit: true });
  expect(calls(ran)).toEqual([
    ["search", "--lane", "wt/pane", "--json"],
    ["set", "14", "blocked", "--blocked", "owner", "--commit"],
  ]);
});

const PANE = {
  plugin: "orb-board",
  component: "Pane",
  requestId: "board",
  props: { title: "Board", isFocused: false, bodyColumns: 100, placement: "dock", scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const;

test("the pane draws the seeded board and drift, refilters by plan, and redraws when docs/work changes", async ($, on) => {
  const { ran, clock, board } = await started($, on);
  await clock.advance(POLL_MS);
  for (const surface of ["terminal", "desktop"] as const) {
    const ui = await $.ui.mount({ ...PANE, surface });
    expect((await ui.find({ type: "Text", text: /0012 \[P1\] Split the ledger/u }))?.text).toBe("  0012 [P1] Split the ledger {alpha} (docs)");
    expect((await ui.find({ type: "Text", text: /no worktree/u }))?.text).toBe("0014: lane wt/pane has no worktree");
    await ui.unmount();
  }
  ran.length = 0;
  const ui = await $.ui.mount({ ...PANE, surface: "desktop" });
  await ui.select({ key: "plan", value: "alpha" });
  expect(calls(ran)).toContainEqual(["overview", "--plan", "alpha"]);
  // The stats view asks the CLI for stats and draws them in place of the board.
  ran.length = 0;
  await ui.select({ key: "view", value: "stats" });
  expect(calls(ran)).toContainEqual(["stats"]);
  expect((await ui.find({ type: "Text", text: /^live items 2$/u }))?.text).toBe("live items 2");
  expect(await ui.find({ type: "Text", text: /Split the ledger/u })).toBeUndefined();
  await ui.select({ key: "view", value: "board" });
  expect((await ui.find({ type: "Text", text: /Split the ledger/u }))?.text).toBe("  0012 [P1] Split the ledger {alpha} (docs)");
  // A poll with docs/work unchanged runs nothing; a changed file redraws the new board.
  ran.length = 0;
  await clock.advance(POLL_MS);
  expect(calls(ran)).toEqual([]);
  board.overview = ["open (0)"];
  board.work = "0013-new.md";
  await clock.advance(POLL_MS);
  expect(calls(ran)).toContainEqual(["overview", "--plan", "alpha"]);
  expect(await ui.find({ type: "Text", text: /Split the ledger/u })).toBeUndefined();
  expect((await ui.find({ type: "Text", text: /^open \(0\)$/u }))?.text).toBe("open (0)");
  await ui.unmount();
});
