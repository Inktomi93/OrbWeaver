// Moves one census owner onto its recipe prop. `pnpm migrate-owner` drives it and owns the transaction: it runs the
// preview as a dry run, and an apply restores every planned file when a step fails, which this workflow cannot do.

import type { WorkflowContext } from "codemod/workflow";
import { commitChanges, forEachFile, shell, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector, skipSidecars } from "./scripts/codemod.ts";

interface Params {
  /** The `component.axis` owner of the hand-rolling census to migrate, such as row.justify */
  readonly owner?: string;
  /** Path, relative to the target directory, of the plan `pnpm ui-facts --plan` writes: the exact class sites to move */
  readonly map?: string;
  /** `yes` rewrites, formats, proves the owner against a census rerun and typechecks; any other value previews the rewrite only */
  readonly apply?: string;
  /** Set by `pnpm migrate-owner --apply`, which restores the planned files if a step fails */
  readonly transaction?: string;
}

const TRANSACTION = "migrate-owner";
const CENSUS_DIR = "reports/ui-facts-census";

export default async function main({ params, target, dryRun }: WorkflowContext<Params>): Promise<void> {
  const owner = params.owner ?? "";
  const map = params.map ?? "reports/migration/plan.json";
  const apply = params.apply === "yes";
  if (apply && params.transaction !== TRANSACTION) {
    throw new Error("apply=yes runs only through pnpm migrate-owner <owner> --apply, which restores a failed apply");
  }
  if (!(apply || dryRun)) {
    throw new Error("the preview never writes: run it with --dry-run, or apply through pnpm migrate-owner <owner> --apply");
  }
  // A dry run skips shell steps, so `pnpm migrate-owner` writes the plan itself before the preview.
  await step("Plan the owner's sites", shell`pnpm ui-facts --only=hand-rolling --out=${CENSUS_DIR} --plan=${owner} --map=${map}`);
  const transformParams = { map };
  const rewritten = await step(
    apply ? "Rewrite TSX files" : "Preview the rewrite",
    forEachFile({ include: ["**/*.tsx"], exclude: ["**/node_modules/**", "**/codemods/*/tests*/**"], language: "tsx" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "tsx", targetDir: target }),
    ),
  );
  if (!apply) {
    return;
  }
  // `pnpm ui-facts --plan` cleared the skip folder, so each sidecar is new.
  await step("Record the skipped sites", () => {
    commitChanges([...skipSidecars(map, rewritten.outputs)]);
    return null;
  });
  const planned = map.replace(/\.json$/u, "");
  await step("Format the planned files", shell`xargs -r -a ${`${planned}.files`} pnpm exec biome check --write --diagnostic-level=error`);
  await step("Prove the owner with a census rerun", shell`pnpm ui-facts --only=hand-rolling --out=${CENSUS_DIR} --prove=${owner} --map=${map}`);
  await step("Typecheck the touched programs", shell`xargs -r -a ${`${planned}.programs`} pnpm typecheck`);
}
