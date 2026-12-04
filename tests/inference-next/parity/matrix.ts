// The parity matrix: every conformance wire against every task the wire serves, and what settles the cell's expected
// value. The table is DECLARED here so a wire that stops serving a task, or a cell someone quietly drops, shows up as a
// diff in this file rather than as a smaller run.
//
// Three columns, never two (§Parity is a regression net, not an oracle):
//
//   OLD       the package being replaced — the behaviour we are leaving
//   NEW       the rebuilt package — the behaviour we are adopting
//   EXPECTED  a primary source: a vendor's documented field, the SDK's own type or behaviour, or a dated live
//             observation. Where none exists the cell says `parity-only` with its reason, because an invented oracle
//             launders a guess into a certified fact.

import type { Task, Wire } from "@orb/contracts/inference";
import { WIRE_DEFS, WIRES } from "@orb/contracts/inference";

export const PARITY_TASKS = ["chat", "structured", "embed"] as const satisfies readonly Task[];
export type ParityTask = (typeof PARITY_TASKS)[number];

/** What settles a cell's expected value. `primary` names the source; `parity-only` is the honest absence of one. */
export type Expectation = { readonly kind: "primary"; readonly source: string } | { readonly kind: "parity-only"; readonly why: string };

export interface ParityCell {
  readonly wire: Wire;
  readonly task: ParityTask;
  readonly expectation: Expectation;
}

/** The tasks each wire carries, declared rather than derived: `WIRE_DEFS.serves` is the live statement and the case in
 *  `differential.int.test.ts` fails the moment the two disagree in either direction. */
const SERVED: Record<Wire, readonly ParityTask[]> = {
  "google-generative-ai": ["chat", "embed", "structured"],
  "openai-compat": ["chat", "embed", "structured"],
  "anthropic-messages": ["chat", "structured"],
  "agent-sdk": ["chat", "structured"],
  // Carries no generation turn at all: its whole conformance surface is embed.
  "local-light": ["embed"],
};

/** No expected body is stated yet for any cell. That is the true state, not a placeholder: the register in
 *  `register.ts` is the one place a value is stated from a primary source, and a cell whose body nobody has read from
 *  the vendor says so here instead of copying the old package's output and calling it truth. */
const PARITY_ONLY = {
  kind: "parity-only",
  why: "no primary source read yet; the old package's own output is not an oracle",
} as const satisfies Expectation;

export const PARITY_CELLS: readonly ParityCell[] = WIRES.flatMap((wire) => SERVED[wire].map((task) => ({ wire, task, expectation: PARITY_ONLY })));

/** Every wire × task pair, with whether the wire carries it: the comparison the declared table must match. A map rather
 *  than an object so the two tables compare without a type assertion standing in for the totality the case proves. */
export function servedByWire(): ReadonlyMap<Wire, readonly ParityTask[]> {
  return new Map(WIRES.map((wire) => [wire, PARITY_TASKS.filter((task) => WIRE_DEFS[wire].serves.includes(task))]));
}

export function declaredByWire(): ReadonlyMap<Wire, readonly ParityTask[]> {
  return new Map(WIRES.map((wire) => [wire, SERVED[wire]]));
}
