// The familiar's working indicator, a pixel game piece like its scene: a build at work shows the leaf loader, a build
// waiting for a worker the hourglass, and every other state shows none. The console and Changes both show it while busy.

import type { SpinnerSkin } from "@orb/ui/spinner";
import { WebSpinner } from "@orb/ui/spinner";
import type { ReactElement } from "react";
import { WORKSHOP_BUILDING_LINE, WORKSHOP_QUEUED_LINE } from "../lib/buddy-copy.ts";
import type { BuildState } from "../lib/den-model.ts";

type BuildLoader = { readonly skin: Exclude<SpinnerSkin, "web">; readonly label: string } | null;

const BUILD_LOADER: Readonly<Record<BuildState, BuildLoader>> = {
  idle: null,
  queued: { skin: "pixel-hourglass", label: WORKSHOP_QUEUED_LINE },
  building: { skin: "pixel-leaf", label: WORKSHOP_BUILDING_LINE },
  proposal: null,
  asking: null,
  finished: null,
  capped: null,
  "failed-checks": null,
  "step-limit": null,
  truncated: null,
  "provider-failed": null,
  failed: null,
  stopped: null,
};

export function DenWorkingLoader({ state }: { readonly state: BuildState }): ReactElement | null {
  const loader = BUILD_LOADER[state];
  return loader === null ? null : <WebSpinner skin={loader.skin} label={loader.label} />;
}
