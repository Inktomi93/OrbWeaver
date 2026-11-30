// The World-info settings SECTION (Phase B ②): scanDepth + tokenBudget — read-live via ForeignInputs on
// every turn (compose) but previously UI-less (ST surfaces both prominently). Reads the synced
// UserSettings.worldInfo blob (cache-first — the host pane already loaded it) and autosaves each change
// back through updateUserSettingsSection("worldInfo"), which refetches getUserSettings so the next turn's
// world-info scan honors the new depth/budget.
//
// A settings-SECTION CONTRIBUTION (client-architecture-lockdown.md §6c / pain-point §7): world-info OWNS
// this section, contributed into the chat-behavior pane via the settings-section seam — never grown into
// features/config. Homed in components/ (NOT surfaces/): a FRAGMENT mounted INSIDE the chat-behavior pane
// surface, which owns containment + focus (extracted-fragment precedent;
// tests/client/feature-layout.suite.test.ts does not apply).

import type { UserSettings } from "@orb/contracts/settings";
import { Row, Section, Stack } from "@orb/ui/layout";
import type { ReactElement } from "react";
import { ConfigTeachScope, QueryBoundary, SettingRow, SettingRowGroup } from "#components";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import type { AutosaveSession } from "#forms/editor";
import { SectionSaveStatus } from "#forms/editor";
import { configSettingLabel } from "#state";
import { useUpdateWorldInfoSettings } from "../hooks/use-world-info-mutations.ts";
import { WORLD_INFO_SETTINGS_ENTITY_ID, WorldInfoSettingsAutosaveForm } from "../hooks/use-world-info-settings-form.ts";
import { SCAN_DEPTH_MAX, SCAN_DEPTH_MIN, WI_TOKEN_BUDGET_MAX, WI_TOKEN_BUDGET_MIN } from "../lib/world-info-settings-model.ts";
import { WORLD_INFO_SETTINGS_SUBCATEGORY } from "../lib/world-info-settings-nav.ts";

// The form value IS the stored section shape — derived in place (no re-spelled alias; §7.4).
type WorldInfoSettingsForm = UserSettings["worldInfo"];

/** The World-info settings section body — mounted at the chat-behavior pane's contributed-sections anchor. */
export function WorldInfoSettingsSection({ anchorId, sectionId }: { readonly anchorId: string; readonly sectionId: string }): ReactElement {
  return (
    // RESERVED (#1098). The settled child is the WHOLE section — heading, two number fields and the save
    // status — so a one-line sentence in its place moved every contributed section below it on the
    // chat-behavior pane when the settings read landed. Three `line` rows is the settled anatomy, and the
    // box re-fills the count once this device has measured the section.
    <QueryBoundary
      resetKeys={[]}
      fallback={<SkeletonRows count={3} />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label="your world-info settings" onRetry={retry} />}
      reserveKey="config.worldInfo.settings"
    >
      <WorldInfoSettingsFormBody anchorId={anchorId} sectionId={sectionId} />
    </QueryBoundary>
  );
}

function WorldInfoSettingsFormBody({ anchorId, sectionId }: { readonly anchorId: string; readonly sectionId: string }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const { data } = useSuspenseQuery(trpc.settings.getUserSettings.queryOptions());
  const update = useUpdateWorldInfoSettings({ trpc, invalidation });

  const save = (values: WorldInfoSettingsForm): Promise<unknown> => update.mutateAsync({ section: "worldInfo", patch: values });

  return (
    <WorldInfoSettingsAutosaveForm entityId={WORLD_INFO_SETTINGS_ENTITY_ID} serverValues={data.config.worldInfo} save={save}>
      {(session): ReactElement => <WorldInfoSettingsBody anchorId={anchorId} sectionId={sectionId} session={session} />}
    </WorldInfoSettingsAutosaveForm>
  );
}

function WorldInfoSettingsBody({
  anchorId,
  sectionId,
  session,
}: {
  readonly anchorId: string;
  readonly sectionId: string;
  readonly session: AutosaveSession<WorldInfoSettingsForm>;
}): ReactElement {
  const { form, saveState, retrySave } = session;
  return (
    <Section divider={true} heading={WORLD_INFO_SETTINGS_SUBCATEGORY.label} id={anchorId}>
      <Stack gap="field">
        <ConfigTeachScope value={{ group: "chat-behavior", sub: WORLD_INFO_SETTINGS_SUBCATEGORY }}>
          <SettingRowGroup>
            <SettingRow settingId="scan-depth">
              <form.AppField name="scanDepth">
                {(field): ReactElement => (
                  <field.NumberField label={configSettingLabel(WORLD_INFO_SETTINGS_SUBCATEGORY, "scanDepth")} min={SCAN_DEPTH_MIN} max={SCAN_DEPTH_MAX} />
                )}
              </form.AppField>
            </SettingRow>
            <SettingRow settingId="token-budget">
              <form.AppField name="tokenBudget">
                {(field): ReactElement => (
                  <field.NumberField
                    label={configSettingLabel(WORLD_INFO_SETTINGS_SUBCATEGORY, "tokenBudget")}
                    min={WI_TOKEN_BUDGET_MIN}
                    max={WI_TOKEN_BUDGET_MAX}
                  />
                )}
              </form.AppField>
            </SettingRow>
          </SettingRowGroup>
        </ConfigTeachScope>
        <Row gap="field" align="center">
          <SectionSaveStatus id={sectionId} state={saveState} onRetry={retrySave} />
        </Row>
      </Stack>
    </Section>
  );
}
