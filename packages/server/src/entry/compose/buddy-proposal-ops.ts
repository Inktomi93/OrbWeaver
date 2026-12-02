// entry/compose/buddy-proposal-ops — each buddy proposal kind's card view and apply, over the owning domain's own
// door for the approving user (D364). A new kind adds its row here; `BuddyProposalOps` fails `tsc` until it does.
//
// Approving enables: a created rule goes through `createRule` with origin `buddy`, which mints it disabled like every
// rule, then is turned on through `setRuleEnabled`, the user's own toggle. Its card's view runs `checkRule`, the create
// door's own checks for the approving human, so a rule that door would refuse is an issue and never a card. A settings
// change goes through `updateUserSettingsSection`, the write every settings pane uses, one call per section.
//
// A TUNE names its row and the fingerprint it was read at. The view runs `checkRuleUpdate` (the update door's own
// authority, fingerprint and validation checks) and the apply runs it AGAIN before `updateRule`, so a row that moved
// between the card and the approval is refused rather than overwritten. A RULE PRESET proposal is minted through
// `createRuleFromPreset`, the catalogue's own verb, so its scope is derived, its lineage stamped and its origin the
// familiar's; its view runs `checkRuleFromPreset`, the same planner and door without the write, and shows the whole set
// the approval mints.
//
// SECURITY: an instance settings change goes through `updateAppSettings` as the approving human, the admin pane's own
// write, so its admin gate and its owner gate on the governance fields run as for the human's own edit. The change was
// parsed for that human's role at this approval; the door is the second check.
//
// SECURITY: a connection is created through `connection.create`, the add dialog's own door, with no credential, so the
// door's F12 address admission and registry rules run as for the user's own add. Its key goes in afterwards through
// the key form, and nothing here tests the connection; the view re-runs the draft check, which dials nothing.

import type { AutomationRuleEditableInput } from "@orb/contracts/automation";
import { RULE_ORIGINS } from "@orb/contracts/automation";
import type { BuddyInstanceSettingChange, BuddyRuleProposal, BuddySettingChange, BuddySettingsSection } from "@orb/contracts/buddy";
import type { ChatListCursor } from "@orb/contracts/chat";
import { CHAT_LIST_MAX_LIMIT } from "@orb/contracts/chat";
import type { Principal } from "@orb/contracts/identity";
import type { AppSettings } from "@orb/contracts/settings";
import { appSettingsSchema } from "@orb/contracts/settings";
import { DomainForbiddenError, DomainNotFoundError, DomainOperationError } from "@orb/kit/errors";
import type { JsonValue } from "@orb/kit/json";
import { jsonValueSchema } from "@orb/kit/json";
import type { AutomationService } from "#domain/automation";
import type { BuddyExpertOps, BuddyHostedRule, BuddyProposalOps, BuddyProposalViews, BuddyViewRefusal } from "#domain/buddy";
import { BUDDY_OP_CODES } from "#domain/buddy";
import type { ChatService } from "#domain/chat";
import type { ConnectionService } from "#domain/connection";
import type { SettingsService } from "#domain/settings";

interface BuddyProposalOpsDeps {
  readonly automation: Pick<
    AutomationService,
    "checkRule" | "checkRuleUpdate" | "checkRuleFromPreset" | "createRule" | "createRuleFromPreset" | "listRulePresets" | "setRuleEnabled" | "updateRule"
  >;
  readonly settings: Pick<SettingsService, "getUserSettings" | "updateUserSettingsSection" | "getAppSettingsWithOverrides" | "updateAppSettings">;
  readonly connection: Pick<ConnectionService, "checkDraft" | "create">;
}

/** One row of a chat list page, as the chat service returns it: the role is the service's opaque state, decoded at
 *  this boundary exactly as the transport's role codec decodes it. */
type ChatListRow = Awaited<ReturnType<ChatService["listChats"]>>["items"][number];

// The familiar's own origin, named from the closed tuple: the buddy kill switch filters on this same member, and a
// hand-spelled string is how the two would drift.
const [, FAMILIAR_ORIGIN] = RULE_ORIGINS;

// A stored setting's value; a field the blob does not hold reads as null.
const settingValue = (section: Readonly<Record<string, unknown>>, key: string): JsonValue => jsonValueSchema.catch(null).parse(section[key] ?? null);

function patchesBySection(changes: readonly BuddySettingChange[]): ReadonlyMap<BuddySettingsSection, Record<string, unknown>> {
  const patches = new Map<BuddySettingsSection, Record<string, unknown>>();
  for (const change of changes) {
    patches.set(change.section, { ...patches.get(change.section), [change.key]: change.value });
  }
  return patches;
}

// The changes as one app settings patch. Each value already holds exactly under its field's schema, so this parse
// heals nothing.
const instancePatch = (changes: readonly BuddyInstanceSettingChange[]): AppSettings =>
  appSettingsSchema.parse(Object.fromEntries(changes.map((change) => [change.key, change.value])));

// A proposal's editable fields, spelled off the union so a mode's extra keys never reach an automation verb.
const editableOf = (proposal: Extract<BuddyRuleProposal, { readonly mode: "create" } | { readonly mode: "edit" }>): AutomationRuleEditableInput => ({
  name: proposal.name,
  description: proposal.description,
  trigger: proposal.trigger,
  predicateCel: proposal.predicateCel,
  actions: proposal.actions,
  matchAutomationEvents: proposal.matchAutomationEvents,
  cooldownSeconds: proposal.cooldownSeconds,
  maxFiresPerHour: proposal.maxFiresPerHour,
});

/** The preset card: the checked plan's first rule names the card, and the WHOLE set's arms say what it spends. A
 *  preset that left the catalogue or planned no rule is refused rather than rendered as an empty change. */
async function presetProposalView(
  deps: BuddyProposalOpsDeps,
  caller: Principal,
  proposal: Extract<BuddyRuleProposal, { readonly mode: "preset" }>,
): Promise<BuddyProposalViews["rule"] | BuddyViewRefusal> {
  const check = await deps.automation.checkRuleFromPreset({
    principal: caller,
    chatId: proposal.chatId,
    presetId: proposal.presetId,
    ...(proposal.knobs === undefined ? {} : { knobs: proposal.knobs }),
  });
  if (!check.ok) {
    return { refusedBecause: [check.refusal] };
  }
  const preset = deps.automation.listRulePresets().find((entry) => entry.id === proposal.presetId);
  const [first] = check.rules;
  if (preset === undefined || first === undefined) {
    return { refusedBecause: ["this rule preset is no longer in the catalogue"] };
  }
  return {
    ...proposal,
    name: preset.title,
    description: preset.summary,
    trigger: first.trigger,
    // EVERY planned rule's arms, not just the first's: the card derives what the change spends from this list, and a
    // multi-rule preset whose spend arm sits on a later rule must not read as free.
    actions: check.rules.flatMap((rule) => rule.actions),
    rules: check.rules,
  };
}

export function createBuddyProposalOps(deps: BuddyProposalOpsDeps): BuddyProposalOps {
  return {
    rule: {
      view: async (caller, proposal): Promise<BuddyProposalViews["rule"] | BuddyViewRefusal> => {
        switch (proposal.mode) {
          case "create": {
            const refusal = await deps.automation.checkRule({ principal: caller, chatId: proposal.chatId, ...editableOf(proposal) });
            return refusal === null ? proposal : { refusedBecause: [refusal] };
          }
          case "edit": {
            const refusal = await deps.automation.checkRuleUpdate({
              principal: caller,
              ruleId: proposal.ruleId,
              chatId: proposal.chatId,
              fingerprint: proposal.fingerprint,
              ...editableOf(proposal),
            });
            return refusal === null ? proposal : { refusedBecause: [refusal] };
          }
          case "preset": {
            return await presetProposalView(deps, caller, proposal);
          }
        }
      },
      apply: async (caller, proposal, timeZone): Promise<void> => {
        switch (proposal.mode) {
          case "create": {
            const created = await deps.automation.createRule({
              principal: caller,
              chatId: proposal.chatId,
              ...editableOf(proposal),
              timeZone,
              origin: FAMILIAR_ORIGIN,
            });
            await deps.automation.setRuleEnabled({ principal: caller, ruleId: created.id, enabled: true });
            return;
          }
          case "edit": {
            // The row may have moved between the card and this approval. Re-run the update door's checks, fingerprint
            // first, so a tune never overwrites a row the user did not see.
            const refusal = await deps.automation.checkRuleUpdate({
              principal: caller,
              ruleId: proposal.ruleId,
              chatId: proposal.chatId,
              fingerprint: proposal.fingerprint,
              ...editableOf(proposal),
            });
            if (refusal !== null) {
              throw new DomainOperationError(BUDDY_OP_CODES.approvalRefused, refusal);
            }
            await deps.automation.updateRule({ principal: caller, ruleId: proposal.ruleId, ...editableOf(proposal), timeZone });
            return;
          }
          case "preset": {
            const minted = await deps.automation.createRuleFromPreset({
              principal: caller,
              chatId: proposal.chatId,
              presetId: proposal.presetId,
              ...(proposal.knobs === undefined ? {} : { knobs: proposal.knobs }),
              timeZone,
              // The familiar's act, so its own origin: this is the whole input the kill switch reads.
              origin: FAMILIAR_ORIGIN,
            });
            for (const rule of minted) {
              await deps.automation.setRuleEnabled({ principal: caller, ruleId: rule.id, enabled: true });
            }
            return;
          }
        }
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
    instanceSettings: {
      view: async (caller, changes): Promise<BuddyProposalViews["instanceSettings"]> => {
        const { resolved } = await deps.settings.getAppSettingsWithOverrides({ principal: caller });
        return changes.map((change) => ({
          key: change.key,
          before: settingValue(Object.fromEntries(Object.entries(resolved)), change.key),
          after: change.value,
        }));
      },
      apply: async (caller, changes): Promise<void> => {
        await deps.settings.updateAppSettings({ principal: caller, partial: instancePatch(changes) });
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
  readonly automation: Pick<AutomationService, "checkCondition" | "listRules" | "listOwnerRules" | "listRulePresets">;
  readonly settings: Pick<SettingsService, "getUserSettings">;
  readonly chat: Pick<ChatService, "listChats">;
}

/** One chat's rules, or `null` when the chat is not this caller's to list. The automation door's own host gate is the
 *  authority (`requireChatHost`), so compose never decodes the opaque role a chat list row carries: a role decoder is
 *  a policy-restricted surface, and an exception here is the door's answer, not a swallowed failure. `NotFound` is the
 *  same answer for a chat deleted between the page read and this probe. */
async function hostedRules(automation: BuddyExpertOpsDeps["automation"], caller: Principal, chat: ChatListRow): Promise<readonly BuddyHostedRule[] | null> {
  try {
    const rules = await automation.listRules({ principal: caller, chatId: chat.id });
    return rules.map((rule) => ({ rule, chatTitle: chat.title }));
  } catch (err) {
    if (err instanceof DomainForbiddenError || err instanceof DomainNotFoundError) {
      return null;
    }
    throw err;
  }
}

/** Every rule in a chat the caller hosts: the library walked a page at a time, each chat read through its own door. */
async function listHostedRules(deps: BuddyExpertOpsDeps, caller: Principal): Promise<readonly BuddyHostedRule[]> {
  const hosted: BuddyHostedRule[] = [];
  let cursor: ChatListCursor | undefined;
  do {
    const page = await deps.chat.listChats({
      principal: caller,
      limit: CHAT_LIST_MAX_LIMIT,
      includeArchived: true,
      ...(cursor === undefined ? {} : { cursor }),
    });
    for (const chat of page.items) {
      const rules = await hostedRules(deps.automation, caller, chat);
      if (rules !== null) {
        hosted.push(...rules);
      }
    }
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return hosted;
}

/** The expert tools' reads: the user's own settings door, the rule mint's own condition check, every rule the user
 *  hosts — each chat's list through `listRules`, the owner-global lane through `listOwnerRules` — and the rule preset
 *  catalogue its own picker shows. */
export function createBuddyExpertOps(deps: BuddyExpertOpsDeps): BuddyExpertOps {
  return {
    readSetting: async (caller, section, key): Promise<JsonValue> =>
      settingValue((await deps.settings.getUserSettings({ principal: caller })).config[section], key),
    checkCondition: (params) => deps.automation.checkCondition(params),
    listRulePresets: () => deps.automation.listRulePresets(),
    listRules: async (caller): Promise<readonly BuddyHostedRule[]> => {
      const ownerRules = await deps.automation.listOwnerRules({ principal: caller });
      return [...(await listHostedRules(deps, caller)), ...ownerRules.map((rule) => ({ rule, chatTitle: null }))];
    },
  };
}
