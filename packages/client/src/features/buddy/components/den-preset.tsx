// The familiar's preset (`buddy.preset`): the generation knobs every turn runs at, a build step and a chat reply alike.
// The domain resolves it through the same fold a chat turn uses (4483), so one preset samples a build and a chat the
// same. It saves on pick through the user-settings door, and the settings bus reads the stored choice back, so it holds
// across reloads and devices.

import type { UserSettings } from "@orb/contracts/settings";
import { ROLE_PRESET_CHOICE_KINDS } from "@orb/contracts/settings";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { PresetId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { Section } from "@orb/ui/layout";
import { Select } from "@orb/ui/select";
import type { ReactElement } from "react";
import { useState } from "react";
import { useInvalidation, useSuspenseQueries, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure } from "#lib";
import { configSettingLabel, configSubcategory } from "#state";
import { useUpdateBuddySettings } from "../hooks/use-buddy-mutations.ts";

const MODEL = configSubcategory(CONFIG_CATALOG.buddy, "model");
const PRESET_KEY = "preset";

// A preset id is a prefixed TypeID, so neither option value can collide with one.
const LOOP_DEFAULTS_VALUE = "loop-defaults";
const SAME_AS_CHAT_VALUE = ROLE_PRESET_CHOICE_KINDS.sameAsChat;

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

function selectedValueOf(choice: PresetChoice, presetIds: readonly PresetId[]): string {
  if (choice === null) {
    return LOOP_DEFAULTS_VALUE;
  }
  if (choice.kind === ROLE_PRESET_CHOICE_KINDS.sameAsChat) {
    return SAME_AS_CHAT_VALUE;
  }
  // A deleted or foreign preset runs as the loop's own defaults on the server, so the picker says so.
  return presetIds.includes(choice.presetId) ? choice.presetId : LOOP_DEFAULTS_VALUE;
}

function choiceOf(value: string): PresetChoice {
  if (value === SAME_AS_CHAT_VALUE) {
    return { kind: ROLE_PRESET_CHOICE_KINDS.sameAsChat };
  }
  // A Select value is UI text: an unknown one reads as the loop's defaults rather than throwing in a change handler.
  const presetId = typeIdSchema(ID_PREFIX.preset).safeParse(value);
  return presetId.success ? { kind: ROLE_PRESET_CHOICE_KINDS.preset, presetId: presetId.data } : null;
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
  const presetIds = presets.map((preset) => preset.id);
  const items = [
    { value: LOOP_DEFAULTS_VALUE, label: "Loop defaults", description: "Builds use the loop's own sampling and the shared output length." },
    { value: SAME_AS_CHAT_VALUE, label: "Same as chat", description: "Uses your active preset's sampling, the same one a chat turn resolves." },
    ...presets.map((preset) => ({ value: preset.id, label: preset.name })),
  ];
  return (
    <Section level={2} kicker={MODEL.label} data-slot="den-preset">
      <Select
        label={configSettingLabel(MODEL, PRESET_KEY)}
        items={items}
        value={selectedValueOf(pending === undefined ? stored : pending, presetIds)}
        disabled={update.isPending}
        onValueChange={(value): void => {
          // A single Select never clears, so `null` is Base UI's clear arm: no stored choice changes.
          if (value === null) {
            return;
          }
          const choice = choiceOf(value);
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
