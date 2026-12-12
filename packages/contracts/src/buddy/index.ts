// @orb/contracts/buddy — the buddy's proposals and its companion.
//
// The buddy's proposals (D364): automation rules and user-setting changes it writes as JSON files in its session, which
// the workbench `check` and the approval screen parse with the same schemas. Nothing here is read out of model prose.
//
// ONE FILE IS ONE PROPOSAL ITEM. Each kind in BUDDY_PROPOSAL_KINDS has one row in BUDDY_PROPOSAL_DEFS: the paths it
// owns, the agent action its files need, and its parse. A new kind adds its tuple member and its row; `check`, the
// approval screen and the apply path read the row, so nothing else in this module changes. A file with any issue is
// no item at all, so the user never approves a part of a file.
//
// SECURITY: a connection proposal is a ConnectionDraft, which names no key, header, body field or consent, and whose
// base URL carries no userinfo, query or fragment. Parsing it reads no network; the registry rules run in the
// server's view and apply, and its key goes in afterwards through the app's own key form.
//
// SECURITY: a settings proposal names a setting only from BUDDY_SETTINGS_ALLOWLIST. Every other user setting is refused
// by name, and so is any value the setting's own schema would heal into something else, because the settings write
// heals a malformed value silently and the user would approve one value and get another.
//
// SECURITY: an instance settings proposal follows its human's role (BuddyHumanReach, read fresh at every parse). For a
// human who is not an admin the whole file is refused by name. Otherwise a change names an app setting only when an
// admin-gated catalog row writes it (`appKey`) and no class in BUDDY_INSTANCE_SETTINGS_EXCLUDED holds it. An owner-gated
// field is refused to anyone but the owner before the allowlist is read, so a wrong allowlist cannot hand an admin an
// owner's field; the settings door refuses it again at apply.
//
// The companion (D362): a temperament picked at the hatch, five stats and a bond grown by host events, and a mood
// worked out when it is read. Nothing in it comes from model text. Growth is flavor and never an unlock.

import type { BuddyBranchId, BuddyMemoryId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { readOwnKey } from "@orb/kit/objects";
import type { SpritePack } from "@orb/kit/sprite-atlas";
import { defineSpritePack, parseSpriteAtlas } from "@orb/kit/sprite-atlas";
import { MS_PER_MINUTE, MS_PER_SECOND } from "@orb/kit/time";
import { z } from "zod";
import type { AutomationAction, AutomationTrigger, ChatTriggerType, DomainTriggerType } from "../automation/index.ts";
import {
  automationActionViewSchema,
  automationRuleEditableSchema,
  automationTriggerViewSchema,
  CHAT_TRIGGER_TYPES,
  DOMAIN_TRIGGER_TYPES,
  rulePresetIdSchema,
  rulePresetKnobValuesSchema,
} from "../automation/index.ts";
import type { AgentAction, GlobalAction } from "../identity/index.ts";
import { agentActionSchema } from "../identity/index.ts";
import type { ConnectionDraft } from "../inference/index.ts";
import { connectionDraftSchema } from "../inference/index.ts";
import type { AppSettings, BuddyDenRoom, UserSettings, UserSettingsSection } from "../settings/index.ts";
import { APP_SETTINGS_OWNER_GATED_FIELDS, appSettingsSchema, USER_SETTINGS_SECTIONS, userSettingsSchema } from "../settings/index.ts";
import type { CatalogGroup } from "../settings-catalog/index.ts";
import { CONFIG_CATALOG, catalogRequiredAction } from "../settings-catalog/index.ts";
import cozyPackData from "./cozy-pixel-animals.generated.json" with { type: "json" };
import ownSheetStatesData from "./own-sheet-states.json" with { type: "json" };

/** The session directory a rule proposal file sits in, one JSON file per rule. */
export const BUDDY_RULE_PROPOSALS_DIR = "proposals/rules/";
/** The one settings proposal file of a session. */
export const BUDDY_SETTINGS_PROPOSAL_PATH = "proposals/settings.json";

/** The item path the plugin bundle is pinned and applied under, beside the proposal files' own paths. */
export const BUDDY_PLUGIN_ITEM = "plugin";
const PROPOSAL_FILE_SUFFIX = ".json";
/** How many rules one session may propose. */
const BUDDY_RULE_PROPOSALS_MAX = 16;
/** The session directory a connection proposal file sits in, one JSON file per new connection. */
export const BUDDY_CONNECTION_PROPOSALS_DIR = "proposals/connections/";
/** How many new connections one session may propose. Approving one dials its server once, so approve-all stays a
 *  handful of dials. */
const BUDDY_CONNECTION_PROPOSALS_MAX = 4;

// Whether `path` is a JSON file directly inside `dir`, the shape of a kind that holds one file per item.
const isProposalFileIn = (dir: string, path: string): boolean =>
  path.startsWith(dir) && path.endsWith(PROPOSAL_FILE_SUFFIX) && !path.slice(dir.length).includes("/");

type TriggerType = ChatTriggerType | DomainTriggerType;

/** Triggers whose fact carries no cascade depth, which the buddy is never offered (design.md, trust model 8). Every
 *  member of both trigger tuples resolves one today (`packages/server/src/domain/automation/substrate/fact-resolver.ts`);
 *  a trigger added without one belongs here. */
const TRIGGERS_WITHOUT_CASCADE_DEPTH = [] as const satisfies readonly TriggerType[];

/** The triggers a buddy rule may watch. */
export const BUDDY_OFFERED_TRIGGERS: readonly TriggerType[] = [...CHAT_TRIGGER_TYPES, ...DOMAIN_TRIGGER_TYPES].filter(
  (type) => !(TRIGGERS_WITHOUT_CASCADE_DEPTH as readonly TriggerType[]).includes(type),
);

/** One proposed rule. Its zone comes from the approving browser, and its origin from the approval path, so neither is
 *  the buddy's to write. THREE MODES, one per thing a rule file can ask for:
 *
 *   • `create` — a full new rule, the shape every file written before modes existed already had (an absent `mode`
 *     reads as `create`, so no stored proposal file needs a migration);
 *   • `edit` — replace an existing rule's editable fields. It names the row and its FINGERPRINT, the same
 *     stable projection the editor's autosave keeps, so the door refuses a row that changed after it was read;
 *   • `preset` — mint one of the shipped RULE PRESETS through its own verb, which derives the scope and keeps the
 *     mint lineage. Bare "preset" in this app means a generation preset, so every string here says "rule". */
const offeredRuleTrigger = (rule: { readonly trigger: { readonly type: TriggerType } }): boolean => BUDDY_OFFERED_TRIGGERS.includes(rule.trigger.type);

const buddyRuleCreateProposalSchema = automationRuleEditableSchema
  .extend({ mode: z.literal("create").default("create"), chatId: typeIdSchema(ID_PREFIX.chat).nullable() })
  .refine(offeredRuleTrigger, { error: "the familiar is not offered this trigger", path: ["trigger"] });

const buddyRuleEditProposalSchema = z
  .strictObject({
    mode: z.literal("edit"),
    ruleId: typeIdSchema(ID_PREFIX.automationRule),
    /** {@link automationRuleFingerprint} of the row this edit was written against. */
    fingerprint: z.string().min(1),
    chatId: typeIdSchema(ID_PREFIX.chat).nullable(),
    ...automationRuleEditableSchema.shape,
  })
  .refine(offeredRuleTrigger, { error: "the familiar is not offered this trigger", path: ["trigger"] });

const buddyRulePresetProposalSchema = z.strictObject({
  mode: z.literal("preset"),
  presetId: rulePresetIdSchema,
  /** NULL for a library-wide rule preset; the mint refuses a chat that disagrees with the preset's own scope. */
  chatId: typeIdSchema(ID_PREFIX.chat).nullable(),
  knobs: rulePresetKnobValuesSchema.optional(),
});

/** Every mode a rule proposal file may name. `delete` is not one: deleting a rule stays the user's own act in the
 *  editor, so the buddy can propose creating, tuning or minting, never removal. */
const BUDDY_RULE_PROPOSAL_MODES = ["create", "edit", "preset"] as const;
type BuddyRuleProposalMode = (typeof BUDDY_RULE_PROPOSAL_MODES)[number];

/** One mode's file schema, `tsc`-exhaustive over {@link BUDDY_RULE_PROPOSAL_MODES}: a mode without a schema fails `tsc`.
 *  The widened map keys the raw string a stored file may carry, so an unknown mode is refused by name. */
const RULE_PROPOSAL_MODE_SCHEMAS = {
  create: buddyRuleCreateProposalSchema,
  edit: buddyRuleEditProposalSchema,
  preset: buddyRulePresetProposalSchema,
} as const satisfies Record<BuddyRuleProposalMode, z.ZodType<BuddyRuleProposal>>;

const BUDDY_RULE_PROPOSAL_MODE_SCHEMAS: Readonly<Record<string, z.ZodType<BuddyRuleProposal>>> = RULE_PROPOSAL_MODE_SCHEMAS;

/** One rule proposal file, in whichever mode it names. The union is the TYPE; {@link parseBuddyRuleProposal} is the
 *  parse, because a stored file with no `mode` is a `create` and a discriminated union cannot default its key. */
const buddyRuleProposalSchema = z.union([buddyRuleCreateProposalSchema, buddyRuleEditProposalSchema, buddyRulePresetProposalSchema]);
export type BuddyRuleProposal = z.output<typeof buddyRuleProposalSchema>;
type BuddyRuleCreateProposal = z.output<typeof buddyRuleCreateProposalSchema>;
type BuddyRuleEditProposal = z.output<typeof buddyRuleEditProposalSchema>;
type BuddyRulePresetProposal = z.output<typeof buddyRulePresetProposalSchema>;

/** One rule a rule preset will mint, as its own verb plans it. The card shows the set; the approval mints it. */
interface BuddyRulePresetPreviewRule {
  readonly name: string;
  readonly description: string;
  readonly trigger: AutomationTrigger;
  readonly predicateCel: string | null;
  readonly actions: readonly AutomationAction[];
  readonly cooldownSeconds: number;
  readonly maxFiresPerHour: number;
}

const buddyRulePresetPreviewRuleSchema = z.strictObject({
  name: z.string(),
  description: z.string(),
  trigger: automationTriggerViewSchema,
  predicateCel: z.string().nullable(),
  actions: z.array(automationActionViewSchema).readonly(),
  cooldownSeconds: z.number(),
  maxFiresPerHour: z.number(),
}) satisfies z.ZodType<BuddyRulePresetPreviewRule>;

/** A rule preset proposal's card view. The common card fields are the preset's own words and its first planned
 *  rule's trigger/arms; `rules` carries the WHOLE planned set, which is what the approval mints. */
interface BuddyRulePresetProposalView extends BuddyRulePresetProposal {
  readonly name: string;
  readonly description: string;
  readonly trigger: AutomationTrigger;
  readonly actions: readonly AutomationAction[];
  readonly rules: readonly BuddyRulePresetPreviewRule[];
}

const buddyRulePresetProposalViewSchema = z.strictObject({
  mode: z.literal("preset"),
  presetId: rulePresetIdSchema,
  chatId: typeIdSchema(ID_PREFIX.chat).nullable(),
  knobs: rulePresetKnobValuesSchema.optional(),
  name: z.string(),
  description: z.string(),
  trigger: automationTriggerViewSchema,
  actions: z.array(automationActionViewSchema).readonly(),
  rules: z.array(buddyRulePresetPreviewRuleSchema).readonly(),
}) satisfies z.ZodType<BuddyRulePresetProposalView>;

/** What the approval card shows for a rule proposal. Every mode carries the fields the card renders — the scope, the
 *  name and description, the trigger and the arms — so the one card renders all three without knowing the mode. */
export type BuddyRuleProposalView = BuddyRuleCreateProposal | BuddyRuleEditProposal | BuddyRulePresetProposalView;

export const buddyRuleProposalViewSchema: z.ZodType<BuddyRuleProposalView> = z.union([
  buddyRuleCreateProposalSchema,
  buddyRuleEditProposalSchema,
  buddyRulePresetProposalViewSchema,
]);

/** Every field a rule proposal may carry. The editable half is DERIVED from `automationRuleEditableSchema`, so a
 *  field added there is described without a second spelling. */
const RULE_PROPOSAL_FIELD_SCHEMAS = {
  ...automationRuleEditableSchema.shape,
  mode: z.enum(BUDDY_RULE_PROPOSAL_MODES),
  chatId: typeIdSchema(ID_PREFIX.chat).nullable(),
  ruleId: typeIdSchema(ID_PREFIX.automationRule),
  fingerprint: z.string(),
  presetId: rulePresetIdSchema,
  knobs: rulePresetKnobValuesSchema,
};

export type BuddyRuleProposalField = keyof typeof RULE_PROPOSAL_FIELD_SCHEMAS;

/** One proposal field's schema, for `describe_rule`'s per-field answer, looked up by the name the model sends. */
export const buddyRuleProposalFieldSchemas: Readonly<Record<string, z.ZodType>> = RULE_PROPOSAL_FIELD_SCHEMAS;

/** One line per proposal field, in the host's words: `describe_rule`'s index, and the reason a field cannot reach the
 *  proposal shape without saying what it is for. `satisfies` fails `tsc` when a field is added without its line. */
export const BUDDY_RULE_PROPOSAL_FIELD_TEACHING = {
  name: "the rule's name, 1..120 characters",
  description: "one line on what the rule is for, or null",
  trigger: 'what starts the rule: a bus and a type, carrying that trigger\'s own fields; ask for field "trigger" to see every trigger',
  predicateCel: 'a CEL condition over the event and the room, or null; ask for field "predicateCel" for the roots',
  actions: "1..8 actions, each naming its type and that type's arguments; ask for field \"actions\" for every arm's arguments",
  matchAutomationEvents: "whether the rule's own actions may trigger it again (default false)",
  cooldownSeconds: "the minimum seconds between fires (default 0)",
  maxFiresPerHour: "the most fires in any hour (default 30, at most 240)",
  mode: '"create" for a new rule (an absent mode means create), "edit" to tune an existing rule, "preset" to mint a shipped rule preset; there is no delete',
  chatId: "the chat the rule watches, or null for the library-wide lane",
  ruleId: "the row an edit names, as find_rules lists it",
  fingerprint: "the row's fingerprint as you read it; a row that moved since is refused stale",
  presetId: "the rule preset to mint, as list_rule_presets lists it",
  knobs: "a rule preset's overrides, keyed by the knobKeys list_rule_presets gives",
} as const satisfies Record<BuddyRuleProposalField, string>;

/** The field index `describe_rule` answers when no field is named. */
export const buddyRuleProposalFields = (): readonly { readonly field: string; readonly meaning: string }[] =>
  Object.entries(BUDDY_RULE_PROPOSAL_FIELD_TEACHING).map(([field, meaning]) => ({ field, meaning }));

/** The mode a rule proposal file names: an absent one is a `create`; a non-string one is no mode at all. */
function ruleProposalModeOf(json: unknown): string | null {
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    return null;
  }
  const mode: unknown = Reflect.get(json, "mode");
  if (mode === undefined) {
    return "create";
  }
  return typeof mode === "string" ? mode : null;
}

/** Parse a rule proposal file by its own mode, so a `delete` (or any other unknown mode) is refused BY NAME with the
 *  one sentence that says where deletion lives, rather than as an opaque three-branch union mismatch. */
function parseBuddyRuleProposal(path: string, json: unknown): BuddyProposalFileParse<BuddyRuleProposal> {
  const mode = ruleProposalModeOf(json);
  const schema: z.ZodType<BuddyRuleProposal> | undefined = mode === null ? undefined : BUDDY_RULE_PROPOSAL_MODE_SCHEMAS[mode];
  if (schema === undefined) {
    const named = mode === null ? "no mode" : `mode ${JSON.stringify(mode)}`;
    return {
      ok: false,
      issues: [`${path}: a rule proposal can create, tune or mint one rule preset — ${named} is none of them; deleting a rule is your own act in the editor`],
    };
  }
  const parsed = schema.safeParse(json);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, issues: zodIssues(path, parsed.error) };
}

/**
 * The user settings a buddy may propose, by section. Left out on purpose (the security note names each class): the
 * buddy's own caps, grants, role binding and switch, which are not user settings at all; `seeds` (persona, preset and
 * role pointers); `notifications` (the delivery of the buddy's own kinds); `profile` (what other people see);
 * `memory` and `databank` (what the app keeps and reads about the user); `workloads` (background spend); `prose`
 * (prompt text in every chat); `persona` and `onboarding`; `appearance` (asset pointers); and in `chat`,
 * `runCardScripts` (a script consent), `autoContinueRounds` and `autoSwipe` (spend), `tempChatTtlHours` (deletes
 * chats), `attachmentQuality` and `customStoppingStrings`.
 */
const BUDDY_SETTINGS_ALLOWLIST = {
  chat: [
    "enterSends",
    "emptyEnterReplies",
    "smoothStreamCps",
    "streamScrollMode",
    "reasoningAutoCollapse",
    "offerChoices",
    "charactersCanReact",
    "reactionsEnabled",
  ],
  worldInfo: ["scanDepth", "tokenBudget"],
  theme: ["selectedThemeId"],
} as const satisfies { readonly [S in UserSettingsSection]?: readonly (keyof UserSettings[S] & string)[] };

/** A section the buddy may propose a change in. */
export type BuddySettingsSection = keyof typeof BUDDY_SETTINGS_ALLOWLIST;

/** One proposed setting change: a section, a key in it and the value it would hold. */
const settingChangeSchema = z.strictObject({ section: z.string(), key: z.string(), value: z.json() });
const settingsProposalSchema = z.strictObject({ changes: z.array(settingChangeSchema).min(1) });

/** An allowlisted setting change, checked against the setting's own schema. */
export interface BuddySettingChange {
  readonly section: BuddySettingsSection;
  readonly key: string;
  readonly value: z.core.util.JSONType;
}

const isAllowedSection = (section: string): section is BuddySettingsSection => Object.hasOwn(BUDDY_SETTINGS_ALLOWLIST, section);

/** A section the buddy may propose a change in, as a wire field. */
export const buddySettingsSectionSchema = z.custom<BuddySettingsSection>((value) => typeof value === "string" && isAllowedSection(value));

// A section's object schema under the default and catch wrappers the settings blob gives it.
function objectOf(schema: z.ZodType): z.ZodObject | undefined {
  if (schema instanceof z.ZodObject) {
    return schema;
  }
  const inner: unknown = Reflect.get(schema.def, "innerType");
  return inner instanceof z.ZodType ? objectOf(inner) : undefined;
}

/** The stored field schema of a user setting, under its default and catch wrappers, or `undefined` for a key the
 *  section does not hold. */
function userSettingFieldSchema(section: UserSettingsSection, key: string): z.ZodType | undefined {
  const field: unknown = objectOf(userSettingsSchema.shape[section])?.shape[key];
  return field instanceof z.ZodType ? field : undefined;
}

/** One user setting as the buddy's reference lists it: where it lives, its stored schema, and whether the buddy may
 *  propose it. */
export interface BuddySettingReference {
  readonly section: UserSettingsSection;
  readonly key: string;
  readonly schema: z.ZodType;
  readonly proposable: boolean;
}

/** Every user setting: each section of {@link USER_SETTINGS_SECTIONS}, each key from that section's schema, so the reference holds no list of its own. */
export function buddySettingsReference(): readonly BuddySettingReference[] {
  return USER_SETTINGS_SECTIONS.flatMap((section) =>
    Object.entries(objectOf(userSettingsSchema.shape[section])?.shape ?? {}).flatMap(([key, schema]): BuddySettingReference[] =>
      schema instanceof z.ZodType ? [{ section, key, schema, proposable: isBuddyProposableSetting(section, key) }] : [],
    ),
  );
}

/** Who a refusal names as the one that may not propose a setting. */
export const BUDDY_REFUSAL_SUBJECT = "the familiar";

/** Whether the buddy may propose `section.key`. */
const isBuddyProposableSetting = (section: string, key: string): boolean =>
  isAllowedSection(section) && (BUDDY_SETTINGS_ALLOWLIST[section] as readonly string[]).includes(key);

/** Why a proposed change is refused, or `null` when it is admitted. */
function buddySettingRefusal(change: z.output<typeof settingChangeSchema>): string | null {
  const name = `${change.section}.${change.key}`;
  const schema =
    isAllowedSection(change.section) && isBuddyProposableSetting(change.section, change.key) ? userSettingFieldSchema(change.section, change.key) : undefined;
  if (schema === undefined) {
    return `${BUDDY_REFUSAL_SUBJECT} may not propose ${name}`;
  }
  const parsed = schema.safeParse(change.value);
  return parsed.success && JSON.stringify(parsed.data) === JSON.stringify(change.value) ? null : `${name} cannot hold ${JSON.stringify(change.value)}`;
}

const zodIssues = (path: string, error: z.ZodError): string[] => error.issues.map((issue) => `${path}: ${issue.path.join(".") || "(file)"}: ${issue.message}`);

/** One file's parse: its item value, or every issue it carries. */
type BuddyProposalFileParse<V> = { readonly ok: true; readonly value: V } | { readonly ok: false; readonly issues: readonly string[] };

function parseSettingsFile(path: string, json: unknown): BuddyProposalFileParse<readonly BuddySettingChange[]> {
  const parsed = settingsProposalSchema.safeParse(json);
  if (!parsed.success) {
    return { ok: false, issues: zodIssues(path, parsed.error) };
  }
  const changes: BuddySettingChange[] = [];
  const issues: string[] = [];
  for (const change of parsed.data.changes) {
    const refusal = buddySettingRefusal(change);
    if (refusal === null && isAllowedSection(change.section)) {
      changes.push({ section: change.section, key: change.key, value: change.value });
    } else {
      issues.push(`${path}: ${refusal ?? ""}`);
    }
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, value: changes };
}

/** The one instance settings proposal file of a session. */
export const BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH = "proposals/instance-settings.json";

/** The global actions the human a buddy acts for holds, asked of the authorization kernel at each parse. A kind that
 *  follows the human's role reads it, so the same file parses differently for a user, an admin and the owner. */
export type BuddyHumanReach = ReadonlySet<GlobalAction>;

type AppSettingsKey = keyof AppSettings;

/**
 * The app settings a buddy never proposes, for any role, by class. Sessions, credentials and connection secrets, and
 * plugin distribution hold no app setting: they are other doors, and this kind writes only through `updateAppSettings`.
 */
const BUDDY_INSTANCE_SETTINGS_EXCLUDED = [
  { name: "accounts and roles", fields: ["localMultiUser"], reason: "it decides who may hold an account: more human accounts in local mode" },
  {
    name: "sign-in and SSO",
    fields: ["discreetLogin", "rateLimits"],
    reason: "it shapes the login screen and the login-attempt caps that slow a password guess",
  },
  {
    name: "the private-endpoint allowlist",
    fields: ["privateEndpointAllowlist"],
    reason: "it is the SSRF guard's input: the private hosts a connection may dial",
  },
  {
    name: "certificates and share",
    fields: ["ipCertificate"],
    reason: "it is the box's public certificate, which only the share verbs write, after their own checks",
  },
  {
    name: "character trust",
    fields: ["defaultHtmlStep", "forbidExternalMedia"],
    reason: "it is every account's consent to card scripts and internet media, as chat.runCardScripts is one user's",
  },
  { name: BUDDY_REFUSAL_SUBJECT, fields: ["buddyEnabled"], reason: "it is the instance switch that turns every familiar off" },
  { name: "observability", fields: ["logLevel"], reason: "a debug or trace level can write message and prompt content to the log sink" },
] as const satisfies readonly { readonly name: string; readonly fields: readonly AppSettingsKey[]; readonly reason: string }[];

const OWNER_GATED_FIELDS: readonly string[] = APP_SETTINGS_OWNER_GATED_FIELDS;

// The admin-gated rows of one catalog group that write one app setting, each with the role it asks: its group's or
// section's gate, and the owner's for a governance field.
function gatedAppKeys(group: keyof typeof CONFIG_CATALOG): readonly (readonly [AppSettingsKey, GlobalAction])[] {
  const sections: CatalogGroup = CONFIG_CATALOG[group];
  return Object.entries(sections).flatMap(([sectionId, section]) => {
    const action = catalogRequiredAction(group, sectionId);
    if (action === null) {
      return [];
    }
    return Object.values(section.settings ?? {}).flatMap((leaf) =>
      leaf.appKey === undefined ? [] : [[leaf.appKey, OWNER_GATED_FIELDS.includes(leaf.appKey) ? "owner" : action] as const],
    );
  });
}

// Every app setting an admin-gated catalog row writes, with the role it asks. The catalog is the one list.
const CATALOG_APP_KEYS: ReadonlyMap<string, GlobalAction> = new Map(
  (Object.keys(CONFIG_CATALOG) as (keyof typeof CONFIG_CATALOG)[]).flatMap((group) => gatedAppKeys(group)),
);

const isAppSettingsKey = (key: string): key is AppSettingsKey => Object.hasOwn(appSettingsSchema.shape, key);

const excludedClassOf = (key: string): (typeof BUDDY_INSTANCE_SETTINGS_EXCLUDED)[number] | undefined =>
  BUDDY_INSTANCE_SETTINGS_EXCLUDED.find((row) => (row.fields as readonly string[]).includes(key));

// The app settings a human with `reach` may have the buddy propose, for a refusal to name.
const proposableAppKeys = (reach: BuddyHumanReach): readonly string[] =>
  [...CATALOG_APP_KEYS].flatMap(([key, action]) => (reach.has(action) && excludedClassOf(key) === undefined ? [key] : []));

// Why the buddy may not propose `key` = `value` for a human with `reach`, or `null`. The owner gate reads the governance
// tuple before the allowlist does, so a wrong allowlist still cannot hand an admin an owner's field.
function instanceSettingRefusal(key: string, value: z.core.util.JSONType, reach: BuddyHumanReach): string | null {
  if (!isAppSettingsKey(key)) {
    return `${key} is not an instance setting`;
  }
  if (OWNER_GATED_FIELDS.includes(key) && !reach.has("owner")) {
    return `${key} is the instance owner's to change`;
  }
  const excluded = excludedClassOf(key);
  if (excluded !== undefined) {
    return `${BUDDY_REFUSAL_SUBJECT} never proposes ${key}: ${excluded.name}`;
  }
  const action = CATALOG_APP_KEYS.get(key);
  if (action === undefined || !reach.has(action)) {
    return `${BUDDY_REFUSAL_SUBJECT} may not propose ${key}; it may propose ${proposableAppKeys(reach).join(", ")}`;
  }
  const parsed = appSettingsSchema.shape[key].safeParse(value);
  return parsed.success && JSON.stringify(parsed.data) === JSON.stringify(value) ? null : `${key} cannot hold ${JSON.stringify(value)}`;
}

/** One proposed instance setting change: an app setting and the value it would hold; `null` clears the override. */
export interface BuddyInstanceSettingChange {
  readonly key: AppSettingsKey;
  readonly value: z.core.util.JSONType;
}

const instanceSettingsProposalSchema = z.strictObject({ changes: z.array(z.strictObject({ key: z.string(), value: z.json() })).min(1) });

function parseInstanceSettingsFile(path: string, json: unknown, reach: BuddyHumanReach): BuddyProposalFileParse<readonly BuddyInstanceSettingChange[]> {
  if (!reach.has("admin")) {
    return { ok: false, issues: [`${path}: instance settings are an admin's to change, and your user is not an admin`] };
  }
  const parsed = instanceSettingsProposalSchema.safeParse(json);
  if (!parsed.success) {
    return { ok: false, issues: zodIssues(path, parsed.error) };
  }
  const changes: BuddyInstanceSettingChange[] = [];
  const issues: string[] = [];
  for (const change of parsed.data.changes) {
    // One change per setting, so the card the user approves shows the value that applies.
    const refusal = changes.some((kept) => kept.key === change.key) ? `${change.key} is named twice` : instanceSettingRefusal(change.key, change.value, reach);
    if (refusal === null && isAppSettingsKey(change.key)) {
      changes.push({ key: change.key, value: change.value });
    } else {
      issues.push(`${path}: ${refusal ?? ""}`);
    }
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, value: changes };
}

function parseConnectionFile(path: string, json: unknown): BuddyProposalFileParse<ConnectionDraft> {
  const parsed = connectionDraftSchema.safeParse(json);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, issues: zodIssues(path, parsed.error) };
}

/** Every kind of file a buddy may propose. Append a kind here, then give it its rows. */
export const BUDDY_PROPOSAL_KINDS = ["rule", "settings", "connection", "instanceSettings"] as const;
export type BuddyProposalKind = (typeof BUDDY_PROPOSAL_KINDS)[number];

/** Each kind's item value. */
export interface BuddyProposalValues {
  readonly rule: BuddyRuleProposal;
  readonly settings: readonly BuddySettingChange[];
  readonly connection: ConnectionDraft;
  readonly instanceSettings: readonly BuddyInstanceSettingChange[];
}

/** One admitted proposal file of kind `K`. */
export interface BuddyProposalItemOf<K extends BuddyProposalKind> {
  readonly kind: K;
  readonly path: string;
  readonly value: BuddyProposalValues[K];
}

/** One admitted proposal file. */
export type BuddyProposalItem = { readonly [K in BuddyProposalKind]: BuddyProposalItemOf<K> }[BuddyProposalKind];

/** One kind's row: the paths it owns, the agent action its files need at `check` and at approval, its parse of a
 *  file's JSON into an item for a human with `reach`, and at most how many items one session may hold. */
interface BuddyProposalKindDef<K extends BuddyProposalKind> {
  readonly action: AgentAction;
  readonly matches: (path: string) => boolean;
  readonly parse: (path: string, json: unknown, reach: BuddyHumanReach) => BuddyProposalFileParse<BuddyProposalItemOf<K>>;
  readonly max?: number;
}

const admitted = <K extends BuddyProposalKind>(
  kind: K,
  path: string,
  parsed: BuddyProposalFileParse<BuddyProposalValues[K]>,
): BuddyProposalFileParse<BuddyProposalItemOf<K>> => (parsed.ok ? { ok: true, value: { kind, path, value: parsed.value } } : parsed);

/** The rows `check`, the approval screen and the apply path read. */
export const BUDDY_PROPOSAL_DEFS: { readonly [K in BuddyProposalKind]: BuddyProposalKindDef<K> } = {
  rule: {
    action: "propose",
    matches: (path) => isProposalFileIn(BUDDY_RULE_PROPOSALS_DIR, path),
    parse: (path, json) => admitted("rule", path, parseBuddyRuleProposal(path, json)),
    max: BUDDY_RULE_PROPOSALS_MAX,
  },
  settings: {
    action: "settings",
    matches: (path) => path === BUDDY_SETTINGS_PROPOSAL_PATH,
    parse: (path, json) => admitted("settings", path, parseSettingsFile(path, json)),
  },
  connection: {
    action: "propose",
    matches: (path) => isProposalFileIn(BUDDY_CONNECTION_PROPOSALS_DIR, path),
    parse: (path, json) => admitted("connection", path, parseConnectionFile(path, json)),
    max: BUDDY_CONNECTION_PROPOSALS_MAX,
  },
  instanceSettings: {
    action: "settings",
    matches: (path) => path === BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH,
    parse: (path, json, reach) => admitted("instanceSettings", path, parseInstanceSettingsFile(path, json, reach)),
  },
};

/** The kind that owns a session path, or `undefined` for a path no kind owns. */
export const buddyProposalKindOf = (path: string): BuddyProposalKind | undefined =>
  BUDDY_PROPOSAL_KINDS.find((kind) => BUDDY_PROPOSAL_DEFS[kind].matches(path));

/** Whether a session path is a proposal file. */
export const isBuddyProposalPath = (path: string): boolean => buddyProposalKindOf(path) !== undefined;

/** A session's proposals: every admitted file as an item, and every issue named by file. */
export interface BuddyProposals {
  readonly items: readonly BuddyProposalItem[];
  readonly issues: readonly string[];
}

function parseJsonText(text: string): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { ok: false };
    }
    throw error;
  }
}

/** Parse every proposal file in `texts` (path to UTF-8 text) for a human with `reach`; other paths are ignored. A kind
 *  past its `max` keeps its first files in path order and names the cap. */
export function parseBuddyProposals(texts: ReadonlyMap<string, string>, reach: BuddyHumanReach): BuddyProposals {
  const items: BuddyProposalItem[] = [];
  const issues: string[] = [];
  const counts = new Map<BuddyProposalKind, number>();
  for (const [path, text] of [...texts].toSorted(([a], [b]) => a.localeCompare(b))) {
    const kind = buddyProposalKindOf(path);
    if (kind === undefined) {
      continue;
    }
    const json = parseJsonText(text);
    if (!json.ok) {
      issues.push(`${path}: not valid JSON`);
      continue;
    }
    const parsed = BUDDY_PROPOSAL_DEFS[kind].parse(path, json.value, reach);
    if (!parsed.ok) {
      issues.push(...parsed.issues);
      continue;
    }
    const count = (counts.get(kind) ?? 0) + 1;
    counts.set(kind, count);
    const max = BUDDY_PROPOSAL_DEFS[kind].max;
    if (max !== undefined && count > max) {
      if (count === max + 1) {
        issues.push(`${kind}: at most ${String(max)} per session`);
      }
      continue;
    }
    items.push(parsed.value);
  }
  return { items, issues };
}

/** The temperament the hatch form offers. It seeds the starting stats and never changes. */
export const BUDDY_TEMPERAMENTS = ["steady", "curious", "warm", "playful", "studious"] as const;
export type BuddyTemperament = (typeof BUDDY_TEMPERAMENTS)[number];

/** The temperament a hatch with no choice takes. */
export const BUDDY_TEMPERAMENT_DEFAULT: BuddyTemperament = "steady";

/** The stats a buddy grows by what it and its user do together. */
export const BUDDY_STATS = ["lore", "wit", "warmth", "mischief", "focus"] as const;
export type BuddyStat = (typeof BUDDY_STATS)[number];
export type BuddyStats = Readonly<Record<BuddyStat, number>>;

/** A stat never grows past this. */
export const BUDDY_STAT_MAX = 100;

/** The Den room each stat furnishes. */
export const BUDDY_STAT_ROOM = {
  lore: "library",
  wit: "stage",
  warmth: "garden",
  mischief: "playroom",
  focus: "studio",
} as const satisfies Record<BuddyStat, BuddyDenRoom>;

/** The room a familiar's stats furnish: its strongest stat's, or `hearth` when two or more share the top. The stats are
 *  host records, so the room is never model output. */
export function buddyDenRoomOf(stats: BuddyStats): BuddyDenRoom {
  const top = Math.max(...BUDDY_STATS.map((stat) => stats[stat]));
  const leaders = BUDDY_STATS.filter((stat) => stats[stat] === top);
  const [only] = leaders;
  return leaders.length === 1 && only !== undefined ? BUDDY_STAT_ROOM[only] : "hearth";
}

/** The longest name the hatch form takes. */
export const BUDDY_NAME_MAX = 40;

/** The longest personality line a buddy's soul carries. */
export const BUDDY_PERSONALITY_MAX = 300;

/** The buddy's structured ask (D363, D370): the call holds its turn until the user answers, and the host and the Den
 *  read the ask from the call's arguments, never from prose; the answer is the call's own result. */
export const BUDDY_ASK_TOOL = "ask_user";
/** The tools the buddy is offered, in offer order (D363): the workspace tools and the structured ask. A client that
 *  reads a stored tool entry names its categories from this tuple, so a new tool must be placed here and in every
 *  `Record` keyed by it. */
export const BUDDY_TOOL_NAMES = ["bash", "write", "edit", BUDDY_ASK_TOOL] as const;
export type BuddyToolName = (typeof BUDDY_TOOL_NAMES)[number];
/** The chat tool that drafts an instance settings change. Only an admin's buddy is offered it. */
export const BUDDY_INSTANCE_SETTINGS_TOOL = "draft_instance_settings";
/** The chat tool that points the user at a place in Settings. Its answer is a link the Den draws as a card that opens it. */
export const BUDDY_LINK_SETTING_TOOL = "link_setting";

/** What `link_setting` answers: the address the card opens and the name it shows. The call's result is this as JSON.
 *  The Den reads it back from the stored transcript, so an unknown key is dropped, never a reason to lose the card. */
export const buddyLinkedSettingSchema = z
  .object({
    link: z.object({ group: z.string(), sub: z.string(), setting: z.string().optional() }).strip(),
    label: z.string(),
  })
  .strip();

/** What the `bash` tool answers: the exit code and what the run printed. The call's result is this as JSON. */
export const buddyBashResultSchema = z.strictObject({ exitCode: z.number(), stdout: z.string(), stderr: z.string() });

/** How many answer choices an ask may offer, when it offers any. */
export const BUDDY_ASK_CHOICES = { min: 2, max: 4 } as const;
/** The longest label one answer choice carries: a tap sends it as the user's reply. */
export const BUDDY_ASK_CHOICE_MAX = 80;

const askChoiceSchema = z.strictObject({
  label: z
    .string()
    .trim()
    .min(1)
    .max(BUDDY_ASK_CHOICE_MAX)
    .describe(
      `The answer in a few words, at most ${String(BUDDY_ASK_CHOICE_MAX)} characters, as the user would say it; choosing it sends these words as their reply.`,
    ),
  recommended: z.boolean().optional().describe("True on the choice you recommend, which goes first. At most one choice is recommended."),
});

/** The ask's arguments: the model authors them, so each field carries the description it is offered with. The bounds a
 *  JSON schema can state reach the model; the rest (one recommendation at most, no repeated label) is checked here and
 *  refused by the field's name, so the model can correct the call. */
export const buddyAskArgumentsSchema = z
  .strictObject({
    question: z.string().min(1).describe("Your question to the user, in one sentence."),
    choices: z
      .array(askChoiceSchema)
      .min(BUDDY_ASK_CHOICES.min)
      .max(BUDDY_ASK_CHOICES.max)
      .optional()
      .describe(
        `${String(BUDDY_ASK_CHOICES.min)} to ${String(BUDDY_ASK_CHOICES.max)} answers the user can pick with one tap, each one excluding the others. A choice holds only a label and, on one choice, recommended. Add no "Other" choice: the user can always type their own reply.`,
      ),
  })
  .superRefine((args, check) => {
    const choices = args.choices ?? [];
    if (choices.filter((choice) => choice.recommended === true).length > 1) {
      check.addIssue({ code: "custom", path: ["choices"], message: "mark at most one choice recommended" });
    }
    if (new Set(choices.map((choice) => choice.label)).size < choices.length) {
      check.addIssue({ code: "custom", path: ["choices"], message: "each choice needs a label of its own" });
    }
  });

/** The poses a pet shows. Each pack maps every pose onto one of its own animations. `sleeping` is the pose the idle
 *  timer puts the pet in; no mood shows it. `eating` and `running` play only while the Den answers a treat or play, and
 *  the facing poses only while the pet wanders its room: a pack with no side-facing rows holds its nearest. */
export const BUDDY_POSES = [
  "idle",
  "working",
  "thinking",
  "cheering",
  "proud",
  "hurt",
  "sulking",
  "sleeping",
  "eating",
  "running",
  "walking-left",
  "walking-right",
  "running-left",
  "running-right",
  "sitting-left",
  "sitting-right",
] as const;
export type BuddyPose = (typeof BUDDY_POSES)[number];

/** The moods a host event can set. `content` is where every mood settles. */
export const BUDDY_MOODS = ["content", "working", "curious", "excited", "playful", "proud", "queasy", "grumpy", "anxious"] as const;
export type BuddyMood = (typeof BUDDY_MOODS)[number];

/** Each mood's priority (a lower one waits out a higher one's hold) and the pose it shows. */
export const BUDDY_MOOD_DEFS = {
  content: { priority: 1, pose: "idle" },
  working: { priority: 2, pose: "working" },
  curious: { priority: 2, pose: "thinking" },
  grumpy: { priority: 2, pose: "sulking" },
  excited: { priority: 3, pose: "cheering" },
  playful: { priority: 3, pose: "cheering" },
  proud: { priority: 4, pose: "proud" },
  queasy: { priority: 4, pose: "hurt" },
  anxious: { priority: 5, pose: "hurt" },
} as const satisfies Record<BuddyMood, { readonly priority: number; readonly pose: BuddyPose }>;

/** A made-your-own sheet follows the `codex-pet-v1` atlas contract: one row per state, in this order. */
export const BUDDY_OWN_SHEET_ROWS = [
  "idle",
  "running-right",
  "running-left",
  "waving",
  "jumping",
  "failed",
  "waiting",
  "running",
  "review",
  "sleeping",
  "eating",
  "sitting",
] as const;
export type BuddyOwnSheetRow = (typeof BUDDY_OWN_SHEET_ROWS)[number];

/** The `codex-pet-v1` grid a made-your-own sheet is drawn to. */
export const BUDDY_OWN_SHEET_GRID = { columns: 8, rows: BUDDY_OWN_SHEET_ROWS.length, cellWidth: 192, cellHeight: 208 } as const;

const ownSheetStateSchema = z
  .strictObject({ ["durations_ms"]: z.array(z.int().positive()).min(1).readonly(), anchor: z.enum(["baseline", "source"]) })
  .transform(({ durations_ms: durationsMs, anchor }) => ({ durationsMs, anchor }));

/** Each row of a made-your-own sheet: each frame's time, so its frame count, and whether its frames stand on the ground
 *  (`baseline`) or keep their height above it (`source`, a jump). The data is `own-sheet-states.json`, parsed at import. */
export const BUDDY_OWN_SHEET_STATES: Readonly<Record<BuddyOwnSheetRow, z.output<typeof ownSheetStateSchema>>> = z
  .strictObject(Object.fromEntries(BUDDY_OWN_SHEET_ROWS.map((row) => [row, ownSheetStateSchema])) as Record<BuddyOwnSheetRow, typeof ownSheetStateSchema>)
  .parse(ownSheetStatesData);

/** The atlas a made-your-own sheet is packed to and played with. */
export const BUDDY_OWN_SHEET_ATLAS = parseSpriteAtlas({
  contract: "codex-pet-v1",
  cell: { width: BUDDY_OWN_SHEET_GRID.cellWidth, height: BUDDY_OWN_SHEET_GRID.cellHeight },
  columns: BUDDY_OWN_SHEET_GRID.columns,
  rows: BUDDY_OWN_SHEET_GRID.rows,
  width: BUDDY_OWN_SHEET_GRID.cellWidth * BUDDY_OWN_SHEET_GRID.columns,
  height: BUDDY_OWN_SHEET_GRID.cellHeight * BUDDY_OWN_SHEET_GRID.rows,
  states: BUDDY_OWN_SHEET_ROWS.map((name, row) => ({
    name,
    row,
    frames: BUDDY_OWN_SHEET_STATES[name].durationsMs.length,
    ["durations_ms"]: BUDDY_OWN_SHEET_STATES[name].durationsMs,
  })),
});

/** Each pose's row on a made-your-own sheet. The sheet has one front-facing sitting row, so both sitting poses play it. */
export const BUDDY_OWN_SHEET_POSES = {
  idle: "idle",
  working: "running",
  thinking: "waiting",
  cheering: "jumping",
  proud: "waving",
  hurt: "failed",
  sulking: "review",
  sleeping: "sleeping",
  eating: "eating",
  running: "running",
  "walking-left": "running-left",
  "walking-right": "running-right",
  "running-left": "running-left",
  "running-right": "running-right",
  "sitting-left": "sitting",
  "sitting-right": "sitting",
} as const satisfies Record<BuddyPose, BuddyOwnSheetRow>;

/** Reaction lines a pet pack adds to the host pools per event, said in its creatures' manner; an empty pool adds none. */
export type BuddyPackLines = Readonly<Record<BuddyEvent, readonly string[]>>;

const NO_PACK_LINES: BuddyPackLines = {
  talk: [],
  fed: [],
  "fed-favourite": [],
  played: [],
  "build-started": [],
  landed: [],
  failed: [],
  "limit-warning": [],
  capped: [],
  "plugin-approved": [],
  "memory-kept": [],
};

interface PetPack {
  /** The SPDX id of the license the pack ships under; only a license that allows redistribution is bundled. */
  readonly license: "CC0-1.0";
  readonly creatures: Readonly<Record<string, unknown>>;
  readonly lines?: BuddyPackLines;
}

/** One animal of the Cozy Pixel Animals pack: its sheet, bound to the pose table, plus what a picker shows. */
interface CozyCreature {
  readonly name: string;
  /** One of the pack's `categories`. */
  readonly category: string;
  /** The icon image's URL: the animal's idle frame facing down. */
  readonly icon: string;
  /** The side of one square frame in the sheet, in pixels. */
  readonly frame: number;
  /** The empty rows above the animal's idle art facing down, in the frame's pixels: where its head starts. */
  readonly headroom: number;
  readonly sprite: SpritePack<BuddyPose>;
}

interface CozyPack extends PetPack {
  /** The categories in the order a picker lists them. */
  readonly categories: readonly string[];
  readonly creatures: Readonly<Record<string, CozyCreature>>;
}

/** Where the client serves the pack's files: `packages/client/public/pets/cozy-pixel-animals/`. */
const COZY_ASSET_URL = "/pets/cozy-pixel-animals";

/** The pack's animation for each pose, read facing down, the way the Den shows the pet. Never Attack or Death. */
const COZY_POSES = {
  idle: "idle-down",
  working: "walk-down",
  thinking: "sit-down",
  cheering: "happy-down",
  proud: "happy-down",
  hurt: "hurt-down",
  sulking: "angry-down",
  sleeping: "sleep-down",
  eating: "eat-down",
  running: "run-down",
  "walking-left": "walk-left",
  "walking-right": "walk-right",
  "running-left": "run-left",
  "running-right": "run-right",
  "sitting-left": "sit-left",
  "sitting-right": "sit-right",
} as const satisfies Record<BuddyPose, string>;

// The two atlases (one per frame size) come from the pack's own `animals.json` through `pnpm buddy:pet-pack`.
const COZY_ATLASES = new Map(Object.entries(cozyPackData.atlases).map(([frame, document]) => [Number(frame), parseSpriteAtlas(document)]));

function cozyCreature(animal: (typeof cozyPackData.animals)[number]): CozyCreature {
  const atlas = COZY_ATLASES.get(animal.frame);
  if (atlas === undefined) {
    throw new Error(`the generated pet pack data has no atlas for the frame size ${String(animal.frame)}`);
  }
  return {
    name: animal.name,
    category: animal.category,
    icon: `${COZY_ASSET_URL}/${animal.icon}`,
    frame: animal.frame,
    headroom: animal.headroom,
    sprite: defineSpritePack({ url: `${COZY_ASSET_URL}/${animal.sheet}`, atlas, poses: COZY_POSES }),
  };
}

const COZY_PACK: CozyPack = {
  license: "CC0-1.0",
  categories: cozyPackData.categories,
  creatures: Object.fromEntries(cozyPackData.animals.map((animal) => [animal.id, cozyCreature(animal)])),
  lines: {
    talk: ["*perks up its ears* I'm listening.", "*settles in closer* Go on.", "*tilts its head* Tell me more."],
    fed: ["*munches happily* Mmf. Thank you.", "*licks its paws clean* That hit the spot.", "*does a happy little hop* More of that, please."],
    landed: ["*does a proud little lap of the Den*", "*wiggles all over* We did it!"],
    failed: ["*flattens its ears* Ugh, that one bit back.", "*paws at the broken bit* Let's sniff out what went wrong."],
    "plugin-approved": ["*spins in a happy circle* It's in!", "*bounces on the spot* It's really installed!"],
    "fed-favourite": [],
    played: [],
    "build-started": [],
    "limit-warning": [],
    capped: [],
    "memory-kept": [],
  },
};

/** The bundled pet packs: every user hatches a pet from one of them (no image model needed). The first pack is the
 *  default; the pet a hatch with no choice takes is `BUDDY_PET_DEFAULT`. */
export const BUDDY_PET_PACKS = {
  "cozy-pixel-animals": COZY_PACK,
} as const satisfies Readonly<Record<string, PetPack>>;

type BundledPackId = keyof typeof BUDDY_PET_PACKS;
const BUNDLED_PACK_IDS = Object.keys(BUDDY_PET_PACKS) as [BundledPackId, ...BundledPackId[]];

/** The pack of a made-your-own sheet. */
export const BUDDY_OWN_PET_PACK = "own";

/** Every pet pack a buddy row may name: the bundled packs and a made-your-own sheet. */
export const BUDDY_PET_PACK_IDS = [...BUNDLED_PACK_IDS, BUDDY_OWN_PET_PACK] as const;

const bundledPetSchema = z
  .strictObject({ pack: z.enum(BUNDLED_PACK_IDS), creature: z.string() })
  .refine((pet) => Object.hasOwn(BUDDY_PET_PACKS[pet.pack].creatures, pet.creature), { error: "the pack holds no such creature" });

/** A pet drawn on the user's own image model: the sheet is an asset the user owns. */
const buddyOwnPetSchema = z.strictObject({ pack: z.literal(BUDDY_OWN_PET_PACK), sheetAssetId: typeIdSchema(ID_PREFIX.asset) });
export type BuddyOwnPet = z.infer<typeof buddyOwnPetSchema>;

/** The most drawings the picker lists: the newest ones. */
export const BUDDY_DRAWN_PETS_MAX = 24;

/** One drawing in the picker's list: the sheet, and the place it was drawn in among all of the user's drawings, counted
 *  from 1 for the first. The number is the same however many newer drawings push older ones off the list. */
export const buddyDrawnPetSchema = buddyOwnPetSchema.extend({ number: z.int().positive() });
export type BuddyDrawnPet = z.infer<typeof buddyDrawnPetSchema>;

/** The pet a hatch picks: a bundled pack's creature, or a made-your-own sheet the caller owns. */
export const buddyPetSchema = z.union([bundledPetSchema, buddyOwnPetSchema]);
export type BuddyPet = z.infer<typeof buddyPetSchema>;

/** The identity lock of a drawn familiar: the four fields every image request of its hatch run repeats. Each holds
 *  physical facts a stranger could check against the picture (counts, colours, what the eyelids and mouth do, the
 *  medium, the camera), never personality words, which a model draws literally. */
export const BUDDY_HATCH_LOCK_FIELDS = ["identity", "expression", "style", "view"] as const;
export type BuddyHatchLockField = (typeof BUDDY_HATCH_LOCK_FIELDS)[number];
/** The longest brief a user may hand the lock draft. */
export const BUDDY_HATCH_BRIEF_MAX = 1000;
/** The longest one field of the identity lock may be. */
export const BUDDY_HATCH_LOCK_FIELD_MAX = 400;
const lockFieldSchema = z.string().trim().min(1).max(BUDDY_HATCH_LOCK_FIELD_MAX);
export const buddyHatchLockSchema = z.strictObject({ identity: lockFieldSchema, expression: lockFieldSchema, style: lockFieldSchema, view: lockFieldSchema });
export type BuddyHatchLock = z.infer<typeof buddyHatchLockSchema>;

/** The words a lock field should not lean on: personality, which a model draws as a literal face. A warning the
 *  lock step shows, never a refusal. */
const BUDDY_HATCH_PERSONALITY_WORDS = [
  "aloof",
  "cheerful",
  "cheery",
  "competent",
  "cynical",
  "dry",
  "friendly",
  "grumpy",
  "manic",
  "moody",
  "playful",
  "sarcastic",
  "sassy",
  "serious",
  "skeptical",
  "sceptical",
  "smug",
  "stoic",
  "witty",
  "wry",
] as const;

/** The personality words a lock field uses, in the order of the list. */
export function hatchPersonalityWords(text: string): readonly string[] {
  const words = new Set(text.toLowerCase().match(/[a-z]+/gu) ?? []);
  return BUDDY_HATCH_PERSONALITY_WORDS.filter((word) => words.has(word));
}

/** The rows a symmetric design may mirror instead of drawing, each from the row it mirrors. */
export const BUDDY_HATCH_MIRRORS = { "running-left": "running-right" } as const satisfies Partial<Record<BuddyOwnSheetRow, BuddyOwnSheetRow>>;
export type BuddyHatchMirrorRow = keyof typeof BUDDY_HATCH_MIRRORS;
export const buddyHatchMirrorRowSchema = z.enum(Object.keys(BUDDY_HATCH_MIRRORS) as [BuddyHatchMirrorRow]);

const BUDDY_HATCH_SEVERITIES = ["error", "warning"] as const;
/** How much a hatch row problem blocks: an error refuses the row, a warning keeps it. */
export type BuddyHatchSeverity = (typeof BUDDY_HATCH_SEVERITIES)[number];

/** What the measuring code can find wrong with one row. An error keeps the sheet from packing until that row is
 *  redrawn; a warning packs and is shown. */
export const BUDDY_HATCH_ROW_PROBLEMS = {
  /** The background was not removed: the model painted it a colour that is not the key, or drew no background at all. */
  "background-kept": "error",
  /** Fewer separate poses than frames: the poses touch, so the frames were cut on the grid. */
  "poses-touch": "warning",
  /** More poses than frames: the model filled a cell meant to stay empty, and the surplus was left out. */
  "extra-pose": "warning",
  /** A frame is empty. */
  "empty-frame": "error",
  /** The character changes scale inside the row, which registration cannot repair. */
  "scale-changes": "error",
  /** The character changes scale inside the row a little. */
  "scale-drifts": "warning",
  /** Two neighbouring frames are the same picture. */
  "frames-repeat": "error",
  /** No frame's outline differs much from the resting still, so the state reads as idle. */
  "reads-as-idle": "warning",
  /** The row could not be drawn at the resting size and was shrunk. */
  shrunk: "warning",
  /** Straight lines the model drew (a floor, cell borders) were erased. */
  "lines-erased": "warning",
  /** Key-tinted pixels remain inside the character. */
  "key-tint": "error",
  /** A jump that never leaves the ground. */
  "never-leaves-ground": "warning",
  /** The frames of a standing row do not stand on one ground line. */
  "ground-drifts": "warning",
  /** The body moves sideways across the row. */
  "body-drifts": "warning",
  /** The loop barely moves from frame to frame. */
  "barely-moves": "warning",
  /** The loop jumps where it wraps from the last frame to the first. */
  "loop-jumps": "warning",
  /** The row is drawn at another size than the resting row, so the pet changes size between states. */
  "size-differs": "warning",
  /** The poses are drawn smaller than a cell wants; they were not enlarged. */
  "too-small": "warning",
} as const satisfies Readonly<Record<string, BuddyHatchSeverity>>;
export type BuddyHatchRowProblem = keyof typeof BUDDY_HATCH_ROW_PROBLEMS;

const buddyOwnSheetRowSchema = z.enum(BUDDY_OWN_SHEET_ROWS);
const rowProblemSchema = z.strictObject({
  row: buddyOwnSheetRowSchema,
  problem: z.enum(Object.keys(BUDDY_HATCH_ROW_PROBLEMS) as [BuddyHatchRowProblem]),
});

/** One row of a hatch run: a sheet drawn for it, a mirror of its counterpart row, or nothing yet. */
export const buddyHatchRowViewSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("drawn"), sheetAssetId: typeIdSchema(ID_PREFIX.asset) }),
  z.strictObject({ kind: z.literal("mirrored"), from: buddyOwnSheetRowSchema }),
  z.strictObject({ kind: z.literal("missing") }),
]);
export type BuddyHatchRowView = z.infer<typeof buddyHatchRowViewSchema>;

/** A user's hatch run as the drawing steps read it. `callsOwed` is how many image calls the run still needs on the
 *  user's own connection: the canonical image until it is approved, then one per row not yet drawn or mirrored. */
export const buddyHatchRunViewSchema = z.strictObject({
  lock: buddyHatchLockSchema,
  symmetric: z.boolean(),
  canonical: z.strictObject({ assetId: typeIdSchema(ID_PREFIX.asset), approved: z.boolean() }).nullable(),
  rows: z.strictObject(
    Object.fromEntries(BUDDY_OWN_SHEET_ROWS.map((row) => [row, buddyHatchRowViewSchema])) as Record<BuddyOwnSheetRow, typeof buddyHatchRowViewSchema>,
  ),
  callsOwed: z.int().nonnegative(),
});
export type BuddyHatchRunView = z.infer<typeof buddyHatchRunViewSchema>;

/** What drawing one row answers: the sheet, and what the measuring code found wrong with it on its own. A row with an
 *  error is drawn again before the run packs. */
export const buddyHatchRowDrawSchema = z.strictObject({
  sheetAssetId: typeIdSchema(ID_PREFIX.asset),
  problems: z.array(rowProblemSchema.shape.problem).readonly(),
});
export type BuddyHatchRowDraw = z.infer<typeof buddyHatchRowDrawSchema>;

/** What packing a hatch run answers: the packed sheet and the warnings it carries, or the rows to redraw. */
export const buddyHatchPackResultSchema = z.discriminatedUnion("packed", [
  z.strictObject({ packed: z.literal(true), pet: buddyOwnPetSchema, warnings: z.array(rowProblemSchema).readonly() }),
  z.strictObject({ packed: z.literal(false), problems: z.array(rowProblemSchema).readonly() }),
]);
export type BuddyHatchPackResult = z.infer<typeof buddyHatchPackResultSchema>;

/** The pet a hatch with no choice takes. */
export const BUDDY_PET_DEFAULT = { pack: "cozy-pixel-animals", creature: "fox" } as const satisfies BuddyPet;

/** The reaction lines the pet's pack adds; a made-your-own sheet's pack adds none. */
export function buddyPackLines(pet: BuddyPet): BuddyPackLines {
  if (pet.pack === BUDDY_OWN_PET_PACK) {
    return NO_PACK_LINES;
  }
  const pack: PetPack = BUDDY_PET_PACKS[pet.pack];
  return pack.lines ?? NO_PACK_LINES;
}

// The default pet's creature, resolved once: the generated pack data must hold it, as it must hold every atlas.
const DEFAULT_CREATURE = readOwnKey(COZY_PACK.creatures, BUDDY_PET_DEFAULT.creature);
if (DEFAULT_CREATURE === undefined) {
  throw new Error(`the generated pet pack data has no "${BUDDY_PET_DEFAULT.creature}", the default pet`);
}
const DEFAULT_PET_CREATURE: CozyCreature = DEFAULT_CREATURE;

/** The animation a bundled pet shows for `pose`, by its row name in the pack's atlas, through the pack's bound sprite. A
 *  creature the pack no longer holds shows the default pet's. */
export function creaturePose(creature: string, pose: BuddyPose): string {
  const found = Object.hasOwn(COZY_PACK.creatures, creature) ? COZY_PACK.creatures[creature] : undefined;
  return (found ?? DEFAULT_PET_CREATURE).sprite.rows[pose].name;
}

const MOOD_HOLD_MINUTES = 2;
const MOOD_DECAY_MINUTES = 15;
/** A new mood of lower priority waits this long after the last one landed. */
export const BUDDY_MOOD_HOLD_MS = MOOD_HOLD_MINUTES * MS_PER_MINUTE;
/** With no new host event for this long, a mood settles to `content`. */
export const BUDDY_MOOD_DECAY_MS = MOOD_DECAY_MINUTES * MS_PER_MINUTE;

/** The user's idle timer, `buddy.idleMinutes`: minutes without them before the buddy sleeps, or `never`. The admin's
 *  ceiling (`EffectiveAppConfig.buddyIdleCeilingMinutes`) puts it to sleep whatever the timer says. */
export type BuddyIdleMinutes = UserSettings["buddy"]["idleMinutes"];

/** The bond tiers and the experience each starts at, in order. */
export const BUDDY_BOND_TIERS = ["stranger", "acquaintance", "friend", "bestie"] as const;
export type BuddyBondTier = (typeof BUDDY_BOND_TIERS)[number];
const ACQUAINTANCE_XP = 10;
const FRIEND_XP = 50;
const BESTIE_XP = 200;
export const BUDDY_BOND_TIER_XP = { stranger: 0, acquaintance: ACQUAINTANCE_XP, friend: FRIEND_XP, bestie: BESTIE_XP } as const satisfies Record<
  BuddyBondTier,
  number
>;

/** Each temperament's starting stats. The hatch seeds them; host events grow them from there. */
export const BUDDY_TEMPERAMENT_STATS = {
  steady: { lore: 3, wit: 2, warmth: 3, mischief: 1, focus: 5 },
  curious: { lore: 5, wit: 3, warmth: 2, mischief: 2, focus: 2 },
  warm: { lore: 2, wit: 2, warmth: 5, mischief: 2, focus: 3 },
  playful: { lore: 1, wit: 4, warmth: 3, mischief: 5, focus: 1 },
  studious: { lore: 4, wit: 2, warmth: 1, mischief: 1, focus: 5 },
} as const satisfies Record<BuddyTemperament, BuddyStats>;

// The host events the companion grows by. Each comes from the host's own records (a send, a build's end, an install),
// never from model text.
export const BUDDY_EVENTS = [
  "talk",
  "fed",
  "fed-favourite",
  "played",
  "build-started",
  "landed",
  "failed",
  "limit-warning",
  "capped",
  "plugin-approved",
  "memory-kept",
] as const;
export type BuddyEvent = (typeof BUDDY_EVENTS)[number];

/** What each host event does: the mood it sets, the stat it grows by one (or none) and the bond experience it adds. */
export const BUDDY_EVENT_DEFS = {
  talk: { mood: "curious", stat: "wit", xp: 1 },
  fed: { mood: "playful", stat: "warmth", xp: 2 },
  // The favourite food draws a bigger reaction; every other food still gives the plain treat's.
  "fed-favourite": { mood: "excited", stat: "warmth", xp: 4 },
  // Play with the toy is the one ordinary thing the user and familiar do that grows Mischief.
  played: { mood: "playful", stat: "mischief", xp: 2 },
  "build-started": { mood: "working", stat: "focus", xp: 1 },
  landed: { mood: "proud", stat: "lore", xp: 5 },
  failed: { mood: "queasy", stat: "focus", xp: 1 },
  "limit-warning": { mood: "anxious", stat: null, xp: 0 },
  capped: { mood: "grumpy", stat: null, xp: 0 },
  "plugin-approved": { mood: "excited", stat: "lore", xp: 10 },
  "memory-kept": { mood: "content", stat: "warmth", xp: 3 },
} as const satisfies Record<BuddyEvent, { readonly mood: BuddyMood; readonly stat: BuddyStat | null; readonly xp: number }>;

/** The foods the Den offers. Each familiar has one favourite among them, which the Den never names; feeding it draws
 *  `fed-favourite`, and every other food the plain `fed`. */
export const BUDDY_FOODS = ["cupcake", "mushrooms", "tea"] as const;
export type BuddyFood = (typeof BUDDY_FOODS)[number];

/** The food a pet likes best: a fixed pick its creature makes (its sheet, for a pet the user drew), so every fox loves
 *  the same food and a familiar's favourite moves only when its pet does. */
export function buddyFavouriteFood(pet: BuddyPet): BuddyFood {
  const kind = pet.pack === BUDDY_OWN_PET_PACK ? pet.sheetAssetId : `${pet.pack}/${pet.creature}`;
  let sum = 0;
  for (const unit of kind) {
    sum += unit.codePointAt(0) ?? 0;
  }
  return BUDDY_FOODS[sum % BUDDY_FOODS.length] ?? BUDDY_FOODS[0];
}

/** What a treat names: the food the user served. */
export const buddyFeedInputSchema = z.strictObject({ food: z.enum(BUDDY_FOODS) });
export type BuddyFeedInput = z.infer<typeof buddyFeedInputSchema>;

/** Where a reaction line came from: a host pool, or the buddy's own model writing in its voice. */
export const BUDDY_REACTION_SOURCES = ["pool", "model"] as const;
export type BuddyReactionSource = (typeof BUDDY_REACTION_SOURCES)[number];

/** The longest reaction line the Den shows: one short sentence for the bubble. */
export const BUDDY_REACTION_LINE_MAX = 160;

/** How many reactions the buddy keeps; the oldest beyond this go. */
export const BUDDY_REACTION_HISTORY_MAX = 30;
/** The structured format a familiar's own model answers a reaction on: the forced tool's name, where the wire forces one. */
export const BUDDY_REACTION_FORMAT_NAME = "buddy_reaction";

const REACTION_COOLDOWN_SECONDS = 90;
/** One reaction per user per this long, so a burst of events does not chatter. A failure skips it. */
export const BUDDY_REACTION_COOLDOWN_MS = REACTION_COOLDOWN_SECONDS * MS_PER_SECOND;

/** One line the buddy said about a host event. The line is host data or cleaned model output, never an instruction. */
export interface BuddyReactionView {
  readonly event: BuddyEvent;
  readonly line: string;
  readonly source: BuddyReactionSource;
  readonly at: number;
}

const reactionViewSchema = z.strictObject({
  event: z.enum(BUDDY_EVENTS),
  line: z.string(),
  source: z.enum(BUDDY_REACTION_SOURCES),
  at: z.int(),
}) satisfies z.ZodType<BuddyReactionView>;

/** How a build ended, as the companion remembers it: the loop's own ends, a thrown build and a cancel.
 *  `provider-failed` is the model provider failing the build (unreachable, overloaded, refusing the connection's
 *  credentials), never the build's own code or request. `asked` is a build abandoned while its question was open, so a
 *  question left unanswered never reads as a reply. `truncated` is a step stopped mid-write (its output cap, or
 *  a stream that ended inside a tool call), never a reply. The tuple feeds the `buddy_builds.outcome`
 *  CHECK, so a new member needs a buddy migration on main. */
export const BUDDY_BUILD_OUTCOMES = [
  "replied",
  "step-limit",
  "capped",
  "failed-checks",
  "provider-failed",
  "asked",
  "truncated",
  "failed",
  "cancelled",
] as const;
export type BuddyBuildOutcome = (typeof BUDDY_BUILD_OUTCOMES)[number];

/** What made a snapshot of a session's files, which its history reads: the session's own start, a fork's import of a
 *  plugin, the familiar's file edits in a build, a workbench run, the user applying or discarding its proposals, an
 *  upstream merge with the import it merged, and a restore of an earlier snapshot. */
export const BUDDY_SNAPSHOT_KINDS = ["start", "fork", "import", "build", "run", "apply", "discard", "merge", "restore"] as const;
export type BuddySnapshotKind = (typeof BUDDY_SNAPSHOT_KINDS)[number];

/** The most snapshots one page of a session's history carries. */
export const BUDDY_HISTORY_PAGE_MAX = 50;

/** The hatch form: the model the buddy is born with, which the hatch judges and binds, the actions it may take, which
 *  replace any it held, and the choices that apply at the first hatch only, each optional. `soul` asks that model for
 *  the buddy's name and personality, charged like any of its calls; without it the buddy keeps the canned soul for its
 *  temperament and the hatch makes no model call. */
export const buddyHatchFormSchema = z.strictObject({
  connectionId: typeIdSchema(ID_PREFIX.userConnection),
  grants: z.array(agentActionSchema).readonly(),
  name: z.string().trim().min(1).max(BUDDY_NAME_MAX).optional(),
  temperament: z.enum(BUDDY_TEMPERAMENTS).optional(),
  pet: buddyPetSchema.optional(),
  soul: z.literal(true).optional(),
});
export type BuddyHatchForm = z.infer<typeof buddyHatchFormSchema>;

/** A build that stopped at its workspace's limit and waits for the user to raise it. `warning` stopped before a step that
 *  would cross the limit; `reached` stopped at it. Raising the limit continues the same build from its next step. */
export interface BuddyLimitStop {
  readonly sessionId: BuddyBranchId;
  readonly kind: "warning" | "reached";
}

const limitStopSchema = z.strictObject({
  sessionId: typeIdSchema(ID_PREFIX.buddyBranch),
  kind: z.enum(["warning", "reached"]),
}) satisfies z.ZodType<BuddyLimitStop>;

/** The companion as the pane shows it, worked out from the stored state when it is read. */
export interface BuddyCompanionView {
  readonly name: string | null;
  /** The personality line the buddy speaks by, already cleaned when it was written: its soul's, or its temperament's canned one. */
  readonly personality: string;
  readonly temperament: BuddyTemperament;
  /** The pet the hatch picked. A made-your-own sheet whose asset is gone shows the default pet. */
  readonly pet: BuddyPet;
  readonly mood: BuddyMood;
  readonly pose: BuddyPose;
  /** The pet's animation for the pose, by its name in the pack's atlas or its row on a made-your-own sheet. */
  readonly animation: string;
  /** Worked out from the user's last activity and the running builds, never stored. A sleeping buddy shows the `sleeping` pose. */
  readonly asleep: boolean;
  readonly stats: BuddyStats;
  readonly bond: { readonly xp: number; readonly tier: BuddyBondTier; readonly nextTierXp: number | null };
  /** Whether the user lets the buddy remember their work together. */
  readonly memoryOn: boolean;
  /** The build waiting at its limit, or `null`. */
  readonly stopped: BuddyLimitStop | null;
  /** The newest reaction while the mood it came with still shows, else `null`: the line the Den's bubble says. */
  readonly reaction: BuddyReactionView | null;
  /** The kept reactions, newest first. */
  readonly reactions: readonly BuddyReactionView[];
}

const statsSchema = z.strictObject({
  lore: z.int(),
  wit: z.int(),
  warmth: z.int(),
  mischief: z.int(),
  focus: z.int(),
}) satisfies z.ZodType<BuddyStats>;

export const buddyCompanionViewSchema = z.strictObject({
  name: z.string().nullable(),
  personality: z.string(),
  temperament: z.enum(BUDDY_TEMPERAMENTS),
  pet: buddyPetSchema,
  mood: z.enum(BUDDY_MOODS),
  pose: z.enum(BUDDY_POSES),
  animation: z.string(),
  asleep: z.boolean(),
  stats: statsSchema,
  bond: z.strictObject({ xp: z.int(), tier: z.enum(BUDDY_BOND_TIERS), nextTierXp: z.int().nullable() }),
  memoryOn: z.boolean(),
  stopped: limitStopSchema.nullable(),
  reaction: reactionViewSchema.nullable(),
  reactions: z.array(reactionViewSchema).readonly(),
}) satisfies z.ZodType<BuddyCompanionView>;

/** What happened while the user was away: the builds that ended since their last activity and the proposals waiting. */
export interface BuddyGreeting {
  /** Milliseconds since the last activity, or `null` on the first one. */
  readonly awayMs: number | null;
  readonly endedSince: readonly { readonly sessionId: BuddyBranchId; readonly outcome: BuddyBuildOutcome; readonly endedAt: number }[];
  readonly proposalsWaiting: number;
  /** The build waiting at its limit, or `null`. */
  readonly stopped: BuddyLimitStop | null;
  /** What the familiar did while the user was away, told on a return past the idle timer; `null` on a quick return. */
  readonly story: string | null;
}

export const buddyGreetingSchema = z.strictObject({
  awayMs: z.int().nonnegative().nullable(),
  endedSince: z.array(z.strictObject({ sessionId: typeIdSchema(ID_PREFIX.buddyBranch), outcome: z.enum(BUDDY_BUILD_OUTCOMES), endedAt: z.int() })).readonly(),
  proposalsWaiting: z.int().nonnegative(),
  stopped: limitStopSchema.nullable(),
  story: z.string().min(1).nullable(),
}) satisfies z.ZodType<BuddyGreeting>;

/** What one memory is about: its user, a preference they hold, a decision they made, or a project of theirs. */
export const BUDDY_MEMORY_KINDS = ["user", "preference", "decision", "project"] as const;
export type BuddyMemoryKind = (typeof BUDDY_MEMORY_KINDS)[number];

/** The longest fact the buddy keeps, in characters: one sentence, so recall can show many of them in a small share. */
export const BUDDY_MEMORY_TEXT_MAX = 280;

/** One memory as its user sees it: a fact. A pending one waits for the user's keep and is never recalled. */
export interface BuddyMemoryView {
  readonly id: BuddyMemoryId;
  readonly kind: BuddyMemoryKind;
  readonly text: string;
  readonly kept: boolean;
  /** How many builds recalled it, plus how often a later session found it again. */
  readonly useCount: number;
  readonly lastUsedAt: number;
  readonly createdAt: number;
}

export const buddyMemoryViewSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.buddyMemory),
  kind: z.enum(BUDDY_MEMORY_KINDS),
  text: z.string(),
  kept: z.boolean(),
  useCount: z.int().nonnegative(),
  lastUsedAt: z.int(),
  createdAt: z.int(),
}) satisfies z.ZodType<BuddyMemoryView>;

/** A workspace's token and money limit. `usd` is `null` for no money limit; a connection with no cost never meets one. */
export interface BuddyLimit {
  readonly tokens: number | null;
  readonly usd: number | null;
}

export const buddyLimitSchema = z
  .strictObject({ tokens: z.int().positive().nullable(), usd: z.number().positive().nullable() })
  .refine((limit) => limit.tokens !== null || limit.usd !== null, { error: "set a token limit, a money limit or both" }) satisfies z.ZodType<BuddyLimit>;

// What a workspace's model calls have spent, from the connection's reported usage. `usd` is `null` on a connection
// with no cost.
interface BuddySpend {
  readonly tokens: number;
  readonly usd: number | null;
}

/** A workspace's limit against what every model call in it has spent (D364). The limit belongs to the workspace alone:
 *  a plugin installed from it carries none, and a fork starts with none. */
export interface BuddyWorkspaceBudget {
  readonly sessionId: BuddyBranchId;
  /** `null` while the user set none. On a connection with no cost the money half is always `null`. */
  readonly limit: BuddyLimit | null;
  readonly spent: BuddySpend;
}

/** The longest session name a user may give. */
export const BUDDY_SESSION_NAME_MAX = 80;

/**
 * The most one user's workspace database holds, each refused by name past it: snapshots, the file entries every
 * snapshot's file map adds, sessions, and the bytes of the distinct file contents across all of them.
 * @remarks One run's /work is capped, but history is not, so these bound the disk a familiar can fill. The snapshot and
 * file-entry caps refuse only what the familiar writes; a user's own answer to it, such as an apply or a restore, still
 * lands, so a full workspace never locks its user out of the approval screen.
 */
export const BUDDY_WORKSPACE_CAPS = {
  snapshots: 20_000,
  "file-entries": 500_000,
  sessions: 200,
  "blob-bytes": 268_435_456,
} as const;
export type BuddyWorkspaceCap = keyof typeof BUDDY_WORKSPACE_CAPS;

/** How the user settles a file that changed in a fork and upstream both. `keep-theirs` keeps the fork's copy,
 *  `take-upstream` takes upstream's, and `hand-to-buddy` writes both into the file with conflict markers. */
export const BUDDY_MERGE_CHOICES = ["keep-theirs", "take-upstream", "hand-to-buddy"] as const;
export type BuddyMergeChoice = (typeof BUDDY_MERGE_CHOICES)[number];

/** One shipped showcase plugin a session can fork: the slug `forkPlugin` takes and the name the user reads. */
export interface BuddyExample {
  readonly slug: string;
  readonly name: string;
}

export const buddyExampleSchema = z.strictObject({ slug: z.string(), name: z.string() }) satisfies z.ZodType<BuddyExample>;

// The build trace: one build's loop steps, workbench commands, refusals, refused plugin-guest calls and bash
// child endings, joined with the provider request and outcome each step's wire entry carries. Owner-only, never a chat
// surface.
export * from "./trace.ts";
