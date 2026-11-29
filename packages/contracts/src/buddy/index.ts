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

import type { BuddyBranchId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { MS_PER_HOUR, MS_PER_MINUTE } from "@orb/kit/time";
import { z } from "zod";
import type { ChatTriggerType, DomainTriggerType } from "../automation/index.ts";
import { automationRuleEditableSchema, CHAT_TRIGGER_TYPES, DOMAIN_TRIGGER_TYPES } from "../automation/index.ts";
import type { AgentAction, GlobalAction } from "../identity/index.ts";
import type { ConnectionDraft } from "../inference/index.ts";
import { connectionDraftSchema } from "../inference/index.ts";
import type { AppSettings, UserSettings, UserSettingsSection } from "../settings/index.ts";
import { APP_SETTINGS_OWNER_GATED_FIELDS, appSettingsSchema, userSettingsSchema } from "../settings/index.ts";
import type { CatalogGroup } from "../settings-catalog/index.ts";
import { CONFIG_CATALOG, catalogRequiredAction } from "../settings-catalog/index.ts";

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

const isUserSettingsSection = (section: string): section is UserSettingsSection => Object.hasOwn(userSettingsSchema.shape, section);

/** Every user setting, read from the settings schema itself, so the reference never holds a second list. */
export function buddySettingsReference(): readonly BuddySettingReference[] {
  return Object.keys(userSettingsSchema.shape)
    .filter((section) => isUserSettingsSection(section))
    .flatMap((section) =>
      Object.entries(objectOf(userSettingsSchema.shape[section])?.shape ?? {}).flatMap(([key, schema]): BuddySettingReference[] =>
        schema instanceof z.ZodType ? [{ section, key, schema, proposable: isBuddyProposableSetting(section, key) }] : [],
      ),
    );
}

/** Whether the buddy may propose `section.key`. */
const isBuddyProposableSetting = (section: string, key: string): boolean =>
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
  { name: "the buddy", fields: ["buddyEnabled"], reason: "it is the instance switch that turns every buddy off" },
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
    return `the buddy never proposes ${key}: ${excluded.name}`;
  }
  const action = CATALOG_APP_KEYS.get(key);
  if (action === undefined || !reach.has(action)) {
    return `the buddy may not propose ${key}; it may propose ${proposableAppKeys(reach).join(", ")}`;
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

function parseRuleFile(path: string, json: unknown): BuddyProposalFileParse<BuddyRuleProposal> {
  const parsed = buddyRuleProposalSchema.safeParse(json);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, issues: zodIssues(path, parsed.error) };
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

/** The longest name the hatch form takes. */
export const BUDDY_NAME_MAX = 40;

/** The poses a pet shows. Each pack maps every pose onto one of its own animations. */
export const BUDDY_POSES = ["idle", "working", "thinking", "cheering", "proud", "hurt", "sulking"] as const;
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
export const BUDDY_OWN_SHEET_ROWS = ["idle", "running-right", "running-left", "waving", "jumping", "failed", "waiting", "running", "review"] as const;
type BuddyOwnSheetRow = (typeof BUDDY_OWN_SHEET_ROWS)[number];

/** The `codex-pet-v1` grid a made-your-own sheet is drawn to. */
export const BUDDY_OWN_SHEET_GRID = { columns: 8, rows: BUDDY_OWN_SHEET_ROWS.length, cellWidth: 192, cellHeight: 208 } as const;

/** Each pose's row on a made-your-own sheet. */
export const BUDDY_OWN_SHEET_POSES = {
  idle: "idle",
  working: "running",
  thinking: "waiting",
  cheering: "jumping",
  proud: "waving",
  hurt: "failed",
  sulking: "review",
} as const satisfies Record<BuddyPose, BuddyOwnSheetRow>;

interface PetCreature {
  readonly variants: readonly [string, ...string[]];
  /** Each pose's animation, by the animation's name in the pack's atlas. */
  readonly poses: Readonly<Record<BuddyPose, string>>;
}

interface PetPack {
  /** The SPDX id of the license the pack ships under; only a license that allows redistribution is bundled. */
  readonly license: "CC0-1.0";
  readonly creatures: Readonly<Record<string, PetCreature>>;
}

/** The bundled pet packs: every user hatches a pet from one of them (no image model needed). The first creature's
 *  first variant of the first pack is the pet a hatch with no choice takes.
 *
 *  UNVERIFIED: the creature, variant and animation ids come from the pack's store page, not its atlas JSON. They hold
 *  until the bundled files are checked against them; where the files ship is an owner call that is still open. */
export const BUDDY_PET_PACKS = {
  "pulsarcp-fantasy-creatures": {
    license: "CC0-1.0",
    creatures: {
      "spirit-fox": {
        variants: ["spirit", "ember", "shadow", "gold"],
        poses: { idle: "idle", working: "run", thinking: "walk", cheering: "jump", proud: "foxfire", hurt: "hurt", sulking: "pounce" },
      },
      "emberwing-dragon": {
        variants: ["ember", "frost", "venom", "void"],
        poses: { idle: "idle", working: "fly", thinking: "walk", cheering: "roar", proud: "fire-breath", hurt: "hurt", sulking: "bite" },
      },
      "rune-golem": {
        variants: ["crystal", "magma", "frost", "void"],
        poses: { idle: "idle", working: "walk", thinking: "idle", cheering: "ground-slam", proud: "crystal-beam", hurt: "hurt", sulking: "punch" },
      },
      "abyss-jelly": {
        variants: ["aether", "ember", "toxic", "void"],
        poses: { idle: "idle", working: "swim", thinking: "idle", cheering: "shockwave", proud: "lightning-sting", hurt: "hurt", sulking: "idle" },
      },
    },
  },
} as const satisfies Readonly<Record<string, PetPack>>;

type BundledPackId = keyof typeof BUDDY_PET_PACKS;
const BUNDLED_PACK_IDS = Object.keys(BUDDY_PET_PACKS) as [BundledPackId, ...BundledPackId[]];

/** The pack of a made-your-own sheet. */
export const BUDDY_OWN_PET_PACK = "own";

/** Every pet pack a buddy row may name: the bundled packs and a made-your-own sheet. */
export const BUDDY_PET_PACK_IDS = [...BUNDLED_PACK_IDS, BUDDY_OWN_PET_PACK] as const;

const bundledPetSchema = z.strictObject({ pack: z.enum(BUNDLED_PACK_IDS), creature: z.string(), variant: z.string() }).refine(
  (pet) => {
    const creature: PetCreature | undefined = Object.hasOwn(BUDDY_PET_PACKS[pet.pack].creatures, pet.creature)
      ? (BUDDY_PET_PACKS[pet.pack].creatures as Readonly<Record<string, PetCreature>>)[pet.creature]
      : undefined;
    return creature?.variants.includes(pet.variant) === true;
  },
  { error: "the pack holds no such creature and variant" },
);

/** The pet a hatch picks: a bundled pack's creature and variant, or a made-your-own sheet the caller owns. */
export const buddyPetSchema = z.union([bundledPetSchema, z.strictObject({ pack: z.literal(BUDDY_OWN_PET_PACK), sheetAssetId: typeIdSchema(ID_PREFIX.asset) })]);
export type BuddyPet = z.infer<typeof buddyPetSchema>;

/** The pet a hatch with no choice takes. */
export const BUDDY_PET_DEFAULT = { pack: "pulsarcp-fantasy-creatures", creature: "spirit-fox", variant: "spirit" } as const satisfies BuddyPet;

const MOOD_HOLD_MINUTES = 2;
const MOOD_DECAY_MINUTES = 15;
/** A new mood of lower priority waits this long after the last one landed. */
export const BUDDY_MOOD_HOLD_MS = MOOD_HOLD_MINUTES * MS_PER_MINUTE;
/** With no new host event for this long, a mood settles to `content`. */
export const BUDDY_MOOD_DECAY_MS = MOOD_DECAY_MINUTES * MS_PER_MINUTE;
/** With no host event and no visit for this long, and no build running, the buddy is asleep. Asleep has no pose of
 *  its own, so it shows the idle pose. */
export const BUDDY_ASLEEP_AFTER_MS = MS_PER_HOUR;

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

/** How a build ended, as the companion remembers it: the loop's own ends, a thrown build and a cancel. */
export const BUDDY_BUILD_OUTCOMES = ["replied", "step-limit", "capped", "failed-checks", "failed", "cancelled"] as const;
export type BuddyBuildOutcome = (typeof BUDDY_BUILD_OUTCOMES)[number];

/** The hatch form's choices; each is optional, and they apply at the first hatch only. */
export const buddyHatchFormSchema = z.strictObject({
  name: z.string().trim().min(1).max(BUDDY_NAME_MAX).optional(),
  temperament: z.enum(BUDDY_TEMPERAMENTS).optional(),
  pet: buddyPetSchema.optional(),
});
export type BuddyHatchForm = z.infer<typeof buddyHatchFormSchema>;

/** The companion as the pane shows it, worked out from the stored state when it is read. */
export interface BuddyCompanionView {
  readonly name: string | null;
  readonly temperament: BuddyTemperament;
  /** The pet the hatch picked. A made-your-own sheet whose asset is gone shows the default pet. */
  readonly pet: BuddyPet;
  readonly mood: BuddyMood;
  readonly pose: BuddyPose;
  /** The pet's animation for the pose, by its name in the pack's atlas or its row on a made-your-own sheet. */
  readonly animation: string;
  readonly asleep: boolean;
  readonly stats: BuddyStats;
  readonly bond: { readonly xp: number; readonly tier: BuddyBondTier; readonly nextTierXp: number | null };
  /** Whether the user lets the buddy remember their work together. */
  readonly memoryOn: boolean;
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
  temperament: z.enum(BUDDY_TEMPERAMENTS),
  pet: buddyPetSchema,
  mood: z.enum(BUDDY_MOODS),
  pose: z.enum(BUDDY_POSES),
  animation: z.string(),
  asleep: z.boolean(),
  stats: statsSchema,
  bond: z.strictObject({ xp: z.int(), tier: z.enum(BUDDY_BOND_TIERS), nextTierXp: z.int().nullable() }),
  memoryOn: z.boolean(),
}) satisfies z.ZodType<BuddyCompanionView>;

/** What happened while the user was away: the builds that ended since their last visit and the proposals waiting. */
export interface BuddyGreeting {
  /** Milliseconds since the last visit, or `null` on the first one. */
  readonly awayMs: number | null;
  readonly endedSince: readonly { readonly sessionId: BuddyBranchId; readonly outcome: BuddyBuildOutcome; readonly endedAt: number }[];
  readonly proposalsWaiting: number;
}

/** One memory as its user sees it. A pending one waits for the user's keep and is never recalled. */
export interface BuddyMemoryView {
  readonly sessionId: BuddyBranchId;
  readonly tier: number;
  readonly blockIdx: number;
  readonly text: string;
  readonly kept: boolean;
  readonly createdAt: number;
}
