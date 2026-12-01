// The board logic both the server part and its tests run: each tool call becomes the exact `pnpm doc` command, the
// CLI's refusal is the call's answer word for word, and a bulk dry run changes nothing while its apply runs only the
// command it showed. Nothing here knows about OpenCode; the runner is injected.
import {
  assertNever,
  docNewArgv,
  dueArgv,
  editArgv,
  formatArgv,
  helpArgv,
  identityArgv,
  indexArgv,
  itemArgv,
  landArgv,
  nextArgv,
  overviewArgv,
  planEditArgv,
  planNewArgv,
  planStatusArgv,
  removeArgv,
  reviewArgv,
  searchArgv,
  setArgv,
  showArgv,
  statsArgv,
  viewArgv,
} from "./argv.ts";
import type { BoardFields, BoardFilter, BoardToolInputs, BoardToolName, BoardViewInput, PaneCounts, PaneData, PaneFilter } from "./inputs.ts";

export interface Ran {
  ok: boolean;
  text: string;
}

/** The one side effect this module needs: run the CLI, read a repo file, and name the board's current state. */
export interface Doc {
  run: (argv: readonly string[], stdin?: string) => Promise<Ran>;
  read: (path: string) => Promise<string>;
  signature: () => Promise<string>;
}

export type Answer = { result: string } | { deny: string };

export const answer = (ran: Ran): Answer => (ran.ok ? { result: ran.text } : { deny: ran.text });

/** A read verb writes nothing, so its nonzero exit is still output: the CLI's text, refusals included. A `show` of
 *  forty ids with one gone keeps the thirty-nine it printed instead of discarding them as an error. */
export const answerRead = (ran: Ran): Answer => ({ result: ran.text });

/** Run each step in order and stop at the first refusal; the answer carries every step's output. */
export async function steps(doc: Doc, argvs: readonly (readonly string[])[]): Promise<Answer> {
  const texts: string[] = [];
  for (const argv of argvs) {
    const ran = await doc.run(argv);
    texts.push(ran.text);
    if (!ran.ok) {
      return { deny: texts.join("\n\n") };
    }
  }
  return { result: texts.join("\n\n") };
}

/** One item as `search --json` prints it: the doc tool's parsed WorkItem. */
interface Matched {
  id: number;
  title: string;
  state: string;
  lane: string | null;
  blocked: string | null;
  priority: string | null;
  area: string | null;
  plan: string | null;
  challenge: string | null;
  override: string | null;
}

async function matches(doc: Doc, filter: BoardFilter): Promise<{ items: Matched[] } | { deny: string }> {
  const ran = await doc.run(searchArgv(filter, true));
  return ran.ok ? { items: JSON.parse(ran.text) as Matched[] } : { deny: ran.text };
}

const FIELD_KEYS = ["status", "lane", "blocked", "priority", "area", "plan", "challenge", "override"] as const satisfies readonly (keyof BoardFields)[];
const ID_WIDTH = 4;
const padId = (id: number): string => String(id).padStart(ID_WIDTH, "0");
const sameIds = (left: readonly number[], right: readonly number[]): boolean =>
  [...left].sort((a, b) => a - b).join() === [...right].sort((a, b) => a - b).join();

function dryRun(items: readonly Matched[], set: BoardFields, argv: readonly string[]): string {
  const changes = items.map((item) => {
    const fields = FIELD_KEYS.flatMap((key) => {
      const next = set[key];
      if (next === undefined) {
        return [];
      }
      const now = key === "status" ? item.state : item[key];
      return [`${key} ${now ?? "none"} -> ${next ?? "none"}`];
    });
    return `  ${padId(item.id)} ${item.title}: ${fields.join(", ")}`;
  });
  const ids = items.map((item) => item.id);
  return [
    `board_bulk dry run: ${ids.length} item(s) match.`,
    ...changes,
    `Would run: pnpm doc ${argv.join(" ")}`,
    `Apply with apply: true and ids: [${ids.join(", ")}].`,
  ].join("\n");
}

/** `board_bulk`: a dry run names the matched ids, each field's change and the exact command; an apply needs those ids back. */
async function bulk(doc: Doc, e: BoardToolInputs["board_bulk"]): Promise<Answer> {
  const found = await matches(doc, e.filter);
  if ("deny" in found) {
    return found;
  }
  const ids = found.items.map((item) => item.id);
  if (ids.length === 0) {
    return { result: "board_bulk: no item matches the filter; nothing would change." };
  }
  const argv = setArgv(ids, e.set, { commit: e.commit });
  if (e.apply !== true) {
    return { result: dryRun(found.items, e.set, argv) };
  }
  if (!sameIds(ids, e.ids ?? [])) {
    return {
      deny: `board_bulk: the filter now matches [${ids.join(", ")}], not the ids given [${(e.ids ?? []).join(", ")}]. Run the dry run again and pass its ids.`,
    };
  }
  return answer(await doc.run(argv));
}

function planEdit(doc: Doc, e: BoardToolInputs["plan_edit"]): Promise<Answer> {
  const sections = planEditArgv(e);
  const plan: string[][] = [];
  // `edit-plan <slug>` with nothing after it is a refusal; leave it out when only the lifecycle or the tasks move.
  if (sections.length > planEditArgv({ slug: e.slug }).length) {
    plan.push(sections);
  }
  if (e.status !== undefined) {
    plan.push(planStatusArgv(e.slug, e.status, e.blocked));
  }
  if ((e.addTasks ?? []).length > 0) {
    plan.push(setArgv(e.addTasks ?? [], { plan: e.slug }));
  }
  if ((e.removeTasks ?? []).length > 0) {
    plan.push(setArgv(e.removeTasks ?? [], { plan: null }));
  }
  if (plan.length === 0) {
    return Promise.resolve({ deny: `plan_edit: name a section, rank, status or task change for docs/plans/${e.slug}/design.md.` });
  }
  return steps(doc, plan);
}

function boardEdit(doc: Doc, e: BoardToolInputs["board_edit"]): Promise<Answer> {
  const text = { what: e.what, why: e.why, done: e.done, evidence: e.evidence };
  const hasText = Object.values(text).some((value) => value !== undefined);
  const hasIdentity = e.title !== undefined || e.kind !== undefined;
  // The commit goes on the last step: a board commit takes every uncommitted change under docs/work with it.
  const plan = [
    ...(hasIdentity ? [identityArgv(e.id, { title: e.title, kind: e.kind }, e.commit === true && !hasText)] : []),
    ...(hasText ? [editArgv(e.id, text, e.commit)] : []),
  ];
  if (plan.length === 0) {
    return Promise.resolve({ deny: "board_edit: name a section (what, why, done, evidence) or a field (title, kind) to change." });
  }
  return steps(doc, plan);
}

async function view(doc: Doc, e: BoardToolInputs["board_view"]): Promise<Answer> {
  if (e.view === "order") {
    return { result: await doc.read("docs/plans/README.md") };
  }
  if (e.view === "path" && e.ids === undefined) {
    return { deny: "board_view path: name the item ids." };
  }
  return answerRead(await doc.run(viewArgv(e as BoardViewInput)));
}

/** Serve one call of one of this plugin's tools. The engine checks the input against the tool's schema first. */
export async function serve(doc: Doc, name: BoardToolName, e: BoardToolInputs[BoardToolName]): Promise<Answer> {
  switch (name) {
    case "board_item": {
      const input = e as BoardToolInputs["board_item"];
      return answer(await doc.run(itemArgv(input), JSON.stringify(input.items)));
    }
    case "board_edit":
      return boardEdit(doc, e as BoardToolInputs["board_edit"]);
    case "board_set": {
      const { ids, commit, scores, ...fields } = e as BoardToolInputs["board_set"];
      return answer(await doc.run(setArgv(ids, fields, { ...(scores === undefined ? {} : { scores }), commit })));
    }
    case "board_land":
      return answer(await doc.run(landArgv(e as BoardToolInputs["board_land"])));
    case "board_show":
      return answerRead(await doc.run(showArgv(e as BoardToolInputs["board_show"])));
    case "board_search": {
      const filter = e as BoardToolInputs["board_search"];
      return answerRead(await doc.run(searchArgv(filter, filter.json === true)));
    }
    case "board_view":
      return view(doc, e as BoardToolInputs["board_view"]);
    case "board_stats":
      return answerRead(await doc.run(statsArgv(e as BoardToolInputs["board_stats"])));
    case "board_next":
      return answerRead(await doc.run(nextArgv(e as BoardToolInputs["board_next"])));
    case "board_bulk":
      return bulk(doc, e as BoardToolInputs["board_bulk"]);
    case "plan_new":
      return answer(await doc.run(planNewArgv(e as BoardToolInputs["plan_new"])));
    case "plan_edit":
      return planEdit(doc, e as BoardToolInputs["plan_edit"]);
    case "doc_help":
      return answerRead(await doc.run(helpArgv()));
    case "doc_due":
      return answerRead(await doc.run(dueArgv(e as BoardToolInputs["doc_due"])));
    case "doc_review":
      return answer(await doc.run(reviewArgv(e as BoardToolInputs["doc_review"])));
    case "doc_index":
      return answer(await doc.run(indexArgv()));
    case "doc_remove":
      return answer(await doc.run(removeArgv(e as BoardToolInputs["doc_remove"])));
    case "doc_format":
      return answer(await doc.run(formatArgv(e as BoardToolInputs["doc_format"])));
    case "doc_new":
      return answer(await doc.run(docNewArgv(e as BoardToolInputs["doc_new"])));
    default:
      return assertNever(name);
  }
}

const distinct = (values: readonly (string | null)[]): string[] => [...new Set(values.flatMap((value) => (value === null ? [] : [value])))].sort();

const EMPTY_COUNTS: PaneCounts = { open: 0, doing: 0, blocked: 0 };
const PANE_NEXT_ROWS = 20;

function countStates(items: readonly Matched[]): PaneCounts {
  const counts: PaneCounts = { ...EMPTY_COUNTS };
  for (const item of items) {
    if (item.state === "open" || item.state === "doing" || item.state === "blocked") {
      counts[item.state] += 1;
    }
  }
  return counts;
}

/** The pane's data for its current filter: the CLI's overview and drift lines, and the plans and lanes to pick from.
 *  `knownSignature` is what the pane already draws; when docs/work has not moved, the CLI runs nothing at all. */
export async function paneData(doc: Doc, filter: PaneFilter, knownSignature: string | null = null): Promise<PaneData> {
  const signature = await doc.signature();
  if (knownSignature === signature) {
    return { changed: false, counts: EMPTY_COUNTS, lines: [], drift: [], stats: [], next: [], plans: [], lanes: [], error: null, signature };
  }
  const board: BoardFilter = {
    ...(filter.plan === null ? {} : { plan: filter.plan }),
    ...(filter.lane === null ? {} : { lane: filter.lane }),
    ...(filter.status === null ? {} : { status: [filter.status] }),
  };
  const [lines, drift, all, stats, next] = await Promise.all([
    doc.run(overviewArgv(board)),
    doc.run(["drift"]),
    matches(doc, {}),
    filter.view === "stats" ? doc.run(statsArgv({})) : Promise.resolve<Ran>({ ok: true, text: "" }),
    filter.view === "next" ? doc.run(nextArgv({ limit: PANE_NEXT_ROWS })) : Promise.resolve<Ran>({ ok: true, text: "" }),
  ]);
  const items = "items" in all ? all.items : [];
  const error = [lines, drift, stats, next].find((ran) => !ran.ok)?.text ?? ("deny" in all ? all.deny : null);
  return {
    changed: true,
    counts: countStates(items),
    stats: stats.ok ? stats.text.split("\n").filter((line) => line !== "") : [],
    next: next.ok ? next.text.split("\n").filter((line) => line !== "") : [],
    lines: lines.ok ? lines.text.split("\n") : [],
    drift: drift.ok ? drift.text.split("\n").filter((line) => line !== "") : [],
    plans: distinct(items.map((item) => item.plan)),
    lanes: distinct(items.map((item) => item.lane)),
    error,
    signature,
  };
}
