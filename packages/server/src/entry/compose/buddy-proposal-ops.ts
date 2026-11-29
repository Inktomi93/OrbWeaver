// entry/compose/buddy-proposal-ops — each buddy proposal kind's card view and apply, over the owning domain's own
// door for the approving user (D364). A new kind adds its row here; `BuddyProposalOps` fails `tsc` until it does.
//
// Approving enables: a rule is created through `createRule` with origin `buddy`, which mints it disabled like every
// rule, then turned on through `setRuleEnabled`, the user's own toggle. A settings change goes through
// `updateUserSettingsSection`, the write every settings pane uses, one call per section.
//
// SECURITY: a connection is created through `connection.create`, the add dialog's own door, with no credential, so the
// door's F12 address admission and registry rules run as for the user's own add. Its key goes in afterwards through
// the key form, and nothing here tests the connection; the view re-runs the draft check, which dials nothing.

import type { BuddySettingChange, BuddySettingsSection } from "@orb/contracts/buddy";
import type { JsonValue } from "@orb/kit/json";
import { jsonValueSchema } from "@orb/kit/json";
import type { AutomationService } from "#domain/automation";
import type { BuddyExpertOps, BuddyProposalOps, BuddyProposalViews, BuddyViewRefusal } from "#domain/buddy";
import type { ConnectionService } from "#domain/connection";
import type { SettingsService } from "#domain/settings";

interface BuddyProposalOpsDeps {
  readonly automation: Pick<AutomationService, "createRule" | "setRuleEnabled">;
  readonly settings: Pick<SettingsService, "getUserSettings" | "updateUserSettingsSection">;
  readonly connection: Pick<ConnectionService, "checkDraft" | "create">;
}

// A stored setting's value; a field the blob does not hold reads as null.
const settingValue = (section: Readonly<Record<string, unknown>>, key: string): JsonValue => jsonValueSchema.catch(null).parse(section[key] ?? null);

function patchesBySection(changes: readonly BuddySettingChange[]): ReadonlyMap<BuddySettingsSection, Record<string, unknown>> {
  const patches = new Map<BuddySettingsSection, Record<string, unknown>>();
  for (const change of changes) {
    patches.set(change.section, { ...patches.get(change.section), [change.key]: change.value });
  }
  return patches;
}

export function createBuddyProposalOps(deps: BuddyProposalOpsDeps): BuddyProposalOps {
  return {
    rule: {
      view: (_caller, rule) => Promise.resolve(rule),
      apply: async (caller, rule, timeZone): Promise<void> => {
        const created = await deps.automation.createRule({ principal: caller, ...rule, timeZone, origin: "buddy" });
        await deps.automation.setRuleEnabled({ principal: caller, ruleId: created.id, enabled: true });
      },
    },
    settings: {
      view: async (caller, changes): Promise<BuddyProposalViews["settings"]> => {
        const { config } = await deps.settings.getUserSettings({ principal: caller });
        return changes.map((change) => ({
          section: change.section,
          key: change.key,
          before: settingValue(config[change.section], change.key),
          after: change.value,
        }));
      },
      apply: async (caller, changes): Promise<void> => {
        for (const [section, patch] of patchesBySection(changes)) {
          await deps.settings.updateUserSettingsSection({ principal: caller, input: { section, patch } });
        }
      },
    },
    connection: {
      view: async (caller, draft): Promise<BuddyProposalViews["connection"] | BuddyViewRefusal> => {
        const check = await deps.connection.checkDraft({ principal: caller, draft });
        return check.admitted ? check : { refusedBecause: check.issues };
      },
      apply: async (caller, draft): Promise<void> => {
        await deps.connection.create({ principal: caller, ...draft, credentialId: null });
      },
    },
  };
}

interface BuddyExpertOpsDeps {
  readonly automation: Pick<AutomationService, "checkCondition">;
  readonly settings: Pick<SettingsService, "getUserSettings">;
}

/** The expert tools' reads: the user's own settings door and the rule mint's own condition check. */
export function createBuddyExpertOps(deps: BuddyExpertOpsDeps): BuddyExpertOps {
  return {
    readSetting: async (caller, section, key): Promise<JsonValue> =>
      settingValue((await deps.settings.getUserSettings({ principal: caller })).config[section], key),
    checkCondition: (params) => deps.automation.checkCondition(params),
  };
}
