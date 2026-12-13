import type { WorkflowContext } from "codemod/workflow";
import { forEachFile, step } from "codemod/workflow";
import { runTransform } from "../run-transform.ts";
import codemod, { getSelector as codemodSelector } from "./scripts/codemod.ts";

export default async function main({ target }: WorkflowContext): Promise<void> {
  const transformParams = {};
  await step(
    "Close reviewed pairs of alternative props: UI prop declarations",
    forEachFile(
      {
        include: [
          "packages/ui/src/primitives/toggle-group/toggle-group.tsx",
          "packages/ui/src/primitives/file-dropzone/file-dropzone.tsx",
          "packages/ui/src/primitives/empty-state/empty-state.tsx",
          "packages/ui/src/primitives/media-grid/media-grid.tsx",
          "packages/ui/src/primitives/compare-blocks/compare-blocks.tsx",
          "packages/ui/src/content/sandbox-frame/sandbox-frame.tsx",
          "packages/ui/src/charts/meter/track-bar.tsx",
          "packages/ui/src/primitives/list-row/list-row.tsx",
          "packages/ui/src/primitives/background-layer/background-layer.tsx",
          "packages/client/src/components/modal-title.tsx",
          "packages/client/src/components/title-reveal.tsx",
        ],
        exclude: [],
        language: "tsx",
      },
      (file) => runTransform(file, codemod, codemodSelector, { params: transformParams, language: "tsx", targetDir: target }),
    ),
  );
  await step(
    "Close reviewed pairs of alternative props: TypeScript declarations",
    forEachFile({ include: ["packages/server/src/domain/import/loader/profile-directory.ts"], exclude: [], language: "typescript" }, (file) =>
      runTransform(file, codemod, codemodSelector, { params: transformParams, language: "typescript", targetDir: target }),
    ),
  );
}
