// The familiar's preset (`buddy.preset`): the generation knobs every turn runs at, a build step and a chat reply alike.
// The domain resolves it through the same fold a chat turn uses (4483), so one preset samples a build and a chat the
// same. It saves on pick through the user-settings door, and the settings bus reads the stored choice back, so it holds
// across reloads and devices. The picker itself is the shared role-preset composite: this surface owns only the words of
// its default arm and the field it stores.

import type { UserSettings } from "@orb/contracts/settings";
import { ROLE_PRESET_CHOICE_KINDS } from "@orb/contracts/settings";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { Section } from "@orb/ui/layout";
import type { ReactElement } from "react";
import { useState } from "react";
import { RolePresetSelect } from "#components";
import { useInvalidation, useSuspenseQueries, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure } from "#lib";
import { configSettingLabel, configSubcategory } from "#state";
import { useUpdateBuddySettings } from "../hooks/use-buddy-mutations.ts";

/** This surface's words for the two arms of the shared picker that mean "the loop's default" and "the chat preset",
 *  rather than a named preset. Plain strings, exported so the CT names the row by the production words; a component
 *  module may export constants but not an object (`useComponentExportOnlyModules`). */
export const DEN_PRESET_DEFAULTS_LABEL = "Loop defaults";
export const DEN_PRESET_SAME_AS_CHAT_LABEL = "Same as chat";

const MODEL = configSubcategory(CONFIG_CATALOG.buddy, "model");
const PRESET_KEY = "preset";

type PresetChoice = UserSettings["buddy"]["preset"];

/** Whether two stored choices are the same pick: the settings bus answers with a fresh object, so identity never holds. */
function sameChoice(a: PresetChoice, b: PresetChoice): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  if (a.kind === ROLE_PRESET_CHOICE_KINDS.preset && b.kind === ROLE_PRESET_CHOICE_KINDS.preset) {
    return a.presetId === b.presetId;
  }
  return a.kind === b.kind;
}

export function DenPreset(): ReactElement {
  const trpc = useTRPC();
  const update = useUpdateBuddySettings({ trpc, invalidation: useInvalidation() });
  const [{ data: presets }, { data: settings }] = useSuspenseQueries({
    queries: [trpc.preset.list.queryOptions(), trpc.settings.getUserSettings.queryOptions()],
  });
  // The pick shows at once; the stored value takes over when the settings bus brings it back, or returns on a failed save.
  const [pending, setPending] = useState<PresetChoice | undefined>(undefined);
  const stored = settings.config.buddy.preset;
  if (pending !== undefined && sameChoice(pending, stored)) {
    setPending(undefined);
  }
  return (
    <Section level={2} kicker={MODEL.label} data-slot="den-preset">
      <RolePresetSelect
        label={configSettingLabel(MODEL, PRESET_KEY)}
        choice={pending === undefined ? stored : pending}
        presets={presets}
        defaults={{ label: DEN_PRESET_DEFAULTS_LABEL, description: "Builds use the loop's own sampling and the shared output length." }}
        sameAsChat={{ label: DEN_PRESET_SAME_AS_CHAT_LABEL, description: "Uses your active preset's sampling, the same one a chat turn resolves." }}
        disabled={update.isPending}
        onChoose={(choice): void => {
          setPending(choice);
          // useUpdateBuddySettings carries its errorToast.
          update.mutateAsync({ section: "buddy", patch: { preset: choice } }).catch((error: unknown) => {
            setPending(undefined);
            rethrowUnlessTrpcFailure(error);
          });
        }}
      />
    </Section>
  );
}
