/** @jsxImportSource @opentui/solid */
// The board panel's view: the header's filters and counts, the board lines and drift, the stats, or the queue. It draws
// what the server part reads through the doc CLI, so the terminal spawns nothing; the poll carries the signature the
// pane already draws, so an unchanged docs/work costs a readdir and nothing else.
import { usePlugin } from "@opencode/plugin/tui";
import type { PanelInput } from "@opencode/plugin/tui/context";
import type { JSX } from "@opentui/solid";
import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import type { PaneData, PaneFilter } from "./inputs.ts";
import { Board } from "./rpc.ts";

const POLL_MS = 5000;
const BOARD_ROWS = 40;
const DRIFT_ROWS = 12;
const ALL = "";
const STATES = ["open", "doing", "blocked"] as const;
const VIEWS = ["board", "stats", "next"] as const;

const EMPTY: PaneData = {
  changed: false,
  counts: { open: 0, doing: 0, blocked: 0 },
  lines: [],
  drift: [],
  stats: [],
  next: [],
  plans: [],
  lanes: [],
  error: null,
  signature: "",
};

interface PaneRequest {
  sessionID: string;
  plan: string | null;
  status: string | null;
  lane: string | null;
  view: "board" | "stats" | "next";
  knownSignature: string | null;
}

export function BoardPanel(props: { panel: PanelInput }): JSX.Element {
  const context = usePlugin();
  const theme = context.theme;
  const client = context.client.rpc(Board);
  const [data, setData] = createSignal<PaneData>(EMPTY);
  const [failure, setFailure] = createSignal<string | null>(null);
  const [filters, updateFilters] = context.storage.memory<PaneFilter>("orb-board.pane", {
    initial: { plan: null, status: null, lane: null, view: "board" },
  });

  let latest: PaneRequest = { sessionID: props.panel.sessionID, plan: null, status: null, lane: null, view: "board", knownSignature: null };

  async function load(request: PaneRequest, force: boolean): Promise<void> {
    try {
      // The RPC is registered per location; name the session's, so a lane's panel reads that worktree's board.
      const location = context.data.session.get(request.sessionID)?.location ?? context.location;
      const options = location === undefined ? {} : { location };
      const next = (await client.pane({ ...request, knownSignature: force ? null : request.knownSignature }, options)) as PaneData;
      if (next.changed) {
        setData(next);
        setFailure(null);
      }
    } catch (error) {
      setFailure((error as Error).message);
    }
  }

  // A filter or session change redraws at once; the poll sends the signature it already has, so an unchanged board
  // comes back as `changed: false` and the pane does not even re-render.
  createEffect(() => {
    latest = {
      sessionID: props.panel.sessionID,
      plan: filters.plan,
      status: filters.status,
      lane: filters.lane,
      view: filters.view,
      knownSignature: data().signature,
    };
    void load(latest, true);
  });

  const tick = setInterval(() => {
    latest = { ...latest, knownSignature: data().signature };
    void load(latest, false);
  }, POLL_MS);
  onCleanup(() => clearInterval(tick));

  async function pickView(): Promise<void> {
    const view = await context.ui.dialog.select({
      title: "Board view",
      current: filters.view,
      options: VIEWS.map((entry) => ({ title: entry, value: entry })),
    });
    if (view === undefined) {
      return;
    }
    const picked = VIEWS.find((entry) => entry === view) ?? "board";
    updateFilters((draft) => {
      draft.view = picked;
    });
  }

  async function pick(key: "plan" | "status" | "lane"): Promise<void> {
    let values: readonly string[] = data().lanes;
    if (key === "plan") {
      values = data().plans;
    } else if (key === "status") {
      values = [...STATES];
    }
    const value = await context.ui.dialog.select({
      title: `Filter ${key}`,
      options: [{ title: "all", value: ALL }, ...values.map((entry) => ({ title: entry, value: entry }))],
    });
    if (value === undefined) {
      return;
    }
    updateFilters((draft) => {
      draft[key] = value === ALL ? null : value;
    });
  }

  context.keymap.layer(() => ({
    mode: "global",
    commands: [
      { id: "orb-board.view", title: "Board view", bind: "v", run: () => void pickView() },
      { id: "orb-board.plan", title: "Filter by plan", bind: "p", run: () => void pick("plan") },
      { id: "orb-board.status", title: "Filter by status", bind: "s", run: () => void pick("status") },
      { id: "orb-board.lane", title: "Filter by lane", bind: "l", run: () => void pick("lane") },
      { id: "orb-board.refresh", title: "Refresh the board", bind: "r", run: () => void load(latest, true) },
      { id: "orb-board.fullscreen", title: "Toggle fullscreen", bind: "f", run: () => props.panel.toggleFullscreen() },
    ],
  }));

  return (
    <box flexDirection="column">
      <text fg={theme.text.base} wrapMode="none">
        {`view ${filters.view} · open ${data().counts.open} · doing ${data().counts.doing} · blocked ${data().counts.blocked}`}
      </text>
      <text fg={theme.text.muted} wrapMode="none">
        {`plan ${filters.plan ?? "all"} · status ${filters.status ?? "all"} · lane ${filters.lane ?? "all"} · v view · p plan · s status · l lane · r refresh · f fullscreen`}
      </text>
      <Show when={failure() ?? data().error}>{(message): JSX.Element => <text fg={theme.text.feedback.error.base}>{message()}</text>}</Show>
      <Show when={filters.view === "stats"}>
        <For each={data().stats.slice(0, BOARD_ROWS + DRIFT_ROWS)}>
          {(line): JSX.Element => (
            <text fg={line.startsWith("  ") ? theme.text.muted : theme.text.base} wrapMode="none">
              {line}
            </text>
          )}
        </For>
      </Show>
      <Show when={filters.view === "next"}>
        <For each={data().next.slice(0, BOARD_ROWS)}>
          {(line): JSX.Element => (
            <text fg={theme.text.base} wrapMode="none">
              {line}
            </text>
          )}
        </For>
      </Show>
      <Show when={filters.view === "board"} fallback={null}>
        <For each={data().lines.slice(0, BOARD_ROWS)}>
          {(line): JSX.Element => (
            <text fg={line.startsWith("  ") ? theme.text.muted : theme.text.base} wrapMode="none">
              {line}
            </text>
          )}
        </For>
        <text fg={theme.text.base}>{`drift (${data().drift.length})`}</text>
        <Show when={data().drift.length === 0}>
          <text fg={theme.text.muted}>Nothing needs action.</text>
        </Show>
        <For each={data().drift.slice(0, DRIFT_ROWS)}>
          {(line): JSX.Element => (
            <text fg={theme.text.feedback.warning.base} wrapMode="none">
              {line}
            </text>
          )}
        </For>
      </Show>
    </box>
  );
}
