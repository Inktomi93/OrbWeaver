// The two role surfaces that used to carry their own three-state preset narrowing, mounted over the shared
// composite: the familiar's Preset (Settings › Model, a build and its chat turn) and the Utility preset (Model
// roles, every background task). The case drives both and reads the stored choice back through the user's caller.
import { QueryBoundary } from "@orb/client/components";
import { CtClientProviders } from "@orb/testkit/browser";
import { Stack } from "@orb/ui/layout";
import type { ReactElement } from "react";
import { DenPreset } from "#client/features/buddy/components/den-preset.tsx";
import { UtilityPresetSelect } from "#client/features/credentials/components/utility-preset-select.tsx";

export function RolePresetSurfacesStory(): ReactElement {
  return (
    <CtClientProviders>
      {/* Both surfaces read the preset list and the stored settings; the production settings pane gives them this boundary. */}
      <QueryBoundary fallback={<p>Loading role presets…</p>} resetKeys={[]}>
        <Stack className="p-field" gap="field">
          <DenPreset />
          <UtilityPresetSelect />
        </Stack>
      </QueryBoundary>
    </CtClientProviders>
  );
}
