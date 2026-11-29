// The buddy's proposals (D364): automation rules and user-setting changes it writes as JSON files in its session, which
// the workbench `check` and the approval screen parse with the same schemas. Nothing here is read out of model prose.
//
// SECURITY: a settings proposal names a setting only from BUDDY_SETTINGS_ALLOWLIST. Every other user setting is refused
// by name, and so is any value the setting's own schema would heal into something else, because the settings write
// heals a malformed value silently and the user would approve one value and get another.

import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import type { ChatTriggerType, DomainTriggerType } from "../automation/index.ts";
import { automationRuleEditableSchema, CHAT_TRIGGER_TYPES, DOMAIN_TRIGGER_TYPES } from "../automation/index.ts";
import type { UserSettings, UserSettingsSection } from "../settings/index.ts";
import { userSettingsSchema } from "../settings/index.ts";

/** The session directory a rule proposal file sits in, one JSON file per rule. */
export const BUDDY_RULE_PROPOSALS_DIR = "proposals/rules/";
/** The one settings proposal file of a session. */
export const BUDDY_SETTINGS_PROPOSAL_PATH = "proposals/settings.json";
const PROPOSAL_FILE_SUFFIX = ".json";
/** How many rules one session may propose. */
export const BUDDY_RULE_PROPOSALS_MAX = 16;

/** Whether a session path is a proposal file. */
export const isBuddyProposalPath = (path: string): boolean =>
  path === BUDDY_SETTINGS_PROPOSAL_PATH ||
  (path.startsWith(BUDDY_RULE_PROPOSALS_DIR) && path.endsWith(PROPOSAL_FILE_SUFFIX) && !path.slice(BUDDY_RULE_PROPOSALS_DIR.length).includes("/"));

type TriggerType = ChatTriggerType | DomainTriggerType;

/** Triggers whose fact carries no cascade depth, which the buddy is never offered (design.md, trust model 8). Every
 *  member of both trigger tuples resolves one today (`packages/server/src/domain/automation/substrate/fact-resolver.ts`);
 *  a trigger added without one belongs here. */
export const TRIGGERS_WITHOUT_CASCADE_DEPTH = [] as const satisfies readonly TriggerType[];

/** The triggers a buddy rule may watch. */
export const BUDDY_OFFERED_TRIGGERS: readonly TriggerType[] = [...CHAT_TRIGGER_TYPES, ...DOMAIN_TRIGGER_TYPES].filter(
  (type) => !(TRIGGERS_WITHOUT_CASCADE_DEPTH as readonly TriggerType[]).includes(type),
);

/** One proposed rule: the editor's authored fields plus its scope. Its zone comes from the approving browser, and its
 *  origin from the approval path, so neither is the buddy's to write. */
export const buddyRuleProposalSchema = automationRuleEditableSchema
  .extend({ chatId: typeIdSchema(ID_PREFIX.chat).nullable() })
  .refine((rule) => BUDDY_OFFERED_TRIGGERS.includes(rule.trigger.type), { error: "the buddy is not offered this trigger", path: ["trigger"] });
export type BuddyRuleProposal = z.output<typeof buddyRuleProposalSchema>;

/**
 * The user settings a buddy may propose, by section. Left out on purpose (the security note names each class): the
 * buddy's own caps, grants, role binding and switch, which are not user settings at all; `seeds` (persona, preset and
 * role pointers); `notifications` (the delivery of the buddy's own kinds); `profile` (what other people see);
 * `memory` and `databank` (what the app keeps and reads about the user); `workloads` (background spend); `prose`
 * (prompt text in every chat); `persona` and `onboarding`; `appearance` (asset pointers); and in `chat`,
 * `runCardScripts` (a script consent), `autoContinueRounds` and `autoSwipe` (spend), `tempChatTtlHours` (deletes
 * chats), `attachmentQuality` and `customStoppingStrings`.
 */
export const BUDDY_SETTINGS_ALLOWLIST = {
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

type AllowedSection = keyof typeof BUDDY_SETTINGS_ALLOWLIST;

/** One proposed setting change: a section, a key in it and the value it would hold. */
const settingChangeSchema = z.strictObject({ section: z.string(), key: z.string(), value: z.json() });
const settingsProposalSchema = z.strictObject({ changes: z.array(settingChangeSchema).min(1) });

/** An allowlisted setting change, checked against the setting's own schema. */
export interface BuddySettingChange {
  readonly section: AllowedSection;
  readonly key: string;
  readonly value: z.core.util.JSONType;
}

const isAllowedSection = (section: string): section is AllowedSection => Object.hasOwn(BUDDY_SETTINGS_ALLOWLIST, section);

// A section's object schema under the default and catch wrappers the settings blob gives it.
function objectOf(schema: z.ZodType): z.ZodObject | undefined {
  if (schema instanceof z.ZodObject) {
    return schema;
  }
  const inner: unknown = Reflect.get(schema.def, "innerType");
  return inner instanceof z.ZodType ? objectOf(inner) : undefined;
}

// The setting's own field schema, for an allowlisted section and key.
function fieldSchema(section: AllowedSection, key: string): z.ZodType | undefined {
  const allowed: readonly string[] = BUDDY_SETTINGS_ALLOWLIST[section];
  const field: unknown = allowed.includes(key) ? objectOf(userSettingsSchema.shape[section])?.shape[key] : undefined;
  return field instanceof z.ZodType ? field : undefined;
}

/** Why a proposed change is refused, or `null` when it is admitted. */
export function buddySettingRefusal(change: z.output<typeof settingChangeSchema>): string | null {
  const name = `${change.section}.${change.key}`;
  const schema = isAllowedSection(change.section) ? fieldSchema(change.section, change.key) : undefined;
  if (schema === undefined) {
    return `the buddy may not propose ${name}`;
  }
  const parsed = schema.safeParse(change.value);
  return parsed.success && JSON.stringify(parsed.data) === JSON.stringify(change.value) ? null : `${name} cannot hold ${JSON.stringify(change.value)}`;
}

/** A session's proposals, parsed from its proposal files' text, with every issue named by file. */
export interface BuddyProposals {
  readonly rules: readonly { readonly path: string; readonly rule: BuddyRuleProposal }[];
  readonly settings: readonly BuddySettingChange[];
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

const zodIssues = (path: string, error: z.ZodError): string[] => error.issues.map((issue) => `${path}: ${issue.path.join(".") || "(file)"}: ${issue.message}`);

// One settings file's admitted changes and issues.
function settingsFile(path: string, value: unknown): Pick<BuddyProposals, "settings" | "issues"> {
  const parsed = settingsProposalSchema.safeParse(value);
  if (!parsed.success) {
    return { settings: [], issues: zodIssues(path, parsed.error) };
  }
  const settings: BuddySettingChange[] = [];
  const issues: string[] = [];
  for (const change of parsed.data.changes) {
    const refusal = buddySettingRefusal(change);
    if (refusal === null && isAllowedSection(change.section)) {
      settings.push({ section: change.section, key: change.key, value: change.value });
    } else {
      issues.push(`${path}: ${refusal ?? ""}`);
    }
  }
  return { settings, issues };
}

// One proposal file's contribution.
function proposalFile(path: string, text: string): BuddyProposals {
  const json = parseJsonText(text);
  if (!json.ok) {
    return { rules: [], settings: [], issues: [`${path}: not valid JSON`] };
  }
  if (path === BUDDY_SETTINGS_PROPOSAL_PATH) {
    return { rules: [], ...settingsFile(path, json.value) };
  }
  const parsed = buddyRuleProposalSchema.safeParse(json.value);
  return parsed.success
    ? { rules: [{ path, rule: parsed.data }], settings: [], issues: [] }
    : { rules: [], settings: [], issues: zodIssues(path, parsed.error) };
}

/** Parse every proposal file in `texts` (path to UTF-8 text); other paths are ignored. */
export function parseBuddyProposals(texts: ReadonlyMap<string, string>): BuddyProposals {
  const files = [...texts]
    .filter(([path]) => isBuddyProposalPath(path))
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([path, text]) => proposalFile(path, text));
  const rules = files.flatMap((file) => file.rules);
  const cap = rules.length > BUDDY_RULE_PROPOSALS_MAX ? [`${BUDDY_RULE_PROPOSALS_DIR}: at most ${String(BUDDY_RULE_PROPOSALS_MAX)} rules per session`] : [];
  return { rules, settings: files.flatMap((file) => file.settings), issues: [...files.flatMap((file) => file.issues), ...cap] };
}
