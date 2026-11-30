// The Den's sleep row: the user's idle timer (`buddy.idleMinutes`), written through the user-settings door with its own
// autosave session. "Never" is the switch turned off: the buddy then sleeps only at the admin's ceiling, and the minutes
// field steps aside until the switch comes back on, which restores the last count or the default. The Den is not a
// config group, so no teach scope holds this row and `SettingRow` would render only its control; the bound fields stand
// in a plain stack, labelled from the catalog leaf.

import type { UserSettings } from "@orb/contracts/settings";
import { BUDDY_IDLE_MINUTES_DEFAULT, BUDDY_IDLE_MINUTES_MAX, BUDDY_IDLE_MINUTES_MIN, DEFAULT_USER_SETTINGS } from "@orb/contracts/settings";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { Card } from "@orb/ui/card";
import { Section, Stack } from "@orb/ui/layout";
import type { ReactElement } from "react";
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import type { AutosaveSession } from "#forms/editor";
import { createAutosaveEntityForm, SectionSaveStatus } from "#forms/editor";
import { configSettingLabel, configSubcategory } from "#state";
import { useUpdateBuddySettings } from "../hooks/use-buddy-mutations.ts";
import { DEN_SLEEPS_ON_ITS_OWN } from "../lib/buddy-copy.ts";

const SLEEP = configSubcategory(CONFIG_CATALOG.buddy, "sleep");
const IDLE_MINUTES_KEY = "buddy.idleMinutes";
const SLEEP_ENTITY_ID = "buddy-sleep";

type BuddySettings = UserSettings["buddy"];

interface SleepForm {
  readonly sleeps: boolean;
  readonly minutes: number;
}

function projectSleepForm(settings: BuddySettings): SleepForm {
  return settings.idleMinutes === "never" ? { sleeps: false, minutes: BUDDY_IDLE_MINUTES_DEFAULT } : { sleeps: true, minutes: settings.idleMinutes };
}

function toSleepPatch(values: SleepForm): Pick<BuddySettings, "idleMinutes"> {
  return { idleMinutes: values.sleeps ? values.minutes : "never" };
}

const SleepAutosaveForm = createAutosaveEntityForm<SleepForm>({ defaultValues: projectSleepForm(DEFAULT_USER_SETTINGS.buddy) });

function SleepBody({ session }: { readonly session: AutosaveSession<SleepForm> }): ReactElement {
  const { form, saveState, retrySave } = session;
  return (
    <Section level={2} kicker={SLEEP.label} trailing={<SectionSaveStatus id={SLEEP_ENTITY_ID} state={saveState} onRetry={retrySave} />} data-slot="den-sleep">
      <Stack gap="field">
        <form.AppField name="sleeps">{(field): ReactElement => <field.SwitchField label={DEN_SLEEPS_ON_ITS_OWN} />}</form.AppField>
        <form.Subscribe selector={(state): boolean => state.values.sleeps}>
          {(sleeps): ReactElement | null =>
            sleeps ? (
              <form.AppField name="minutes">
                {(field): ReactElement => (
                  <field.NumberField label={configSettingLabel(SLEEP, IDLE_MINUTES_KEY)} min={BUDDY_IDLE_MINUTES_MIN} max={BUDDY_IDLE_MINUTES_MAX} />
                )}
              </form.AppField>
            ) : null
          }
        </form.Subscribe>
      </Stack>
    </Section>
  );
}

export function DenSleep(): ReactElement {
  const trpc = useTRPC();
  const update = useUpdateBuddySettings({ trpc, invalidation: useInvalidation() });
  const { data } = useSuspenseQuery(trpc.settings.getUserSettings.queryOptions());
  return (
    <Card frame="panel">
      <SleepAutosaveForm
        entityId={SLEEP_ENTITY_ID}
        serverValues={projectSleepForm(data.config.buddy)}
        save={(values): Promise<unknown> => update.mutateAsync({ section: "buddy", patch: toSleepPatch(values) })}
      >
        {(session): ReactElement => <SleepBody session={session} />}
      </SleepAutosaveForm>
    </Card>
  );
}
