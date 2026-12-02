// The Den's sleep row: the user's idle timer (`buddy.idleMinutes`), written through the user-settings door with its own
// autosave session. "Never" is the switch turned off: the buddy then sleeps only at the admin's ceiling, and the minutes
// field steps aside until the switch comes back on, which restores the last count or the default.
//
// ONE SETTING, ONE HOUSE ROW. Both controls write the leaf's one key, so the switch is the row's control and the count
// rides its `details` — the auto-swipe shape (#932). The row's section is the buddy catalog's `sleep` subcategory, so
// this component mounts the SAME `ConfigTeachScope` a settings section does (`{ group: "buddy", sub }`) and the row
// renders its full house anatomy on both surfaces that render it — Settings and the Den: the leaf's label, the gloss
// from its `teach.summary`, the teacher door, the modified rail and Reset. No second door: the scope is the one
// address mechanism.

import type { UserSettings } from "@orb/contracts/settings";
import { BUDDY_IDLE_MINUTES_DEFAULT, BUDDY_IDLE_MINUTES_MAX, BUDDY_IDLE_MINUTES_MIN, DEFAULT_USER_SETTINGS } from "@orb/contracts/settings";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { Section } from "@orb/ui/layout";
import type { ReactElement } from "react";
import { ConfigTeachScope, SettingRow, SettingRowGroup } from "#components";
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import type { AutosaveSession } from "#forms/editor";
import { createAutosaveEntityForm, SectionSaveStatus } from "#forms/editor";
import { configSettingLabel, configSubcategory } from "#state";
import { useUpdateBuddySettings } from "../hooks/use-buddy-mutations.ts";
import { DEN_SLEEP_MINUTES_LABEL } from "../lib/buddy-copy.ts";

const SLEEP = configSubcategory(CONFIG_CATALOG.buddy, "sleep");
const IDLE_MINUTES_KEY = "idleMinutes";
// The catalog leaf's id: the row's address inside the scope below.
const IDLE_MINUTES_ID = "idle-minutes";
// The buddy group the `sleep` subcategory is declared under (its settings nav is anchored on `buddy`).
const SLEEP_GROUP = "buddy";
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
      <ConfigTeachScope value={{ group: SLEEP_GROUP, sub: SLEEP }}>
        <SettingRowGroup>
          <SettingRow
            settingId={IDLE_MINUTES_ID}
            details={
              <form.Subscribe selector={(state): boolean => state.values.sleeps}>
                {(sleeps): ReactElement | null =>
                  sleeps ? (
                    <form.AppField name="minutes">
                      {(field): ReactElement => <field.NumberField label={DEN_SLEEP_MINUTES_LABEL} min={BUDDY_IDLE_MINUTES_MIN} max={BUDDY_IDLE_MINUTES_MAX} />}
                    </form.AppField>
                  ) : null
                }
              </form.Subscribe>
            }
          >
            <form.AppField name="sleeps">{(field): ReactElement => <field.SwitchField label={configSettingLabel(SLEEP, IDLE_MINUTES_KEY)} />}</form.AppField>
          </SettingRow>
        </SettingRowGroup>
      </ConfigTeachScope>
    </Section>
  );
}

export function DenSleep(): ReactElement {
  const trpc = useTRPC();
  const update = useUpdateBuddySettings({ trpc, invalidation: useInvalidation() });
  const { data } = useSuspenseQuery(trpc.settings.getUserSettings.queryOptions());
  return (
    <SleepAutosaveForm
      entityId={SLEEP_ENTITY_ID}
      serverValues={projectSleepForm(data.config.buddy)}
      save={(values): Promise<unknown> => update.mutateAsync({ section: "buddy", patch: toSleepPatch(values) })}
    >
      {(session): ReactElement => <SleepBody session={session} />}
    </SleepAutosaveForm>
  );
}
