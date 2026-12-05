// The read-only explain block's view model: the facts a generation turn is built from, in the words the connection page
// prints. Every value is the capability `resolveExplain` returned and every source is the winning attempt of the leaf
// facts beside it, so the block never shows a value the resolver did not produce and never names a source it did not
// record.

import type {
  CapabilityExplanation,
  EstimableTurn,
  GenerationCapability,
  GenerationLeaves,
  LeafAttempt,
  LeafKeys,
  StructuredShape,
  Task,
} from "@orb/contracts/inference";
import { ESTIMABLE_TURNS, isGuessed, leafAt, SAMPLER_KNOBS, SYSTEM_ROW_PLACEMENT, TURNS_FLOOR, taskDef, winnerOf } from "@orb/contracts/inference";
import { samplerKnobWords } from "#lib";
import { NOT_STATED, tokens } from "./connection-fact-model.ts";
import {
  CONNECTION_EXPLAIN_CATALOG_MISS,
  CONNECTION_EXPLAIN_NO_SOURCE,
  CONNECTION_EXPLAIN_NONE_STATED,
  CONNECTION_EXPLAIN_SOURCES,
  CONNECTION_EXPLAIN_TOOLS_ONE,
  CONNECTION_EXPLAIN_TOOLS_PARALLEL,
  CONNECTION_EXPLAIN_TOOLS_SILENCE,
  connectionExplainGuess,
  FACT_NAMES,
  structuredShapesLabel,
  TOKEN_COUNT_WORDS,
} from "./credentials-names.ts";

/** The block's rows, in the order it prints them. */
export const EXPLAIN_ROWS = ["window", "maxOutput", "samplers", "tools", "structured", "reasoning", "turns"] as const;
type ExplainRowId = (typeof EXPLAIN_ROWS)[number];

/** One fact line: its name, the value a turn would send, the source that decided it, and a plain-language note
 *  for a guess (the size it would run at) or a catalog miss. */
export interface ExplainRow {
  readonly id: ExplainRowId;
  readonly name: string;
  readonly value: string;
  readonly source: string;
  readonly note: string | undefined;
}

interface FactLine {
  readonly value: string;
  readonly note: string | undefined;
}

const ROW_NAME: Readonly<Record<ExplainRowId, string>> = {
  window: FACT_NAMES.contextWindow,
  maxOutput: FACT_NAMES.maxOutput,
  samplers: FACT_NAMES.samplers,
  tools: FACT_NAMES.toolCalls,
  structured: FACT_NAMES.structuredOutput,
  reasoning: FACT_NAMES.thinking,
  turns: FACT_NAMES.turns,
};

/** The fact whose winner each row names as its source. */
const ROW_FACT: Readonly<Record<ExplainRowId, LeafKeys<"generation">>> = {
  window: ["context", "window"],
  maxOutput: ["output", "maxTokens"],
  samplers: ["sampling"],
  tools: ["tools"],
  structured: ["output", "structured"],
  reasoning: ["reasoning", "enabled"],
  turns: ["turns", "roleHandlingFloor"],
};

/** The line that says how a count on this connection is produced, so a measured figure never reads like a guess. It is
 *  the route's own fact, not a fact of the task's capability, so it has no source to name. */
export function countMechanismLine(explanation: CapabilityExplanation): { readonly name: string; readonly value: string; readonly note: string } {
  return { name: FACT_NAMES.tokenCounts, ...TOKEN_COUNT_WORDS[explanation.countMechanism] };
}

/** The block's rows, or none for a task that runs no generation turn. */
export function explainRows(explanation: CapabilityExplanation): readonly ExplainRow[] {
  const { capability, facts } = explanation;
  if (capability.kind !== "generation" || facts.kind !== "generation") {
    return [];
  }
  const read = { generation: capability.generation, leaves: facts.leaves };
  return EXPLAIN_ROWS.map((id) => {
    const attempts: readonly LeafAttempt<unknown>[] = leafAt(facts.leaves, ROW_FACT[id])?.attempts ?? [];
    const line = LINES[id](read, attempts);
    return { id, name: ROW_NAME[id], value: line.value, source: sourceOf(winnerOf({ attempts })), note: line.note };
  });
}

/** A winning attempt's source in the words the block prints, or that no source was recorded. */
function sourceOf(winner: LeafAttempt<unknown> | undefined): string {
  return winner === undefined ? CONNECTION_EXPLAIN_NO_SOURCE : CONNECTION_EXPLAIN_SOURCES[winner.source];
}

/** The tasks a connection serves that read the facts a generation turn is built from. */
export function generationTasksOf(tasks: readonly Task[]): readonly Task[] {
  return tasks.filter((task) => taskDef(task).kind === "generation");
}

/** The task the explain block answers for: the one the reader picked, else `chat` when the row serves it, else the row's
 *  first generation task. The editor owns the pick and gives it to the block and to the Advanced fact rows, so they never explain two tasks. */
export function explainedTask(picked: Task | undefined, generationTasks: readonly Task[]): Task | undefined {
  if (picked !== undefined && generationTasks.includes(picked)) {
    return picked;
  }
  return generationTasks.includes("chat") ? "chat" : generationTasks[0];
}

interface GenerationExplained {
  readonly generation: GenerationCapability;
  readonly leaves: GenerationLeaves;
}

type LineOf = (read: GenerationExplained, attempts: readonly LeafAttempt<unknown>[]) => FactLine;

const LINES: Readonly<Record<ExplainRowId, LineOf>> = {
  window: ({ generation }, attempts) => limitLine(tokens(generation.context.window), attempts, "window"),
  maxOutput: ({ generation }, attempts) => limitLine(tokens(generation.output.maxTokens.max), attempts, "output"),
  samplers: ({ generation }) => {
    const knobs = SAMPLER_KNOBS.filter((knob) => generation.sampling[knob] !== undefined);
    return { value: knobs.length === 0 ? CONNECTION_EXPLAIN_NONE_STATED : knobs.map((knob) => samplerKnobWords(knob)).join(", "), note: undefined };
  },
  tools: ({ generation }) => {
    if (generation.tools === undefined) {
      return { value: NOT_STATED, note: undefined };
    }
    return {
      value: generation.tools.parallel ? CONNECTION_EXPLAIN_TOOLS_PARALLEL : CONNECTION_EXPLAIN_TOOLS_ONE,
      note: generation.tools.silencesProse === true ? CONNECTION_EXPLAIN_TOOLS_SILENCE : undefined,
    };
  },
  structured: ({ generation }) => ({ value: structuredWord(generation.output.structured), note: undefined }),
  reasoning: ({ generation }) => {
    const { enabled, mode, effortLevels } = generation.reasoning;
    return { value: enabled ? mode : "off", note: effortLevels === undefined ? undefined : `Effort levels: ${effortLevels.join(", ")}.` };
  },
  turns: turnsLine,
};

/** A limit's number, and — where the resolver only guessed it — the number a turn would run at. */
function limitLine(reads: string, attempts: readonly LeafAttempt<unknown>[], kind: "window" | "output"): FactLine {
  return {
    value: reads,
    note: joinNotes(isGuessed({ attempts }) ? connectionExplainGuess(kind, reads) : undefined, floorMiss(attempts)),
  };
}

function structuredWord(value: readonly StructuredShape[] | undefined): string {
  return value === undefined ? NOT_STATED : structuredShapesLabel(value);
}

/** The estimable turn cells in the words the value line above them uses, so an assumption note reads like its fact. */
const TURN_CELL_NAME: Readonly<Record<EstimableTurn, string>> = {
  assistantPrefill: "prefill",
  midConversationSystem: "mid-history system",
  historySystemRows: "system inside history",
  roleHandlingFloor: "role handling",
};

/** The turn cells that decide where a delivered row may sit, in the words a person can check against a refusal.
 *  A model nothing describes reads as the fail-closed floor. */
function turnsLine({ generation, leaves }: GenerationExplained): FactLine {
  const turns = generation.turns ?? TURNS_FLOOR;
  const { roleHandlingFloor } = turns;
  const value = [
    `role handling ${roleHandlingFloor} (system rows ${SYSTEM_ROW_PLACEMENT[roleHandlingFloor]})`,
    `prefill ${yesNo(turns.assistantPrefill)}`,
    `mid-history system ${yesNo(turns.midConversationSystem)}`,
    `system inside history ${yesNo(turns.historySystemRows)}`,
  ].join("; ");
  const assumed = ESTIMABLE_TURNS.filter((cell) => isGuessed(leafAt(leaves, ["turns", cell])));
  return { value, note: assumed.length === 0 ? undefined : `Assumed: ${assumed.map((cell) => TURN_CELL_NAME[cell]).join(", ")}.` };
}

function yesNo(value: boolean): string {
  return value ? "yes" : "no";
}

/** A fact still standing on a guess says why when the model list was read and had no row for this model. */
function floorMiss(attempts: readonly LeafAttempt<unknown>[]): string | undefined {
  const winner = winnerOf({ attempts });
  if (winner?.source !== "kind-floor") {
    return;
  }
  return attempts.some((attempt) => attempt.outcome === "catalog-miss") ? CONNECTION_EXPLAIN_CATALOG_MISS : undefined;
}

function joinNotes(...notes: readonly (string | undefined)[]): string | undefined {
  const joined = notes.filter((note): note is string => note !== undefined).join(" ");
  return joined === "" ? undefined : joined;
}
