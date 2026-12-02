// The outcome → label/tone dispatch every fire row draws (ONE HOME, §5.5): the automation feature's per-rule
// log and room activity read, and the Den's familiar-rule read. It lives in `#lib` because a cross-feature
// surface may not import another feature's copy (`client-features-no-cross`), and a second switch would let a
// new terminal read in two different words.
//
// A SWITCH, NOT AN OBJECT LITERAL: the wire terminals are snake_case (`predicate_false`), and an object keyed
// by them fights `useNamingConvention`. The `never` default makes a new `AutomationFireOutcome` fail `tsc`.

import type { AutomationFireOutcome } from "@orb/contracts/automation";
import type { BadgeProps } from "@orb/ui/badge";

export type FireOutcomeView = Readonly<{ label: string; tone: BadgeProps["tone"] }>;

/** `fired` is the only success; the refusals are neutral facts (the rule is healthy, its condition simply
 *  did not hold), and the error terminals are the ones a host must notice. `test_run` marks a dry run so a Test
 *  press does not read as a real fire. */
export function fireOutcomeView(outcome: AutomationFireOutcome): FireOutcomeView {
  switch (outcome) {
    case "fired":
      return { label: "Fired", tone: "success" };
    case "predicate_false":
      return { label: "Condition not met", tone: "neutral" };
    case "predicate_error":
      return { label: "Condition errored", tone: "destructive" };
    case "budget_refused":
      return { label: "Rate-capped", tone: "warning" };
    case "depth_refused":
      return { label: "Cascade-capped", tone: "warning" };
    case "action_error":
      return { label: "Action errored", tone: "destructive" };
    case "authority_refused":
      return { label: "No authority", tone: "destructive" };
    case "test_run":
      return { label: "Test run", tone: "info" };
    default: {
      const exhaustive: never = outcome;
      throw new Error(`unhandled automation fire outcome: ${JSON.stringify(exhaustive)}`);
    }
  }
}
