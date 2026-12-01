// The board logic against a scripted doc CLI: each tool's input becomes the argv the CLI parses, a refusal reaches the
// caller verbatim, a bulk dry run changes nothing while its apply runs exactly the command it showed, and the pane
// reads the overview, drift and the plans and lanes to pick from.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Doc, Ran } from "../core.ts";
import { paneData, serve } from "../core.ts";

interface Recorder extends Doc {
  calls: { argv: string[]; stdin?: string }[];
}

function fake(respond: (argv: readonly string[], stdin?: string) => Ran | Promise<Ran>, files: Record<string, string> = {}, signature = "sig-1"): Recorder {
  const calls: { argv: string[]; stdin?: string }[] = [];
  return {
    calls,
    run: (argv: readonly string[], stdin?: string): Promise<Ran> => {
      calls.push({ argv: [...argv], ...(stdin === undefined ? {} : { stdin }) });
      return Promise.resolve(respond(argv, stdin));
    },
    read: (path: string): Promise<string> => {
      const text = files[path];
      if (text === undefined) {
        return Promise.reject(new Error(`no file ${path}`));
      }
      return Promise.resolve(text);
    },
    signature: (): Promise<string> => Promise.resolve(signature),
  };
}

const ok = (text = ""): Ran => ({ ok: true, text });
const refusal = "doc set — NOTHING WRITTEN; 1 refusal(s):\n  999: no such item under docs/work/";

test("board_item mints through --from - with the batch on standard input", async () => {
  const doc = fake(() => ok("minted 1 item"));
  const items = [{ title: "T", kind: "bug", what: "w", why: "y", done: "d", scores: [2, 1, 1, 1, 1] }];
  const answer = await serve(doc, "board_item", { items, check: true });
  assert.deepEqual(answer, { result: "minted 1 item" });
  assert.deepEqual(doc.calls, [{ argv: ["item", "--from", "-", "--check"], stdin: JSON.stringify(items) }]);
});

test("board_set clears a field with '-' and keeps a missing field off the command line", async () => {
  const doc = fake(() => ok());
  await serve(doc, "board_set", { ids: [12, 14], status: "doing", lane: null });
  assert.deepEqual(doc.calls[0]?.argv, ["set", "12", "14", "doing", "--lane", "-"]);
});

test("board_set spells the five axes as one --scores and lets the CLI derive the rank", async () => {
  const doc = fake(() => ok());
  await serve(doc, "board_set", { ids: [12], scores: [3, 2, 0, 1, 3] });
  assert.deepEqual(doc.calls[0]?.argv, ["set", "12", "--scores", "3,2,0,1,3"]);
  await serve(doc, "board_set", { ids: [12], scores: [3, 2, 0, 1, 3], challenge: "SSS", override: "SSS" });
  assert.deepEqual(doc.calls[1]?.argv, ["set", "12", "--challenge", "SSS", "--override", "SSS", "--scores", "3,2,0,1,3"]);
});

test("board_show spells an id array positionally and a range as --ids", async () => {
  const doc = fake(() => ok("x"));
  await serve(doc, "board_show", { ids: [1, 2], brief: true });
  await serve(doc, "board_show", { ids: "4218-4228,4230", sections: ["what", "done"] });
  assert.deepEqual(doc.calls[0]?.argv, ["show", "1", "2", "--brief"]);
  assert.deepEqual(doc.calls[1]?.argv, ["show", "--ids", "4218-4228,4230", "--sections", "what,done"]);
});

test("board_land spells each mode", async () => {
  const doc = fake(() => ok());
  await serve(doc, "board_land", { mode: "stage", ids: [7] });
  await serve(doc, "board_land", { mode: "evidence", ids: [7], evidence: "abc1234" });
  await serve(doc, "board_land", { mode: "merged", headMerge: true });
  assert.deepEqual(
    doc.calls.map((call) => call.argv),
    [
      ["land", "7", "--stage"],
      ["land", "7", "--evidence", "abc1234"],
      ["land", "--merged", "--head-merge"],
    ],
  );
});

test("a CLI refusal is the answer, word for word", async () => {
  const doc = fake(() => ({ ok: false, text: refusal }));
  const answer = await serve(doc, "board_set", { ids: [999], lane: "wt/x" });
  assert.deepEqual(answer, { deny: refusal });
});

test("plan_edit runs its sections, lifecycle and task moves in order and stops at the first refusal", async () => {
  const doc = fake((argv) => (argv[0] === "status" ? { ok: false, text: "doc status — no such plan" } : ok("step")));
  const answer = await serve(doc, "plan_edit", {
    slug: "beta",
    goal: "g",
    status: "parked",
    blocked: "wait",
    addTasks: [3],
    removeTasks: [4],
  });
  assert.ok("deny" in answer);
  assert.equal(answer.deny, "step\n\ndoc status — no such plan");
  assert.deepEqual(
    doc.calls.map((call) => call.argv),
    [
      ["edit-plan", "beta", "--goal", "g"],
      ["status", "parked", "docs/plans/beta/design.md", "--blocked", "wait"],
    ],
  );
});

test("plan_edit with nothing to change refuses instead of running a bare edit-plan", async () => {
  const doc = fake(() => ok());
  const answer = await serve(doc, "plan_edit", { slug: "beta" });
  assert.ok("deny" in answer);
  assert.equal(doc.calls.length, 0);
});

test("board_bulk dry-runs, refuses a different match, then runs exactly what it showed", async () => {
  const items = [
    { id: 12, title: "A", state: "open", lane: null, blocked: null, priority: "P1", area: null, plan: "alpha", challenge: "B" },
    { id: 14, title: "B", state: "open", lane: "wt/x", blocked: null, priority: null, area: null, plan: null, challenge: null },
  ];
  const doc = fake((argv) => (argv[0] === "search" ? ok(JSON.stringify(items)) : ok("set 2 items")));

  const dry = await serve(doc, "board_bulk", { filter: { plan: "alpha" }, set: { lane: "wt/y" } });
  assert.ok("result" in dry);
  assert.match(dry.result, /board_bulk dry run: 2 item\(s\) match\./);
  assert.match(dry.result, /Would run: pnpm doc set 12 14 --lane wt\/y/);
  assert.match(dry.result, /Apply with apply: true and ids: \[12, 14\]\./);
  assert.equal(doc.calls.length, 1);

  const stale = await serve(doc, "board_bulk", { filter: { plan: "alpha" }, set: { lane: "wt/y" }, apply: true, ids: [12] });
  assert.ok("deny" in stale);
  assert.match(stale.deny, /the filter now matches \[12, 14\], not the ids given \[12\]/);

  const applied = await serve(doc, "board_bulk", { filter: { plan: "alpha" }, set: { lane: "wt/y" }, apply: true, ids: [12, 14] });
  assert.deepEqual(applied, { result: "set 2 items" });
  assert.deepEqual(doc.calls.at(-1)?.argv, ["set", "12", "14", "--lane", "wt/y"]);
});

test("board_view order reads the plan work order, and path without ids refuses", async () => {
  const doc = fake(() => ok(), { "docs/plans/README.md": "# work order\n" });
  assert.deepEqual(await serve(doc, "board_view", { view: "order" }), { result: "# work order\n" });
  const noIds = await serve(doc, "board_view", { view: "path" });
  assert.ok("deny" in noIds);
  assert.equal(doc.calls.length, 0);
});

test("paneData reads the filtered overview, drift, plans, lanes and the board signature", async () => {
  const items = [
    { id: 12, title: "A", state: "open", lane: null, blocked: null, priority: null, area: null, plan: "alpha", challenge: null },
    { id: 14, title: "B", state: "doing", lane: "wt/pane", blocked: null, priority: null, area: null, plan: null, challenge: null },
  ];
  const doc = fake(
    (argv) => {
      switch (argv[0]) {
        case "overview":
          return ok("open\n  0012 A");
        case "drift":
          return ok("landing missing");
        case "search":
          return ok(JSON.stringify(items));
        case "stats":
          return ok("counts");
        default:
          return ok();
      }
    },
    {},
    "sig-9",
  );

  const data = await paneData(doc, { plan: "alpha", status: null, lane: null, view: "board" });
  assert.equal(data.changed, true);
  assert.deepEqual(data.counts, { open: 1, doing: 1, blocked: 0 });
  assert.deepEqual(data.plans, ["alpha"]);
  assert.deepEqual(data.lanes, ["wt/pane"]);
  assert.deepEqual(data.lines, ["open", "  0012 A"]);
  assert.deepEqual(data.drift, ["landing missing"]);
  assert.equal(data.error, null);
  assert.equal(data.signature, "sig-9");
  assert.deepEqual(doc.calls[0]?.argv, ["overview", "--plan", "alpha"]);
});

test("paneData runs nothing when the pane already draws the same signature", async () => {
  const doc = fake(() => ok("should not run"), {}, "sig-9");
  const data = await paneData(doc, { plan: null, status: null, lane: null, view: "board" }, "sig-9");
  assert.equal(data.changed, false);
  assert.deepEqual(data.lines, []);
  assert.equal(doc.calls.length, 0);
});

test("paneData carries the first failing call's text as the error", async () => {
  const doc = fake((argv) => (argv[0] === "drift" ? { ok: false, text: "drift broke" } : ok("[]")));
  const data = await paneData(doc, { plan: null, status: null, lane: null, view: "board" });
  assert.equal(data.error, "drift broke");
});

test("paneData's next view runs the queue and its board view does not", async () => {
  const doc = fake((argv) => (argv[0] === "next" ? ok("  4159 [P2] a test") : ok("[]")));
  const next = await paneData(doc, { plan: null, status: null, lane: null, view: "next" });
  assert.deepEqual(next.next, ["  4159 [P2] a test"]);
  assert.ok(doc.calls.some((call) => call.argv[0] === "next"));

  const board = fake(() => ok("[]"));
  await paneData(board, { plan: null, status: null, lane: null, view: "board" });
  assert.ok(!board.calls.some((call) => call.argv[0] === "next"));
});

test("board_search, board_stats, board_item and board_land pass --json when asked", async () => {
  const doc = fake((argv) => (argv[0] === "item" ? ok("[]") : ok('{"items":[]}')));

  await serve(doc, "board_search", { text: "pane", json: true });
  await serve(doc, "board_stats", { days: 2, json: true });
  const minted = await serve(doc, "board_item", {
    items: [{ title: "T", kind: "work", what: "w", why: "y", done: "d", scores: [0, 0, 0, 0, 0] }],
    json: true,
  });
  await serve(doc, "board_land", { mode: "merged", json: true });

  assert.deepEqual(doc.calls[0]?.argv, ["search", "pane", "--json"]);
  assert.deepEqual(doc.calls[1]?.argv, ["stats", "--days", "2", "--json"]);
  assert.deepEqual(doc.calls[2]?.argv, ["item", "--from", "-", "--json"]);
  assert.deepEqual(doc.calls[3]?.argv, ["land", "--merged", "--json"]);
  assert.deepEqual(minted, { result: "[]" });
});

test("a read verb keeps the output a nonzero exit still printed", async () => {
  const doc = fake((argv) => (argv[0] === "show" ? { ok: false, text: "0012 open A\n\n4160: no such item under docs/work/" } : ok("[]")));
  const answer = await serve(doc, "board_show", { ids: [12, 4160], brief: true });
  assert.ok("result" in answer);
  assert.match(answer.result, /0012 open A/);
  assert.match(answer.result, /4160: no such item/);
});

test("doc_due globs, doc_review targets, doc_index, doc_remove and doc_format spell their verbs", async () => {
  const doc = fake((argv) => (argv[0] === "format" ? ok("format check passed") : ok("done")));

  await serve(doc, "doc_due", { globs: ["docs/law/**"] });
  await serve(doc, "doc_review", { targets: ["docs/law/Constitution.md"] });
  await serve(doc, "doc_index", {});
  await serve(doc, "doc_remove", { targets: [12, "docs/plans/dead/design.md"] });
  await serve(doc, "doc_format", {});
  await serve(doc, "doc_format", { apply: true, files: ["docs/README.md"] });
  await serve(doc, "doc_help", {});

  assert.deepEqual(
    doc.calls.map((call) => call.argv),
    [
      ["due", "docs/law/**"],
      ["review", "docs/law/Constitution.md"],
      ["index"],
      ["remove", "12", "docs/plans/dead/design.md"],
      ["format", "--check"],
      ["format", "--write", "docs/README.md"],
      ["help"],
    ],
  );
});

test("doc_new mints an ADR with its sections and a law with a title", async () => {
  const doc = fake(() => ok("minted"), { "docs/plans/README.md": "" });

  await serve(doc, "doc_new", { kind: "adr", slug: "the-rule", title: "The rule", context: "c", decision: "d" });
  await serve(doc, "doc_new", { kind: "law", slug: "the-law", title: "The law" });

  assert.deepEqual(doc.calls[0]?.argv, ["new", "adr", "the-rule", "--title", "The rule", "--context", "c", "--decision", "d"]);
  assert.deepEqual(doc.calls[1]?.argv, ["new", "law", "the-law", "--title", "The law"]);
});
