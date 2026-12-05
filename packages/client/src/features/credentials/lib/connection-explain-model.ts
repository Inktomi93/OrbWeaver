// The read-only explain block's view model: each fact `resolveExplain` returned, in the words the connection
// page prints. Every value here is the resolver's own record — the winning attempt is the last one IT applied,
// and the marks come from the capability it returned — so the block never shows a value the resolver did not
// produce and never re-reads a fact from the capability's marks.

import type { CapabilityExplanation, EstimableTurn, ExplainedFact, StructuredShape, Task } from "@orb/contracts/inference";
import { CAPABILITY_FACTS, SAMPLER_KNOBS, SYSTEM_ROW_PLACEMENT, taskDef } from "@orb/contracts/inference";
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

/** One fact line: its name, the value a turn would send, the source that decided it, and a plain-language note
 *  for a guess (the size it would run at) or a catalog miss. */
export interface ExplainRow {
  readonly fact: ExplainedFact["fact"];
  readonly name: string;
  readonly value: string;
  readonly source: string;
  readonly note: string | undefined;
}

interface FactLine {
  readonly value: string;
  readonly note: string | undefined;
}

const FACT_NAME: Readonly<Record<ExplainedFact["fact"], string>> = {
  window: FACT_NAMES.contextWindow,
  maxOutput: FACT_NAMES.maxOutput,
  samplers: FACT_NAMES.samplers,
  tools: FACT_NAMES.toolCalls,
  structured: FACT_NAMES.structuredOutput,
  reasoning: FACT_NAMES.thinking,
  turns: FACT_NAMES.turns,
};

/** The line that says how a count on this connection is produced, so a measured figure never reads like a guess. It is
 *  the route's own fact, not a fact of the task's capability, so it has no source to name. */
export function countMechanismLine(explanation: CapabilityExplanation): { readonly name: string; readonly value: string; readonly note: string } {
  return { name: FACT_NAMES.tokenCounts, ...TOKEN_COUNT_WORDS[explanation.countMechanism] };
}

/** The block's rows in the contract's fact order, whatever order the resolver listed them in. */
export function explainRows(explanation: CapabilityExplanation): readonly ExplainRow[] {
  const ordered = explanation.facts.toSorted((a, b) => CAPABILITY_FACTS.indexOf(a.fact) - CAPABILITY_FACTS.indexOf(b.fact));
  return ordered.map((fact) => {
    const line = factLineOf(fact);
    return { fact: fact.fact, name: FACT_NAME[fact.fact], value: line.value, source: winningSource(fact), note: line.note };
  });
}

/** The source that decided a fact, in the words the explain block prints. The Advanced fact rows read their source line
 *  here, so one fact never names two sources on one page. A fact the resolver recorded no winner for says so. */
export function winningSource(fact: ExplainedFact | undefined): string {
  const winner = fact?.attempts.findLast((attempt) => attempt.won);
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

function factLineOf(fact: ExplainedFact): FactLine {
  switch (fact.fact) {
    case "window":
      return windowLine(fact);
    case "maxOutput":
      return maxOutputLine(fact);
    case "samplers":
      return samplersLine(fact);
    case "tools":
      return toolsLine(fact);
    case "structured":
      return { value: structuredWord(fact.value), note: undefined };
    case "reasoning":
      return reasoningLine(fact);
    case "turns":
      return turnsLine(fact);
  }
}

/** A limit's number, and — where the resolver only guessed it — the number a turn would run at. */
function limitLine(fact: ExplainedFact, reads: string, estimated: boolean, kind: "window" | "output"): FactLine {
  return {
    value: reads,
    note: joinNotes(estimated ? connectionExplainGuess(kind, reads) : undefined, floorMiss(fact)),
  };
}

function windowLine(fact: Extract<ExplainedFact, { readonly fact: "window" }>): FactLine {
  return limitLine(fact, tokens(fact.value.window), fact.value.estimated, "window");
}

function maxOutputLine(fact: Extract<ExplainedFact, { readonly fact: "maxOutput" }>): FactLine {
  return limitLine(fact, tokens(fact.value.max), fact.value.estimated, "output");
}

function samplersLine(fact: Extract<ExplainedFact, { readonly fact: "samplers" }>): FactLine {
  const knobs = SAMPLER_KNOBS.filter((knob) => fact.value[knob] !== undefined);
  return { value: knobs.length === 0 ? CONNECTION_EXPLAIN_NONE_STATED : knobs.map((knob) => samplerKnobWords(knob)).join(", "), note: undefined };
}

function toolsLine(fact: Extract<ExplainedFact, { readonly fact: "tools" }>): FactLine {
  if (fact.value === null) {
    return { value: NOT_STATED, note: undefined };
  }
  return {
    value: fact.value.parallel ? CONNECTION_EXPLAIN_TOOLS_PARALLEL : CONNECTION_EXPLAIN_TOOLS_ONE,
    note: fact.value.silencesProse === true ? CONNECTION_EXPLAIN_TOOLS_SILENCE : undefined,
  };
}

function structuredWord(value: readonly StructuredShape[] | null): string {
  if (value === null) {
    return NOT_STATED;
  }
  return structuredShapesLabel(value);
}

function reasoningLine(fact: Extract<ExplainedFact, { readonly fact: "reasoning" }>): FactLine {
  const { enabled, mode, effortLevels } = fact.value;
  return {
    value: enabled ? mode : "off",
    note: effortLevels === undefined ? undefined : `Effort levels: ${effortLevels.join(", ")}.`,
  };
}

/** The estimable turn cells in the words the value line above them uses, so an assumption note reads like its fact. */
const TURN_CELL_NAME: Readonly<Record<EstimableTurn, string>> = {
  assistantPrefill: "prefill",
  midConversationSystem: "mid-history system",
  historySystemRows: "system inside history",
  roleHandlingFloor: "role handling",
};

/** The turn cells that decide where a delivered row may sit, in the words a person can check against a refusal. */
function turnsLine(fact: Extract<ExplainedFact, { readonly fact: "turns" }>): FactLine {
  const { assistantPrefill, midConversationSystem, historySystemRows, roleHandlingFloor, estimated } = fact.value;
  const value = [
    `role handling ${roleHandlingFloor} (system rows ${SYSTEM_ROW_PLACEMENT[roleHandlingFloor]})`,
    `prefill ${yesNo(assistantPrefill)}`,
    `mid-history system ${yesNo(midConversationSystem)}`,
    `system inside history ${yesNo(historySystemRows)}`,
  ].join("; ");
  return { value, note: estimated.length === 0 ? undefined : `Assumed: ${estimated.map((cell) => TURN_CELL_NAME[cell]).join(", ")}.` };
}

function yesNo(value: boolean): string {
  return value ? "yes" : "no";
}

/** A fact still standing on a guess says why when the model list was read and had no row for this model. */
function floorMiss(fact: ExplainedFact): string | undefined {
  const winner = fact.attempts.findLast((attempt) => attempt.won);
  if (winner?.source !== "kind-floor" && winner?.source !== "family-floor") {
    return;
  }
  return fact.attempts.some((attempt) => attempt.outcome === "catalog-miss") ? CONNECTION_EXPLAIN_CATALOG_MISS : undefined;
}

function joinNotes(...notes: readonly (string | undefined)[]): string | undefined {
  const joined = notes.filter((note): note is string => note !== undefined).join(" ");
  return joined === "" ? undefined : joined;
}
