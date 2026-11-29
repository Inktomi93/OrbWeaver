// @orb/contracts/buddy — the buddy's proposals and its companion.
//
// The buddy's proposals (D364): automation rules and user-setting changes it writes as JSON files in its session, which
// the workbench `check` and the approval screen parse with the same schemas. Nothing here is read out of model prose.
//
// SECURITY: a settings proposal names a setting only from BUDDY_SETTINGS_ALLOWLIST. Every other user setting is refused
// by name, and so is any value the setting's own schema would heal into something else, because the settings write
// heals a malformed value silently and the user would approve one value and get another.
//
// The companion (D362): a temperament picked at the hatch, five stats and a bond grown by host events, and a mood
// worked out when it is read. Nothing in it comes from model text. Growth is flavor and never an unlock.

import type { BuddyBranchId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { MS_PER_HOUR, MS_PER_MINUTE } from "@orb/kit/time";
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
const BUDDY_RULE_PROPOSALS_MAX = 16;

/** Whether a session path is a proposal file. */
export const isBuddyProposalPath = (path: string): boolean =>
  path === BUDDY_SETTINGS_PROPOSAL_PATH ||
  (path.startsWith(BUDDY_RULE_PROPOSALS_DIR) && path.endsWith(PROPOSAL_FILE_SUFFIX) && !path.slice(BUDDY_RULE_PROPOSALS_DIR.length).includes("/"));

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
const buddyRuleProposalSchema = automationRuleEditableSchema
  .extend({ chatId: typeIdSchema(ID_PREFIX.chat).nullable() })
  .refine((rule) => BUDDY_OFFERED_TRIGGERS.includes(rule.trigger.type), { error: "the buddy is not offered this trigger", path: ["trigger"] });
type BuddyRuleProposal = z.output<typeof buddyRuleProposalSchema>;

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

type AllowedSection = keyof typeof BUDDY_SETTINGS_ALLOWLIST;

/** One proposed setting change: a section, a key in it and the value it would hold. */
const settingChangeSchema = z.strictObject({ section: z.string(), key: z.string(), value: z.json() });
const settingsProposalSchema = z.strictObject({ changes: z.array(settingChangeSchema).min(1) });

/** An allowlisted setting change, checked against the setting's own schema. */
interface BuddySettingChange {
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
function buddySettingRefusal(change: z.output<typeof settingChangeSchema>): string | null {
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

/** The sprite sheet's animation rows (the `codex-pet-v1` atlas contract), one per state. */
export const BUDDY_SPRITE_ROWS = ["idle", "running-right", "running-left", "waving", "jumping", "failed", "waiting", "running", "review"] as const;
export type BuddySpriteRow = (typeof BUDDY_SPRITE_ROWS)[number];

/** The moods a host event can set. `content` is where every mood settles. */
export const BUDDY_MOODS = ["content", "working", "curious", "excited", "playful", "proud", "queasy", "grumpy", "anxious"] as const;
export type BuddyMood = (typeof BUDDY_MOODS)[number];

/** Each mood's priority (a lower one waits out a higher one's hold) and the sprite row it shows. */
export const BUDDY_MOOD_DEFS = {
  content: { priority: 1, row: "idle" },
  working: { priority: 2, row: "running" },
  curious: { priority: 2, row: "waiting" },
  grumpy: { priority: 2, row: "review" },
  excited: { priority: 3, row: "jumping" },
  playful: { priority: 3, row: "running-right" },
  proud: { priority: 4, row: "waving" },
  queasy: { priority: 4, row: "failed" },
  anxious: { priority: 5, row: "failed" },
} as const satisfies Record<BuddyMood, { readonly priority: number; readonly row: BuddySpriteRow }>;

const MOOD_HOLD_MINUTES = 2;
const MOOD_DECAY_MINUTES = 15;
/** A new mood of lower priority waits this long after the last one landed. */
export const BUDDY_MOOD_HOLD_MS = MOOD_HOLD_MINUTES * MS_PER_MINUTE;
/** With no new host event for this long, a mood settles to `content`. */
export const BUDDY_MOOD_DECAY_MS = MOOD_DECAY_MINUTES * MS_PER_MINUTE;
/** With no host event and no visit for this long, and no build running, the buddy is asleep. Asleep has no sprite
 *  row of its own, so it shows the idle row. */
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

/** The form's stage, from the sum of the stats: stage 1 at the first total, stage 2 at the second. */
const STAGE_ONE_TOTAL = 200;
const STAGE_TWO_TOTAL = 350;
export const BUDDY_FORM_STAGE_TOTALS = [STAGE_ONE_TOTAL, STAGE_TWO_TOTAL] as const;

/** How a build ended, as the companion remembers it: the loop's own ends, a thrown build and a cancel. */
export const BUDDY_BUILD_OUTCOMES = ["replied", "step-limit", "capped", "failed-checks", "failed", "cancelled"] as const;
export type BuddyBuildOutcome = (typeof BUDDY_BUILD_OUTCOMES)[number];

/** The hatch form's choices; both are optional, and they apply at the first hatch only. */
export const buddyHatchFormSchema = z.strictObject({
  name: z.string().trim().min(1).max(BUDDY_NAME_MAX).optional(),
  temperament: z.enum(BUDDY_TEMPERAMENTS).optional(),
});
export type BuddyHatchForm = z.infer<typeof buddyHatchFormSchema>;

/** The companion as the pane shows it, worked out from the stored state when it is read. */
export interface BuddyCompanionView {
  readonly name: string | null;
  readonly temperament: BuddyTemperament;
  readonly mood: BuddyMood;
  readonly row: BuddySpriteRow;
  readonly asleep: boolean;
  readonly stats: BuddyStats;
  readonly bond: { readonly xp: number; readonly tier: BuddyBondTier; readonly nextTierXp: number | null };
  /** The form follows the strongest stat; its stage follows the total. */
  readonly form: { readonly stat: BuddyStat; readonly stage: number };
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
  mood: z.enum(BUDDY_MOODS),
  row: z.enum(BUDDY_SPRITE_ROWS),
  asleep: z.boolean(),
  stats: statsSchema,
  bond: z.strictObject({ xp: z.int(), tier: z.enum(BUDDY_BOND_TIERS), nextTierXp: z.int().nullable() }),
  form: z.strictObject({ stat: z.enum(BUDDY_STATS), stage: z.int() }),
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
