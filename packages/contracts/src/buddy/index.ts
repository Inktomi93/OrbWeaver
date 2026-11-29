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

import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import type { ChatTriggerType, DomainTriggerType } from "../automation/index.ts";
import { automationRuleEditableSchema, CHAT_TRIGGER_TYPES, DOMAIN_TRIGGER_TYPES } from "../automation/index.ts";
import type { AgentAction } from "../identity/index.ts";
import type { ConnectionDraft } from "../inference/index.ts";
import { connectionDraftSchema } from "../inference/index.ts";
import type { UserSettings, UserSettingsSection } from "../settings/index.ts";
import { userSettingsSchema } from "../settings/index.ts";

/** The session directory a rule proposal file sits in, one JSON file per rule. */
export const BUDDY_RULE_PROPOSALS_DIR = "proposals/rules/";
/** The one settings proposal file of a session. */
export const BUDDY_SETTINGS_PROPOSAL_PATH = "proposals/settings.json";
const PROPOSAL_FILE_SUFFIX = ".json";
/** How many rules one session may propose. */
const BUDDY_RULE_PROPOSALS_MAX = 16;
/** The session directory a connection proposal file sits in, one JSON file per new connection. */
export const BUDDY_CONNECTION_PROPOSALS_DIR = "proposals/connections/";
/** How many new connections one session may propose. Approving one dials its server once, so approve-all stays a
 *  handful of dials. */
const BUDDY_CONNECTION_PROPOSALS_MAX = 4;

/** Whether `path` is a JSON file directly inside `dir`, the shape of a kind that holds one file per item. */
export const isProposalFileIn = (dir: string, path: string): boolean =>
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
export function userSettingFieldSchema(section: UserSettingsSection, key: string): z.ZodType | undefined {
  const field: unknown = objectOf(userSettingsSchema.shape[section])?.shape[key];
  return field instanceof z.ZodType ? field : undefined;
}

/** Whether the buddy may propose `section.key`. */
export const isBuddyProposableSetting = (section: string, key: string): boolean =>
  isAllowedSection(section) && (BUDDY_SETTINGS_ALLOWLIST[section] as readonly string[]).includes(key);

/** Why a proposed change is refused, or `null` when it is admitted. */
function buddySettingRefusal(change: z.output<typeof settingChangeSchema>): string | null {
  const name = `${change.section}.${change.key}`;
  const schema =
    isAllowedSection(change.section) && isBuddyProposableSetting(change.section, change.key) ? userSettingFieldSchema(change.section, change.key) : undefined;
  if (schema === undefined) {
    return `the buddy may not propose ${name}`;
  }
  const parsed = schema.safeParse(change.value);
  return parsed.success && JSON.stringify(parsed.data) === JSON.stringify(change.value) ? null : `${name} cannot hold ${JSON.stringify(change.value)}`;
}

const zodIssues = (path: string, error: z.ZodError): string[] => error.issues.map((issue) => `${path}: ${issue.path.join(".") || "(file)"}: ${issue.message}`);

/** One file's parse: its item value, or every issue it carries. */
export type BuddyProposalFileParse<V> = { readonly ok: true; readonly value: V } | { readonly ok: false; readonly issues: readonly string[] };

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

function parseRuleFile(path: string, json: unknown): BuddyProposalFileParse<BuddyRuleProposal> {
  const parsed = buddyRuleProposalSchema.safeParse(json);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, issues: zodIssues(path, parsed.error) };
}

function parseConnectionFile(path: string, json: unknown): BuddyProposalFileParse<ConnectionDraft> {
  const parsed = connectionDraftSchema.safeParse(json);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, issues: zodIssues(path, parsed.error) };
}

/** Every kind of file a buddy may propose. Append a kind here, then give it its rows. */
export const BUDDY_PROPOSAL_KINDS = ["rule", "settings", "connection"] as const;
export type BuddyProposalKind = (typeof BUDDY_PROPOSAL_KINDS)[number];

/** Each kind's item value. */
export interface BuddyProposalValues {
  readonly rule: BuddyRuleProposal;
  readonly settings: readonly BuddySettingChange[];
  readonly connection: ConnectionDraft;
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
 *  file's JSON into an item, and at most how many items one session may hold. */
interface BuddyProposalKindDef<K extends BuddyProposalKind> {
  readonly action: AgentAction;
  readonly matches: (path: string) => boolean;
  readonly parse: (path: string, json: unknown) => BuddyProposalFileParse<BuddyProposalItemOf<K>>;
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
    parse: (path, json) => admitted("rule", path, parseRuleFile(path, json)),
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

/** Parse every proposal file in `texts` (path to UTF-8 text); other paths are ignored. A kind past its `max` keeps
 *  its first files in path order and names the cap. */
export function parseBuddyProposals(texts: ReadonlyMap<string, string>): BuddyProposals {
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
    const parsed = BUDDY_PROPOSAL_DEFS[kind].parse(path, json.value);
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
