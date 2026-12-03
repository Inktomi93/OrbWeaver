// The `--eval` ARM: an in-page expression, JSON-printed and both-ends capped. Split out of the former
// ops/evidence.ts by NATURE when the arm registry landed (contract/arms.ts).
//
// IT HAS TWO RUN POSITIONS AND THAT IS THE POINT. An `--eval` written mid-chain runs at its argv position
// inside the drive queue (ops/drive.ts); the ones written AFTER the last drive action are split back out
// and run here, on the SETTLED surface. So this arm's `run` sees only the trailing set — the mid-chain
// results are already on the outcome by the time the capture pass starts, and appending keeps the report
// in argv order.
//
// A SLOW SERVER IS NOT A HANG, BUT NOTHING HERE CAN TELL THEM APART. An eval that awaits an image generation
// blocks the page for 15-60s, and the session call's ordinary floor kills it (then reloads, destroying the
// page context). So the CALL declares the wait with `--eval-budget <ms>`, which is the number the daemon's
// watchdog and the client's silence ceiling both read. Undeclared stays at the floor on purpose: a hung eval
// is what that watchdog exists to stop, and only the author knows which one this is.
import { errorMessage } from "@orb/kit/error-message";
import type { Page } from "@playwright/test";
import { aggregateScope } from "../../../floor/artifacts/artifact-scope.ts";
import type { ResultPair } from "../../../floor/artifacts/artifacts.ts";
import { refuseDirectInvocation } from "../../../floor/cli/entrypoint.ts";
import type { ArmArgs, ArmDef, ArmFactEmission, ArmFailureCounts, ArmNeeds, ArmPairInput } from "../../contract/arms.ts";
import type { DiskSafeText } from "../../contract/disk-safe-argv.ts";
import type { EvalOutcome, SnapEvalValue } from "../../contract/types.ts";
import { CHURN_LINE, capEvalText, isContextChurn, wrapEvalExpr } from "../../lib/eval-text.ts";
import { playwrightErrorLine, scrubPlaywrightText, scrubPrivateText } from "../../lib/private-values.ts";
import { pushEval } from "../flags-support.ts";
import { writeArmEvidenceFile } from "./evidence-file.ts";

refuseDirectInvocation(import.meta.url, "pnpm snap <route> --eval <expression>");

export async function captureEvals(page: Page, exprs: readonly string[]): Promise<EvalOutcome[]> {
  const results: EvalOutcome[] = [];
  for (const expr of exprs) {
    let text: DiskSafeText;
    let failed = false;
    // the EvalOutcome pushed into `results` carries failed: true and the EVAL ERROR text; evalFailures counts it into eval-fails. Ends if evalFailures stops reading entry.failed.
    try {
      const value: unknown = await page.evaluate(wrapEvalExpr(expr));
      // Scrub before the cap, or the cut can leave half a value behind.
      text = scrubPrivateText(capEvalText(scrubPrivateText(value === undefined ? "undefined" : JSON.stringify(value, null, 2))));
    } catch (e) {
      failed = true;
      const line = playwrightErrorLine("EVAL ERROR: ", e);
      text = isContextChurn(errorMessage(e)) ? scrubPlaywrightText(`${line}\n${CHURN_LINE}`) : line;
    }
    results.push({ expr, text, failed });
  }
  return results;
}

function evalFailures({ outcomes }: ArmPairInput): number {
  return outcomes.reduce((count, outcome) => count + outcome.evalResults.filter((entry) => entry.failed).length, 0);
}

/** The `evidence/evals.json` schema id — the run index's eval fact points at this file, and the report
 *  reader replays it. Versioned like every other snap artifact schema. */
const EVAL_EVIDENCE_SCHEMA = "snap-eval-values-v1";

function evalEvidenceRows({ outcomes }: ArmPairInput): readonly SnapEvalValue[] {
  return outcomes.flatMap((outcome) =>
    outcome.evalResults.map((entry): SnapEvalValue => {
      const identity = { page: outcome.pageIndex, expression: entry.expr };
      return entry.failed ? { ...identity, value: null, error: entry.text } : { ...identity, value: entry.text, error: null };
    }),
  );
}

export const EVAL_ARM = {
  flags: [
    {
      flag: "--eval",
      kind: "required-value",
      pageTargetable: true,
      group: "Look",
      summary: "any in-page JS to JSON (repeatable, IN the tape); pass a bare arrow with no trailing ()",
      handler: (a, rest, page): void => {
        const expr = rest.shift();
        if (expr !== undefined && expr !== "") {
          pushEval(a, { expr, page });
        }
      },
    },
    {
      flag: "--eval-budget",
      kind: "required-value",
      pageTargetable: false,
      group: "Look",
      summary: "how long this call's --eval may wait on the page before the session watchdog calls it a hang",
      handler: (a, rest): void => {
        a.evalBudgetMs = Number(rest.shift() ?? "");
      },
    },
  ],
  level: "call",
  needs: (): ArmNeeds => ({}),
  sessionCallBaseMs: (opts): number | null => opts.evalBudgetMs,
  defaults: (): Pick<ArmArgs, "eval" | "evalBudgetMs"> => ({ eval: [], evalBudgetMs: null }),
  help: "  --eval <expression>     in-page JSON result (repeatable)\n  --eval-budget <ms>      how long a session call's --eval may wait on the page (a generation runs\n                          15-60s; a value past Node's timer maximum is refused, never clamped);\n                          undeclared keeps the call floor, so a hung eval still dies there",
  result: {
    schema: "snap-arm-eval-v1",
    source: "Playwright page.evaluate",
    lifetime: "settled page capture",
    enabled: (opts): boolean => opts.eval.length > 0,
  },
  lifecycle: {
    at: "page",
    enabled: ({ trailingEvals }): boolean => trailingEvals.length > 0,
    run: async ({ page, outcome, trailingEvals }): Promise<void> => {
      outcome.evalResults = [...outcome.evalResults, ...(await captureEvals(page, trailingEvals))];
    },
    pairs: (input): readonly ResultPair[] => [
      ["evals", input.outcomes.reduce((count, outcome) => count + outcome.evalResults.length, 0)],
      ["eval-fails", evalFailures(input)],
    ],
    evidence: async (input, slug): Promise<void> => {
      const rows = evalEvidenceRows(input);
      await writeArmEvidenceFile({
        arm: "eval",
        name: "evals",
        slug,
        schema: EVAL_EVIDENCE_SCHEMA,
        records: rows.length,
        completeness: "bounded",
        completenessDetail: "every expression the run evaluated, in argv order; each value carries the arm's 20 000-char both-ends cap",
        body: { v: 1, evals: rows },
      });
    },
    facts: (input): readonly ArmFactEmission<"eval">[] => {
      const expressions = input.outcomes.reduce((count, outcome) => count + outcome.evalResults.length, 0);
      const failures = evalFailures(input);
      let state: "off" | "failed" | "passed" = "off";
      if (input.opts.eval.length > 0) {
        state = failures > 0 ? "failed" : "passed";
      }
      return [
        {
          scope: aggregateScope(),
          data: { state, detail: null, expressions, failures },
        },
      ];
    },
    failures: (input): ArmFailureCounts => ({ eval: evalFailures(input) }),
    exit: (_input, code): number => code,
  },
} satisfies ArmDef<"eval">;
