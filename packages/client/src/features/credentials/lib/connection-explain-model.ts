// The read-only explain block's view model, in the words the connection page prints: for a generation task the summary
// rows a turn is built from, and for every kind the walk over every fact with every attempt that touched it. Every value
// is what `resolveExplain` returned and every source is an attempt the record holds, so the block never shows a value
// the resolver did not produce and never names a source it did not record.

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
import {
  ESTIMABLE_TURNS,
  isGuessed,
  leafAt,
  leafIdOf,
  leafNameOf,
  SAMPLER_KNOBS,
  SYSTEM_ROW_PLACEMENT,
  TURNS_FLOOR,
  taskDef,
  winnerOf,
} from "@orb/contracts/inference";
import { samplerKnobWords, TOKEN_COUNT_WORDS, tokens } from "#lib";
import { NOT_STATED, PLAIN_BOOLEAN_LABELS } from "./connection-fact-model.ts";
import {
  CONNECTION_EXPLAIN_ASSUMED,
  CONNECTION_EXPLAIN_CATALOG_MISS,
  CONNECTION_EXPLAIN_GUESSED_WINDOW,
  CONNECTION_EXPLAIN_LOST,
  CONNECTION_EXPLAIN_MEMBER,
  CONNECTION_EXPLAIN_NO_SOURCE,
  CONNECTION_EXPLAIN_NONE_STATED,
  CONNECTION_EXPLAIN_OUTCOMES,
  CONNECTION_EXPLAIN_SOURCES,
  CONNECTION_EXPLAIN_TOOLS_ONE,
  CONNECTION_EXPLAIN_TOOLS_PARALLEL,
  CONNECTION_EXPLAIN_TOOLS_SILENCE,
  CONNECTION_EXPLAIN_WON,
  connectionExplainCite,
  connectionExplainGuessedOutput,
  FACT_NAMES,
  structuredShapesLabel,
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

/** The fact whose winner each row names as its source: the one whose value the row shows. */
const ROW_FACT: Readonly<Record<ExplainRowId, (generation: GenerationCapability) => LeafKeys<"generation">>> = {
  window: () => ["context", "window"],
  maxOutput: () => ["output", "maxTokens"],
  samplers: () => ["sampling"],
  tools: () => ["tools"],
  structured: () => ["output", "structured"],
  // A model that thinks shows its dial, so the dial's source decides the row; one that does not shows the switch.
  reasoning: (generation) => (generation.reasoning.enabled ? ["reasoning", "mode"] : ["reasoning", "enabled"]),
  turns: () => ["turns", "roleHandlingFloor"],
};

/** The line that says how a count on this connection is produced, so a measured figure never reads like a guess. It is
 *  the route's own fact, not a fact of the task's capability, so it has no source to name. */
export function countMechanismLine(explanation: CapabilityExplanation): { readonly name: string; readonly value: string; readonly note: string } {
  const { label, note } = TOKEN_COUNT_WORDS[explanation.countMechanism];
  return { name: FACT_NAMES.tokenCounts, value: label, note };
}

/** The block's rows, or none for a task that runs no generation turn. */
export function explainRows(explanation: CapabilityExplanation): readonly ExplainRow[] {
  const { capability, facts } = explanation;
  if (capability.kind !== "generation" || facts.kind !== "generation") {
    return [];
  }
  const read = { generation: capability.generation, leaves: facts.leaves };
  return EXPLAIN_ROWS.map((id) => {
    const attempts: readonly LeafAttempt<unknown>[] = leafAt(facts.leaves, ROW_FACT[id](capability.generation))?.attempts ?? [];
    const line = LINES[id](read, attempts);
    return { id, name: ROW_NAME[id], value: line.value, source: sourceOf(winnerOf({ attempts })), note: line.note };
  });
}

/** A winning attempt's source in the words the block prints, or that no source was recorded. */
function sourceOf(winner: LeafAttempt<unknown> | undefined): string {
  return winner === undefined ? CONNECTION_EXPLAIN_NO_SOURCE : CONNECTION_EXPLAIN_SOURCES[winner.source];
}

/** The task the explain block answers for: the one the reader picked, else `chat` when the row serves it, else the row's
 *  first task. The editor owns the pick and gives it to the block and to the Advanced fact rows, so they never explain
 *  two tasks; a row reads an explanation only of its own kind. */
export function explainedTask(picked: Task | undefined, tasks: readonly Task[]): Task | undefined {
  if (picked !== undefined && tasks.includes(picked)) {
    return picked;
  }
  return tasks.includes("chat") ? "chat" : tasks[0];
}

/** Whether a task runs a generation turn, which the summary rows and the count line describe. */
export function explainsTurn(task: Task): boolean {
  return taskDef(task).kind === "generation";
}

/** One attempt on one fact: the source, what it did, the value it left, whether it decided the fact, and its evidence. */
interface ExplainedAttempt {
  /** The source and the step it wrote at: a source writes a fact once per step. */
  readonly key: string;
  readonly won: boolean;
  /** {@link CONNECTION_EXPLAIN_WON} or {@link CONNECTION_EXPLAIN_LOST}, said before the source. */
  readonly verdict: string;
  readonly source: string;
  readonly outcome: string;
  readonly value: string | undefined;
  readonly cite: string | undefined;
}

/** One fact of the record: its name, the value it stands at, and every attempt that touched it, in the record's order. */
export interface ExplainedLeaf {
  readonly id: string;
  readonly name: string;
  readonly value: string;
  readonly attempts: readonly ExplainedAttempt[];
}

// Any kind's fact, read by its generic fields alone: the walk names no leaf and no source.
interface WalkedLeaf {
  readonly keys: readonly string[];
  readonly member?: string;
  readonly outcome: "stated" | "absent";
  readonly value?: unknown;
  readonly attempts: readonly LeafAttempt<unknown>[];
}

/** A value of any leaf in the walk's words: a list joined, a record as its fields, anything else as itself. */
function walkedValue(value: unknown): string {
  if (Array.isArray(value)) {
    return value.length === 0 ? CONNECTION_EXPLAIN_NONE_STATED : value.map(walkedValue).join(", ");
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value)
      .map(([key, field]) => `${key} ${walkedValue(field)}`)
      .join("; ");
  }
  return String(value);
}

function explainedAttempt(attempt: LeafAttempt<unknown>): ExplainedAttempt {
  return {
    key: `${attempt.source}@${String(attempt.step)}`,
    won: attempt.won,
    verdict: attempt.won ? CONNECTION_EXPLAIN_WON : CONNECTION_EXPLAIN_LOST,
    source: CONNECTION_EXPLAIN_SOURCES[attempt.source],
    outcome: CONNECTION_EXPLAIN_OUTCOMES[attempt.outcome],
    value: attempt.value === undefined ? undefined : walkedValue(attempt.value),
    cite: attempt.cite === undefined ? undefined : connectionExplainCite(attempt.cite.cite, attempt.cite.dated),
  };
}

function explainedLeaf(leaf: WalkedLeaf): ExplainedLeaf {
  const name = leafNameOf(leaf.keys);
  if (leaf.member !== undefined) {
    return {
      id: leafIdOf(leaf),
      name: `${name}: ${leaf.member}`,
      value: CONNECTION_EXPLAIN_MEMBER[leaf.outcome],
      attempts: leaf.attempts.map(explainedAttempt),
    };
  }
  return {
    id: name,
    name,
    value: leaf.outcome === "stated" && leaf.value !== undefined ? walkedValue(leaf.value) : NOT_STATED,
    attempts: leaf.attempts.map(explainedAttempt),
  };
}

/** Every fact of the explained record, for every kind, with every attempt that touched it. */
export function explainLeaves(explanation: CapabilityExplanation): readonly ExplainedLeaf[] {
  const leaves: readonly WalkedLeaf[] = explanation.facts.leaves;
  return leaves.map(explainedLeaf);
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
  reasoning: ({ generation }, attempts) => {
    const { enabled, mode, effortLevels } = generation.reasoning;
    return {
      value: enabled ? mode : PLAIN_BOOLEAN_LABELS.no,
      note: joinNotes(
        isGuessed({ attempts }) ? CONNECTION_EXPLAIN_ASSUMED : undefined,
        effortLevels === undefined ? undefined : `Effort levels: ${effortLevels.join(", ")}.`,
      ),
    };
  },
  turns: turnsLine,
};

/** A limit's number, and — where the resolver only guessed it — the number a turn would run at. */
function limitLine(reads: string, attempts: readonly LeafAttempt<unknown>[], kind: "window" | "output"): FactLine {
  return {
    value: reads,
    note: joinNotes(isGuessed({ attempts }) ? guessedLimitNote(kind, reads) : undefined, floorMiss(attempts)),
  };
}

function guessedLimitNote(kind: "window" | "output", reads: string): string {
  return kind === "window" ? CONNECTION_EXPLAIN_GUESSED_WINDOW : connectionExplainGuessedOutput(reads);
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
