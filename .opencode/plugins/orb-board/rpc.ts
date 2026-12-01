// The pane's contract. The server part implements it over the doc CLI; the TUI part calls it through
// `context.client.rpc`, so the terminal never spawns a process and the rules keep one home.
import { Rpc } from "@opencode/plugin/rpc";

const paneInput = {
  type: "object",
  properties: {
    sessionID: { type: "string", description: "The session whose checkout the board is read from." },
    plan: { type: ["string", "null"] },
    status: { enum: [null, "open", "doing", "blocked"] },
    lane: { type: ["string", "null"] },
    view: { type: "string", enum: ["board", "stats", "next"] },
    knownSignature: {
      type: ["string", "null"],
      description: "The signature the pane already draws. When docs/work still hashes to it, the server runs no CLI verb.",
    },
  },
  required: ["sessionID", "view", "knownSignature"],
  additionalProperties: false,
} as const;

const counts = {
  type: "object",
  properties: {
    open: { type: "integer", minimum: 0 },
    doing: { type: "integer", minimum: 0 },
    blocked: { type: "integer", minimum: 0 },
  },
  required: ["open", "doing", "blocked"],
  additionalProperties: false,
} as const;

const paneOutput = {
  type: "object",
  properties: {
    changed: { type: "boolean" },
    counts,
    lines: { type: "array", items: { type: "string" } },
    drift: { type: "array", items: { type: "string" } },
    stats: { type: "array", items: { type: "string" } },
    next: { type: "array", items: { type: "string" } },
    plans: { type: "array", items: { type: "string" } },
    lanes: { type: "array", items: { type: "string" } },
    error: { type: ["string", "null"] },
    signature: { type: "string" },
  },
  required: ["changed", "counts", "lines", "drift", "stats", "next", "plans", "lanes", "error", "signature"],
  additionalProperties: false,
} as const;

export const Board = Rpc.define({
  id: "orb-board",
  methods: {
    pane: { input: paneInput, output: paneOutput },
  },
  events: {},
});

export interface PaneRequest {
  readonly sessionID: string;
  readonly plan: string | null;
  readonly status: string | null;
  readonly lane: string | null;
  readonly view: "board" | "stats" | "next";
  readonly knownSignature: string | null;
}
