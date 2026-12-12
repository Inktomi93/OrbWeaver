// @orb/contracts/preset — generation config: the `PromptConfig` blob, its lift chain, user-intent
// generation knobs, guided-actions config, custom parameters, and ST/neo preset serde. NOT the macro
// catalog: the ONE catalog is the `@orb/kit/macro` registry+metadata pair, and every consumer (the macro
// browser, the `{{ }}` autocomplete) derives from it — a contracts-side copy here would be a second home,
// redundant and consumer-less.
// preset = GENERATION config, NOT the connection (`{api, source, model}` is `contracts/connection`'s axis).
//
// Sibling modules (D15 directory-module law: internals flat, this index re-exports):
//   • prose.ts — the per-PRESET PROSE-1 slot table; the ONE home for the BYTES of every guided-action
//     template + format string this file's schema defaults read.
//   • response-cache.ts — the complete-response-replay settings (bounds + schema).
//   • owner-ops.ts — the owner-operation types other domains inject (the preset domain implements them).
//   • portability.ts — the preset import outcome exposed by transport.
//   • controls.ts — the preset control registry and every list derived from it (kind, scope, capability gate).

import { everyRow, isPlainObject } from "@orb/kit/guards";
import type { Branded, ModelId, PresetId, UserId } from "@orb/kit/ids";
import { brandedId, ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { MAX_INJECTION_DEPTH } from "@orb/kit/injection";
import { parseJsonText } from "@orb/kit/json";
import type { UserMacroDef, UserMacroInputValue } from "@orb/kit/macro";
import { MACRO_ARG_TYPES, MACRO_NAME_RE, USER_MACRO_INPUT_KINDS } from "@orb/kit/macro";
import type { MessageRole } from "@orb/kit/message-role";
import { MESSAGE_ROLES } from "@orb/kit/message-role";
import { readOwnKey } from "@orb/kit/objects";
import type { RegexPass, RegexTarget } from "@orb/kit/regex";
import { stableStringify } from "@orb/kit/stable-stringify";
import { z } from "zod";
import type { GenerationCapability, ResolveChatCapabilityParams, ResolvedCacheConnectionView, RouteKey } from "#inference";
import {
  capabilityTargetSchema,
  EFFORT_LEVELS,
  REASONING_DISPLAY_MODES,
  REASONING_EXECUTION_MODES,
  routeKeySchema,
  samplerOrderSchema,
  userRoleHandlingSchema,
  VERBOSITY_LEVELS,
} from "#inference";
import type { ProseOverrides, ProseSlotId } from "#prose-slot";
import { hasProseToken, proseOverridesSchema, proseOverridesViewSchema } from "#prose-slot";
import type { VersionedParseIssue } from "#versioned-config";
import { defineVersionedConfig, liftConfigForward } from "#versioned-config";
import type { VisibleRoomRef } from "../chat/visible-rooms.ts";
import { visibleRoomRefSchema } from "../chat/visible-rooms.ts";
import type { ImportFieldNote } from "../import/field-note.ts";
import type { CachePolicy } from "../inference/cache-policy.ts";
import { cachePolicySchema } from "../inference/cache-policy.ts";
import { logprobDepthSchema, SAMPLING_RANGE_KNOBS, WHOLE_CONTEXT_WINDOW } from "../inference/capability/generation.ts";
import { declaredParamValuesSchema, declaredParamValuesWriteSchema } from "../inference/capability/override.ts";
import type { ResolvedWarning } from "../inference/warnings.ts";
import { emittedWarningSchema } from "../inference/warnings.ts";
import { PRESET_SCHEMA_KIND } from "../portability/envelope.ts";
import type { RegexScriptCard, StRegexScriptFields } from "../regex/schemas.ts";
import type { VersionedParseFailure } from "../versioned-config/index.ts";
import { versionedParseFailureSchema } from "../versioned-config/index.ts";
import type { WordEntry } from "../word-lists/index.ts";
import {
  WORD_EFFECT_BAN,
  WORD_EFFECT_MAX,
  WORD_LISTS_ATTACHED_MAX,
  WORD_PHRASE_MAX,
  wordEntrySchema,
  wordListNameSchema,
  wordPhraseKey,
} from "../word-lists/index.ts";
import type { PresetCarriage } from "./carriage.ts";
import { presetCarriageSchema } from "./carriage.ts";
import type { PresetControlField, RolePresetField } from "./controls.ts";
import { controlApplies, PRESET_CONTROLS, ROLE_PRESET_FIELDS } from "./controls.ts";
import { PRESET_COMPACTION_SLOT_ID, PRESET_PROSE_SLOTS } from "./prose.ts";
import { responseCacheSettingsSchema } from "./response-cache.ts";

export * from "./carriage.ts";
export type { CapabilityKnob } from "./controls.ts";
export { carrierOf, isSamplerControl, statesKnob } from "./controls.ts";
export {
  PRESET_FORMAT_SLOT_IDS,
  PRESET_GREETING_TRANSFORM_PROSE_SLOTS,
  PRESET_PROSE_SLOTS,
  PRESET_REWRITE_TOGGLE_PROSE_SLOTS,
} from "./prose.ts";
export * from "./response-cache.ts";

const MAX_NAME_LENGTH = 200;
const MIN_ID_LENGTH = 1;
const MAX_TEXT_LENGTH = 100_000; // literal content + marker template (may carry {{macros}})
const MAX_SECTIONS = 500;
const MAX_VARIABLES = 200;
const MAX_CHOICE_OPTIONS = 200;
const MIN_CHOICE_OPTIONS = 1;
const MAX_CHOICE_LABEL_LENGTH = 500;
const MAX_CHOICE_VALUE_LENGTH = 10_000;
const MIN_QUESTION_LENGTH = 1;
const MAX_QUESTION_LENGTH = 2000;
const MAX_SEPARATOR_LENGTH = 64;

// The deploy's OWN `CLAUDE_CODE_*` pins — the isolation set the subprocess builder writes
// (`ISOLATION_PINS` in `packages/inference/src/backends/agent-sdk/env.ts`, which is typed BY this tuple, so the two
// cannot drift) plus the project-memory suppression each builder sets. THE NAMES LIVE HERE, IN CONTRACTS,
// BECAUSE THE WRITE SCHEMA MUST REFUSE THEM: they sit inside the `CLAUDE_*` namespace the hatch
// admits, so an allowlist that stopped at the namespace let a preset re-enable auto-memory, background
// tasks, cron, the full system prompt, project-memory injection or the cache-churning attribution header inside
// the RP subprocess — or UNSET any of them with `null`. Their VALUES stay in the server: what the pin is
// set to is a deploy decision, only WHICH NAMES are host-owned is shared vocabulary.
const CLAUDE_ISOLATION_PIN_KEYS = [
  "CLAUDE_CODE_DISABLE_1M_CONTEXT",
  "CLAUDE_CODE_DISABLE_AUTO_MEMORY",
  "CLAUDE_CODE_SIMPLE_SYSTEM_PROMPT",
  "CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS",
  "CLAUDE_CODE_DISABLE_BACKGROUND_TASKS",
  "CLAUDE_CODE_DISABLE_CRON",
  "CLAUDE_CODE_DISABLE_FILE_CHECKPOINTING",
  "CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS",
  "CLAUDE_CODE_DISABLE_ATTACHMENTS",
  "CLAUDE_CODE_DISABLE_ADVISOR_TOOL",
  "CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY",
  "CLAUDE_CODE_DISABLE_AGENT_VIEW",
  "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
  "CLAUDE_CODE_ATTRIBUTION_HEADER",
] as const;
/** The pin names the server's `ISOLATION_PINS` record is keyed by — a missing or extra pin is a tsc error. */
export type ClaudeIsolationPinKey = (typeof CLAUDE_ISOLATION_PIN_KEYS)[number];
/** The child env's project-memory suppression, which the env builder sets itself. */
export const CLAUDE_DISABLE_CLAUDE_MDS_ENV = "CLAUDE_CODE_DISABLE_CLAUDE_MDS";
/** Every `CLAUDE_*` name a preset may neither set nor unset: the isolation pins plus the project-memory
 *  suppression (set per-builder rather than through the pin record, hence the append). */
const HOST_OWNED_CLAUDE_ENV_KEYS = [...CLAUDE_ISOLATION_PIN_KEYS, CLAUDE_DISABLE_CLAUDE_MDS_ENV] as const;

/** The documented headless subscription credential env (`claude setup-token`). */
export const CLAUDE_OAUTH_TOKEN_ENV = "CLAUDE_CODE_OAUTH_TOKEN";
/** The other auth, identity, routing and config-directory names the agent SDK child's environment owns. */
export const ANTHROPIC_API_KEY_ENV = "ANTHROPIC_API_KEY";
export const ANTHROPIC_AUTH_TOKEN_ENV = "ANTHROPIC_AUTH_TOKEN";
export const ANTHROPIC_BASE_URL_ENV = "ANTHROPIC_BASE_URL";
const ANTHROPIC_IDENTITY_TOKEN_ENV = "ANTHROPIC_IDENTITY_TOKEN";
const ANTHROPIC_IDENTITY_TOKEN_FILE_ENV = "ANTHROPIC_IDENTITY_TOKEN_FILE";
const ANTHROPIC_SERVICE_ACCOUNT_ID_ENV = "ANTHROPIC_SERVICE_ACCOUNT_ID";
export const CLAUDE_CONFIG_DIR_ENV = "CLAUDE_CONFIG_DIR";
/** The runtime knob that caps the context a turn runs under; the runtime refuses it beside auto-compaction off. */
export const CLAUDE_MAX_CONTEXT_TOKENS_ENV = "CLAUDE_CODE_MAX_CONTEXT_TOKENS";
export const ANTHROPIC_CONFIG_DIR_ENV = "ANTHROPIC_CONFIG_DIR";
const ANTHROPIC_DEFAULT_OPUS_MODEL_ENV = "ANTHROPIC_DEFAULT_OPUS_MODEL";
const ANTHROPIC_DEFAULT_SONNET_MODEL_ENV = "ANTHROPIC_DEFAULT_SONNET_MODEL";
const ANTHROPIC_DEFAULT_HAIKU_MODEL_ENV = "ANTHROPIC_DEFAULT_HAIKU_MODEL";

/**
 * The credential, identity, routing and host-credential variables the bundled runtime reads, named from its 0.3.306
 * binary. The child env builder pins every one unset after every other layer and then writes the connection's own
 * credential, and a preset can neither set nor unset one (D372).
 * @remarks Not the control that keeps an unnamed variable out: the child env is built only from allowlists (the host
 * baseline and {@link CLAUDE_RUNTIME_ENV_KNOBS}), so a name a later runtime adds still never arrives. This list is the
 * second control, and a runtime upgrade re-reads the binary for it.
 */
export const CLAUDE_CHILD_PINNED_ENV_KEYS = [
  // Credentials and the identity they sign in as.
  ANTHROPIC_API_KEY_ENV,
  ANTHROPIC_AUTH_TOKEN_ENV,
  CLAUDE_OAUTH_TOKEN_ENV,
  ANTHROPIC_IDENTITY_TOKEN_ENV,
  ANTHROPIC_IDENTITY_TOKEN_FILE_ENV,
  ANTHROPIC_SERVICE_ACCOUNT_ID_ENV,
  "ANTHROPIC_AWS_API_KEY",
  "ANTHROPIC_FOUNDRY_API_KEY",
  "ANTHROPIC_FOUNDRY_AUTH_TOKEN",
  "ANTHROPIC_ENVIRONMENT_KEY",
  "ANTHROPIC_WORK_SECRET",
  "ANTHROPIC_ORGANIZATION_ID",
  "CLAUDE_API_KEY",
  "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR",
  "CLAUDE_CODE_OAUTH_REFRESH_TOKEN",
  "CLAUDE_CODE_OAUTH_CLIENT_ID",
  "CLAUDE_CODE_OAUTH_SCOPES",
  "CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR",
  "CLAUDE_CODE_SESSION_ACCESS_TOKEN",
  "CLAUDE_CODE_GATEWAY_TOKEN",
  "CLAUDE_CODE_GATEWAY_TOKEN_FILE_DESCRIPTOR",
  "CLAUDE_CODE_WEBSOCKET_AUTH_FILE_DESCRIPTOR",
  "CLAUDE_CODE_CLIENT_CERT",
  "CLAUDE_CODE_CLIENT_KEY",
  "CLAUDE_CODE_CLIENT_KEY_PASSPHRASE",
  "CLAUDE_CODE_HFI_BEARER_TOKEN",
  "CLAUDE_TRUSTED_DEVICE_TOKEN",
  "CLAUDE_SESSION_INGRESS_TOKEN_FILE",
  "CLAUDE_BRIDGE_OAUTH_TOKEN",
  "CLAUDE_CODE_ACCOUNT_UUID",
  "CLAUDE_CODE_ORGANIZATION_UUID",
  // Where requests and sign-ins go: base URLs, sockets, headers, proxies, certificates and the backend switches.
  ANTHROPIC_BASE_URL_ENV,
  "ANTHROPIC_API_HOST",
  "ANTHROPIC_UNIX_SOCKET",
  "ANTHROPIC_CUSTOM_HEADERS",
  "ANTHROPIC_BEDROCK_BASE_URL",
  "ANTHROPIC_BEDROCK_MANTLE_BASE_URL",
  "ANTHROPIC_VERTEX_BASE_URL",
  "ANTHROPIC_VERTEX_PROJECT_ID",
  "ANTHROPIC_FOUNDRY_BASE_URL",
  "ANTHROPIC_FOUNDRY_RESOURCE",
  "ANTHROPIC_AWS_BASE_URL",
  "ANTHROPIC_GOOGLE_CLOUD_BASE_URL",
  "ANTHROPIC_GOOGLE_CLOUD_PROJECT",
  "CLAUDE_CODE_API_BASE_URL",
  "CLAUDE_CODE_CUSTOM_OAUTH_URL",
  "CLAUDE_LOCAL_OAUTH_API_BASE",
  "CLAUDE_LOCAL_OAUTH_APPS_BASE",
  "CLAUDE_LOCAL_OAUTH_CONSOLE_BASE",
  "CLAUDE_AI_AUTHORIZE_URL",
  "CLAUDE_AI_HOST",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "CLAUDE_CODE_USE_GATEWAY",
  "CLAUDE_CODE_USE_MANTLE",
  "CLAUDE_CODE_USE_ANTHROPIC_AWS",
  "CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD",
  "CLAUDE_CODE_SKIP_BEDROCK_AUTH",
  "CLAUDE_CODE_SKIP_VERTEX_AUTH",
  "CLAUDE_CODE_SKIP_FOUNDRY_AUTH",
  "CLAUDE_CODE_SKIP_MANTLE_AUTH",
  "CLAUDE_CODE_SKIP_ANTHROPIC_AWS_AUTH",
  "CLAUDE_CODE_SKIP_ANTHROPIC_GOOGLE_CLOUD_AUTH",
  "CLAUDE_CODE_PROXY_URL",
  "CLAUDE_CODE_HTTP_PROXY",
  "CLAUDE_CODE_HTTPS_PROXY",
  "CLAUDE_CODE_PROXY_HOST",
  "CLAUDE_CODE_PROXY_RESOLVES_HOSTS",
  "CLAUDE_CODE_PROXY_AUTHENTICATE",
  "CLAUDE_CODE_ENABLE_PROXY_AUTH_HELPER",
  "CLAUDE_CODE_CERT_STORE",
  // A credential the host hands over: a host file whose `env` the runtime applies, or another variable to read.
  "CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST",
  "CLAUDE_CODE_HOST_CREDS_FILE",
  "CLAUDE_CODE_HOST_AUTH_ENV_VAR",
  "CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH",
  "CLAUDE_CODE_SDK_HAS_OAUTH_REFRESH",
  "CLAUDE_CODE_FORCE_WINDOWS_CREDMAN",
] as const;

/** Every key the agent SDK child's environment owns (D8): the host-owned names above, every credential, identity,
 *  routing and host-credential name ({@link CLAUDE_CHILD_PINNED_ENV_KEYS}), the config directory and model selection. A
 *  preset can neither set nor unset one, and the server's boot scrub deletes each from its own environment, so no
 *  process it starts outside that child inherits one. */
export const RESERVED_CLAUDE_ENV_KEYS = [
  ...HOST_OWNED_CLAUDE_ENV_KEYS,
  ...CLAUDE_CHILD_PINNED_ENV_KEYS,
  CLAUDE_CONFIG_DIR_ENV,
  ANTHROPIC_CONFIG_DIR_ENV,
  ANTHROPIC_DEFAULT_OPUS_MODEL_ENV,
  ANTHROPIC_DEFAULT_SONNET_MODEL_ENV,
  ANTHROPIC_DEFAULT_HAIKU_MODEL_ENV,
] as const;

// A preset value reaches the Agent SDK CHILD PROCESS, which runs tools as the host, and a preset crosses users through
// a gift and a file import — so `claudeEnv` is a process-execution and credential boundary, not ordinary advanced
// tuning, and it admits a CLOSED LIST of knob names (D372). Both wider shapes fail: a deny set never carries `PATH`,
// `HOME`, `SHELL`, `TMPDIR`, `LD_AUDIT` or whatever the next runtime adds, and the whole `CLAUDE_*` namespace lets a preset
// hand the child another credential, a host credential file or another backend, which the runtime reads in that
// namespace. Every knob below is one the bundled runtime reads and none names a credential, a route or a host file.
// Matching is CASE-SENSITIVE because POSIX environment keys are. The write schema and the child env builder read this
// one list (validation plus defense in depth).
/** The runtime knobs a preset's `claudeEnv` may set or unset: the thinking, output, context and compaction knobs the
 *  typed `UserIntent` fields feed, and the thinking budget they do not model. */
export const CLAUDE_RUNTIME_ENV_KNOBS = [
  "CLAUDE_CODE_DISABLE_THINKING",
  "MAX_THINKING_TOKENS",
  "CLAUDE_CODE_MAX_OUTPUT_TOKENS",
  CLAUDE_MAX_CONTEXT_TOKENS_ENV,
  "DISABLE_AUTO_COMPACT",
  "CLAUDE_AUTOCOMPACT_PCT_OVERRIDE",
] as const;
const CLAUDE_RUNTIME_ENV_KNOB_SET: ReadonlySet<string> = new Set<string>(CLAUDE_RUNTIME_ENV_KNOBS);

export function isAllowedClaudeRuntimeEnvKey(key: string): key is (typeof CLAUDE_RUNTIME_ENV_KNOBS)[number] {
  return CLAUDE_RUNTIME_ENV_KNOB_SET.has(key);
}

const claudeEnvSchema = z.record(z.string(), z.string().nullable()).superRefine((env, ctx): void => {
  for (const key of Object.keys(env)) {
    if (!isAllowedClaudeRuntimeEnvKey(key)) {
      ctx.addIssue({ code: "custom", path: [key], message: "unsafe runtime environment key is forbidden (only Claude runtime knobs may be set here)" });
    }
  }
});

// Where a params blob carries the hatch, as an import note names it.
const CLAUDE_ENV_FIELD = "params.advanced.claudeEnv";
const REFUSED_CLAUDE_ENV_REASON = "a preset may set only the Claude runtime knobs, so this environment variable was left out";

// The hatch object inside a params blob that is not yet parsed, or undefined when the blob carries none.
function storedClaudeEnv(params: unknown): Record<string, unknown> | undefined {
  if (!isPlainObject(params)) {
    return;
  }
  const advanced = params["advanced"];
  if (!isPlainObject(advanced)) {
    return;
  }
  const env = advanced["claudeEnv"];
  return isPlainObject(env) ? env : undefined;
}

/** Each `claudeEnv` name in a stored or imported config the hatch refuses, as an import note. Names only: a value can be a
 *  secret. */
function refusedClaudeEnvNotes(config: unknown): ImportFieldNote[] {
  const env = storedClaudeEnv(isPlainObject(config) ? config["params"] : undefined);
  return env === undefined
    ? []
    : Object.keys(env)
        .filter((key) => !isAllowedClaudeRuntimeEnvKey(key))
        .map((key) => ({ field: `${CLAUDE_ENV_FIELD}.${key}`, reason: REFUSED_CLAUDE_ENV_REASON }));
}

// A stored or imported params blob with every refused hatch name dropped and the rest kept as stored. A name the write
// schema refuses today could be stored by an older build, and refusing it on read would take every other knob of the
// preset down with it; the write door still refuses it.
function withoutRefusedClaudeEnv(params: unknown): unknown {
  const env = storedClaudeEnv(params);
  if (env === undefined || !isPlainObject(params) || !isPlainObject(params["advanced"])) {
    return params;
  }
  const kept = Object.fromEntries(Object.entries(env).filter(([key]) => isAllowedClaudeRuntimeEnvKey(key)));
  return { ...params, advanced: { ...params["advanced"], claudeEnv: kept } };
}
// Where a params blob carries the server-parameter values, as an import note names it.
const SERVER_PARAMS_FIELD = "params.serverParams";

/** An imported config with each server-parameter value or key past a bound the save door meets dropped, and a note per
 *  drop. The save door's own check names the offenders, so the import restates no bound. Every other value stays: a
 *  file is never refused over one. The note names the field and the bound, never the value. */
function withoutOverBoundServerParams(config: unknown): { readonly config: unknown; readonly notes: ImportFieldNote[] } {
  const params = isPlainObject(config) ? config["params"] : undefined;
  const values = isPlainObject(params) ? params["serverParams"] : undefined;
  if (!(isPlainObject(config) && isPlainObject(params) && isPlainObject(values))) {
    return { config, notes: [] };
  }
  const over = new Map<string, string>();
  for (const { code, path, message } of declaredParamValuesWriteSchema.safeParse(values).error?.issues ?? []) {
    const [key] = path;
    if (code === "custom" && typeof key === "string" && !over.has(key)) {
      over.set(key, message);
    }
  }
  if (over.size === 0) {
    return { config, notes: [] };
  }
  const kept = Object.fromEntries(Object.entries(values).filter(([key]) => !over.has(key)));
  return {
    config: { ...config, params: { ...params, serverParams: kept } },
    notes: [...over].map(([key, message]) => ({ field: `${SERVER_PARAMS_FIELD}.${key}`, reason: `${message}, so this server parameter was left out` })),
  };
}

/** The cap on an authored TURN-INJECTION TEMPLATE — the ONE number for that whole class (owner ruling).
 *  Two schemas wear it and they are the same kind of thing: a `formatStrings` slot and a
 *  `guidedActions.*.prompt` are both macro-carrying text spliced into a turn, and both reach the preset row and
 *  the model wire. One number, one spelling: a second spelling of one cap is the drift this constant prevents.
 *
 *  EXPORTED because the editor must wear it: `formatStringsSchema` is also the READ path (`parsePromptConfig`
 *  degrades a failed parse to DEFAULT_PROMPT_CONFIG), so an over-cap format string is not a bounced field —
 *  it is the whole preset reading as defaults. Every field caps and counts off THIS number rather than
 *  re-spelling it (the `PROSE_MAX_CHARS` precedent).
 *
 *  NOT the cap for every authored string in this file, and deliberately so: the tiers below it are real
 *  (a section's literal content genuinely needs `MAX_TEXT_LENGTH`; a name needs `MAX_NAME_LENGTH`). This one
 *  names a CLASS, not a file-wide maximum. */
export const MAX_INJECTION_TEMPLATE_LENGTH = 10_000;
const MIN_INJECT_DEPTH = 0;
const INJECT_ORDER_MIN = -1_000_000;
const INJECT_ORDER_MAX = 1_000_000;

// ══════════════════════════════════════════════════════════════════════════════════════════════════
// UserIntent — the preset-facing, cross-runner, model-agnostic generation snapshot (PromptConfig.params)
// ══════════════════════════════════════════════════════════════════════════════════════════════════

// ══════════════════════════════════════════════════════════════════════════════════════════════════
// Side-generation postures — each background task's own sampling (D304).
// ══════════════════════════════════════════════════════════════════════════════════════════════════
//
// A side-generation call resolves its sampling through `@orb/inference`'s `resolveSideGenSampling`: the
// role's preset params (`RolePresetParams`) win per knob, and this posture fills only the knobs they leave
// unset. Under task defaults there are no preset params, so the posture is the whole answer. Each entry carries
// its reason (a summary is not creative writing; a name is not prose). Retune a posture here, never at a call site.
const SIDE_GEN_KINDS = [
  "arbiter",
  "quiet_generate",
  "extract_quiet",
  "compaction",
  "distill",
  "analyze",
  "greeting_studio",
  "autobg",
  "rule_analysis",
  "caption",
  "refine_score",
  "refine_rewrite",
  "refine_analyze",
  "schema_forge",
  "theme_name",
  "memory_digest",
  "buddy_memory",
  "buddy_soul",
  "buddy_compaction",
  "buddy_hatch_lock",
  "buddy_reaction",
] as const satisfies readonly string[];
export type SideGenKind = (typeof SIDE_GEN_KINDS)[number];

/** A side-generation floor posture — the sampling knobs a side-gen call runs at ABSENT a preset
 *  override. Every field optional: an ABSENT field means "the runner/backend default stands" (caption's
 *  empty posture is the honest encoding of a call that passed nothing). `maxOutputTokens` (not `maxTokens`)
 *  matches the `userIntentSchema` vocabulary, which the summarize role's options also speak. `effort` is the
 *  reasoning floor: it stands only when the preset sets neither effort nor a thinking budget. */
export interface SideGenPosture {
  readonly temperature?: number;
  readonly maxOutputTokens?: number;
  readonly effort?: IntentEffortLevel;
}

// Thinking is paid out of the output cap, so a short classify or extract budget pins reasoning off: a model that
// thinks first spends the whole cap and returns nothing.
const NO_REASONING = "none" satisfies IntentEffortLevel;

export const SIDE_GEN_POSTURES = {
  // Smart arbitration: a deterministic-ish classify (pick ONE next speaker). The budget is one name plus a margin:
  // a reasoning or verbose model emptied out at 24 (the roster-validating parse + fallback stay strict).
  arbiter: { temperature: 0.2, maxOutputTokens: 128, effort: NO_REASONING },
  // Quiet (non-canon) generation: near-deterministic + bounded — a summary/marker is not creative writing.
  quiet_generate: { temperature: 0.3, maxOutputTokens: 1024 },
  // Imagery quiet keyword-extraction: low temp for a near-deterministic extraction, a budget sized for a
  // keyword list, not prose.
  extract_quiet: { temperature: 0.4, maxOutputTokens: 320, effort: NO_REASONING },
  // Managed-compaction marker: low-temp + bounded (a faithful summary, not creative writing). The encoding
  // carries NO `maxOutputTokens`: the quiet_generate floor supplies the length.
  compaction: { temperature: 0.3 },
  // Library distillation (card → filterable facets): near-deterministic guided decode, a budget sized for
  // the compact structured payload.
  distill: { temperature: 0.2, maxOutputTokens: 512, effort: NO_REASONING },
  // Library analysis (compare narrative + askCard answer): a grounded read over a precomputed diff / recent
  // scenes — a short, grounded structured answer. Both analyze calls share this posture (identical today:
  // 0.3 / 400 out for each); if the two budgets ever diverge, split into two kinds.
  analyze: { temperature: 0.3, maxOutputTokens: 400, effort: NO_REASONING },
  // Greeting studio bounded completion: a bounded transform of a base greeting, not an open creative turn —
  // mirrors the quiet_generate floor (temp 0.3, 1024 out).
  greeting_studio: { temperature: 0.3, maxOutputTokens: 1024 },
  // Automation /autobg background pick: a deterministic classify (pick ONE background name from a list) —
  // a tiny output budget because we want a name, nothing else.
  autobg: { temperature: 0.2, maxOutputTokens: 32, effort: NO_REASONING },
  // Automation `run_analysis` quiet pass (S5/C1): a bounded schema-constrained analysis payload (arc/twists/
  // guidance/lore ops), not creative prose — the quiet_generate floor's class (temp 0.3, 1024 out).
  rule_analysis: { temperature: 0.3, maxOutputTokens: 1024 },
  // Vision caption / avatar analysis: near-deterministic classification with a budget sized for the
  // sentence plus sixteen short structured fields. This IS the avatar analysis call's floor, and its own home.
  caption: { temperature: 0.2, maxOutputTokens: 512, effort: NO_REASONING },
  // ── Refinery stage postures (R1; study §5.3's values). The caller is always the card owner, so the owner's
  //    Utility-role preset always applies (no mixed-owner batch arm here). ──
  // Score: near-deterministic critique, budgeted for the per-field payload (bigger than distill's facets).
  refine_score: { temperature: 0.2, maxOutputTokens: 768, effort: NO_REASONING },
  // Rewrite: the one CREATIVE stage — card prose, the largest budget of the three.
  refine_rewrite: { temperature: 0.7, maxOutputTokens: 2048 },
  // Analyze: a grounded drift comparison — short, structured, near-deterministic.
  refine_analyze: { temperature: 0.3, maxOutputTokens: 512, effort: NO_REASONING },
  // Schema DESIGN (refinery SF — the NL design §4.6): a near-deterministic structural artifact, never
  // prose. The budget is 2 048, not 768: the design language emits one verbose ROW per
  // leaf field, and the hosted wire serves it in the all-required shape (every unset knob an explicit
  // `null`), which measured ~1 500 tokens for a four-field design. 768 truncated it —
  // `finish_reason:"length"`, i.e. a failed forge that looked like a bad model.
  schema_forge: { temperature: 0.2, maxOutputTokens: 2048 },
  // Theme-cluster naming (discovery): a two-to-four-word label for a keyword set — deterministic-ish, tiny.
  theme_name: { temperature: 0.3, maxOutputTokens: 24, effort: NO_REASONING },
  // Memory digest and consolidation: a bounded summary. The token guard reserves this same output budget when
  // it fits the input, so the request and the fit cannot disagree. Temperature stays the model's default.
  memory_digest: { maxOutputTokens: 1024 },
  // The familiar's fact extraction reads facts off a transcript: cold, because a hotter sample can return an empty
  // list on a session full of plain facts.
  buddy_memory: { temperature: 0.2 },
  // The familiar's hatch soul is invented: hot, because a cold sample gives every companion of a temperament the same
  // name. Stated rather than left to the server, whose own default may run cold.
  buddy_soul: { temperature: 1 },
  // The familiar's compaction summary is a faithful structured read of its own session: cold, as fact extraction is.
  buddy_compaction: { temperature: 0.2 },
  // The hatch lock restates the user's brief as countable facts: cold, so it adds no features the user did not ask for.
  buddy_hatch_lock: { temperature: 0.3, effort: NO_REASONING },
  // A reaction is a creative spoken line about a host event: warm enough to vary between events, under the soul's
  // invention because the event, not the model, supplies the moment.
  buddy_reaction: { temperature: 0.8 },
} as const satisfies Record<SideGenKind, SideGenPosture>;

/** The preset's effort vocabulary: the model's {@link EFFORT_LEVELS} and `none`, the Reasoning switch's off. */
export const INTENT_EFFORT_LEVELS = ["none", ...EFFORT_LEVELS] as const;
export type IntentEffortLevel = (typeof INTENT_EFFORT_LEVELS)[number];
const intentEffortLevelSchema = z.enum(INTENT_EFFORT_LEVELS) satisfies z.ZodType<IntentEffortLevel>;

// Compaction is a SAFETY property (owner ruling): a chat may never error from context growth, so turning
// compaction OFF is not an option — you control WHICH ENGINE compacts (auto = the SDK's native compaction;
// managed = OURS, a durable portable LINEAR marker via the chat's own model), never whether it happens.
export const COMPACTION_MODES = ["auto", "managed"] as const;
export type CompactionMode = (typeof COMPACTION_MODES)[number];

// What a reply may CARRY: `text+image` asks a model whose capability says
// `output.modalities ∋ image` to answer with interleaved pictures (the funnel emits `modalities` on the wire
// only then; on a text-only model the knob drops with `sampling_knob_dropped`). GLOBAL like every gen
// setting (D154) — the per-room desire is a recorded fork (F23), not a knob.
const REPLY_MEDIA = ["text", "text+image"] as const;

// REASONING CARRY — how much of the model's OWN prior thinking rides back into the
// next request. ORDERED, and the order is the point: `capability.reasoning.replay` gates the rungs from the
// top, so a wire that accepts nothing drops the knob to `off` while a wire that accepts prose still honours
// both rungs (in prose form). Replay scope and display are INDEPENDENT axes: conflating them is the defect
// (splitting the panels is not the fix).
//   • `off`          — never replay. The default: most providers advise against cross-turn replay.
//   • `tool-chain`   — replay within the ACTIVE tool chain only — a tool chain is ONE logical turn, and a model
//                      that signed its thinking loses verified reasoning every hop without it (a CORRECTNESS
//                      property).
//   • `conversation` — additionally replay prior TURNS' thinking, materialized onto their assistant rows.
// GLOBAL and preset-owned like every gen setting (D154).
export const CARRY_REASONING_MODES = ["off", "tool-chain", "conversation"] as const;
export type CarryReasoning = (typeof CARRY_REASONING_MODES)[number];

/** The rung an absent `carryReasoning` reads as — stated once so the funnel and the panel agree. */
export const CARRY_REASONING_DEFAULT: CarryReasoning = "off";

const TEMPERATURE_MIN = 0;
// The local servers take any temperature (llama.cpp clamps only below at 0, KoboldCpp not at all), and the
// high-temperature-plus-min-p recipe runs above 2; a hosted model's own range still clamps it at the funnel.
const TEMPERATURE_MAX = 5;
const TOP_P_MIN = 0;
const TOP_P_MAX = 1;
const MIN_P_MIN = 0;
const MIN_P_MAX = 1;
const TOP_A_MIN = 0;
const TOP_A_MAX = 1;
const PENALTY_MIN = -2;
const PENALTY_MAX = 2;
const REPETITION_PENALTY_MIN = 0;
const REPETITION_PENALTY_MAX = 2;
const PROBABILITY_MIN = 0;
const PROBABILITY_MAX = 1;
// The local-server samplers' bounds (llama.cpp `server-schema.cpp`, KoboldCpp `koboldcpp.py` `generate()`):
// the DRY base below 1 is replaced by the server's default, Mirostat has three modes (0 = off), and the
// smoothing curve's neutral value is 1. Every other new knob is a non-negative magnitude.
const DRY_BASE_MIN = 1;
const MIROSTAT_MODE_MAX = 2;
const SMOOTHING_CURVE_MIN = 1;
// Adaptive-P's decay is an EMA weight below 1 (llama.cpp hard-limits it to 0.99).
const ADAPTIVE_DECAY_MAX = 0.99;
const COMPACTION_THRESHOLD_MIN = 0.5;
const COMPACTION_THRESHOLD_MAX = 0.99;
// The managed-compaction VERBATIM TAIL: the newest N canon rows kept literal when the SDK owns context and
// nothing trims — everything older is compacted (`maxSeq - tail`). A value outside these bounds drops at
// parse → the engine floor (`MANAGED_VERBATIM_TAIL`).
const COMPACTION_VERBATIM_TAIL_MIN = 1;
const COMPACTION_VERBATIM_TAIL_MAX = 100;

// The RESPONSE-LENGTH default (ST `openai_max_tokens`), reserved for the completion when a preset/turn
// sets no explicit `maxOutputTokens`. Deliberately a small response length — NOT the model's output-cap
// ceiling (`capability.output.maxTokens.max`, which on a self-hosted vLLM equals the whole window). This is
// the ONE fallback both the budget reserve (fitBudget) and every runner's wire `max_tokens` read, so the
// two can never diverge: a reserve larger than the runner's real `max_tokens` starves history (amnesia);
// smaller overflows the model (vLLM 400s). Users tune it per preset.
//
// ⚠ THE NUMBER IS LOAD-BEARING ON A REASONING WIRE. On every
// current reasoning wire `max_completion_tokens` caps THINKING AND RESPONSE TEXT TOGETHER — it is not a
// response-length knob there, it is the whole output budget. At a small value with a non-`none` effort the
// model can spend the entire allowance deliberating and emit zero prose, which surfaces as VER-1b's
// empty-generation refusal rather than as a truncation. The engine now NAMES that case in the error it throws
// (`emptyGenerationFailure`, `domain/chat/engine/engine.ts`) instead of reporting the generic "no text", so a
// host meets the lever rather than a mystery.
//
// A reasoning-aware DERIVED reserve (a floor scaled by effort) is the standing candidate fix and is
// deliberately NOT built here: no length-cut specimen has been observed on this deployment — every recorded
// failing turn was a tool-only completion, and the live presets run at 64000 — so a derived reserve would be
// tuned against zero evidence. Build it when a `finishReason:"length"` empty turn is actually recorded.
export const DEFAULT_MAX_OUTPUT_TOKENS = 2048;

/** The bounded numeric knobs shared by user intent and the runner translation. Every member is optional
 * at the wire boundary, so each reusable field validator outputs `number | undefined`. */
interface GenerationKnobValues {
  readonly thinkingBudgetTokens?: number;
  readonly maxOutputTokens?: number;
  readonly maxContextTokens?: number;
  readonly temperature?: number;
  readonly topP?: number;
  readonly topK?: number;
  readonly minP?: number;
  readonly topA?: number;
  readonly frequencyPenalty?: number;
  readonly presencePenalty?: number;
  readonly repetitionPenalty?: number;
  readonly repetitionPenaltyRange?: number;
  readonly typicalP?: number;
  readonly topNSigma?: number;
  readonly xtcProbability?: number;
  readonly xtcThreshold?: number;
  readonly dryMultiplier?: number;
  readonly dryBase?: number;
  readonly dryAllowedLength?: number;
  readonly dryPenaltyLastN?: number;
  readonly mirostatMode?: number;
  readonly mirostatTau?: number;
  readonly mirostatEta?: number;
  readonly dynatempRange?: number;
  readonly dynatempExponent?: number;
  readonly smoothingFactor?: number;
  readonly smoothingCurve?: number;
  readonly adaptiveTarget?: number;
  readonly adaptiveDecay?: number;
  readonly minKeep?: number;
  readonly seed?: number;
  readonly compactionThresholdPct?: number;
  readonly compactionVerbatimTail?: number;
}

type GenerationKnobSchemas = {
  readonly [Field in keyof GenerationKnobValues]-?: z.ZodType<GenerationKnobValues[Field]>;
};

// ONE place per numeric bound — no split source between server/client (client accepts → server rejects).
const generationKnobSchemas = {
  thinkingBudgetTokens: z.int().positive().optional(),
  maxOutputTokens: z.int().positive().optional(),
  maxContextTokens: z.int().positive().optional(),
  temperature: z.number().min(TEMPERATURE_MIN).max(TEMPERATURE_MAX).optional(),
  topP: z.number().min(TOP_P_MIN).max(TOP_P_MAX).optional(),
  topK: z.int().nonnegative().optional(),
  minP: z.number().min(MIN_P_MIN).max(MIN_P_MAX).optional(),
  topA: z.number().min(TOP_A_MIN).max(TOP_A_MAX).optional(),
  frequencyPenalty: z.number().min(PENALTY_MIN).max(PENALTY_MAX).optional(),
  presencePenalty: z.number().min(PENALTY_MIN).max(PENALTY_MAX).optional(),
  repetitionPenalty: z.number().min(REPETITION_PENALTY_MIN).max(REPETITION_PENALTY_MAX).optional(),
  repetitionPenaltyRange: z.int().min(WHOLE_CONTEXT_WINDOW).optional(),
  typicalP: z.number().min(PROBABILITY_MIN).max(PROBABILITY_MAX).optional(),
  topNSigma: z.number().nonnegative().optional(),
  xtcProbability: z.number().min(PROBABILITY_MIN).max(PROBABILITY_MAX).optional(),
  xtcThreshold: z.number().min(PROBABILITY_MIN).max(PROBABILITY_MAX).optional(),
  dryMultiplier: z.number().nonnegative().optional(),
  dryBase: z.number().min(DRY_BASE_MIN).optional(),
  dryAllowedLength: z.int().nonnegative().optional(),
  dryPenaltyLastN: z.int().min(WHOLE_CONTEXT_WINDOW).optional(),
  mirostatMode: z.int().nonnegative().max(MIROSTAT_MODE_MAX).optional(),
  mirostatTau: z.number().nonnegative().optional(),
  mirostatEta: z.number().nonnegative().optional(),
  dynatempRange: z.number().nonnegative().optional(),
  dynatempExponent: z.number().nonnegative().optional(),
  smoothingFactor: z.number().nonnegative().optional(),
  smoothingCurve: z.number().min(SMOOTHING_CURVE_MIN).optional(),
  adaptiveTarget: z.number().min(PROBABILITY_MIN).max(PROBABILITY_MAX).optional(),
  adaptiveDecay: z.number().min(PROBABILITY_MIN).max(ADAPTIVE_DECAY_MAX).optional(),
  minKeep: z.int().nonnegative().optional(),
  seed: z.int().optional(),
  compactionThresholdPct: z.number().min(COMPACTION_THRESHOLD_MIN).max(COMPACTION_THRESHOLD_MAX).optional(),
  compactionVerbatimTail: z.int().min(COMPACTION_VERBATIM_TAIL_MIN).max(COMPACTION_VERBATIM_TAIL_MAX).optional(),
} as const satisfies GenerationKnobSchemas;

// Strip mode: also reads imported files and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
// `z.strictObject` rejects unknown keys (a typo'd knob is a real bug; `.catch({})` at the params field bounds
// the blast radius). On zod 4.4.3 `$strict` is byte-identical to `$strip` (`zod/v4/core/schemas.d.ts`:
// `{ out: {}; in: {} }`), verified type-level under this repo's own strict flags, so the two spellings are
// interchangeable; `.strict()` is tagged legacy-compat in the installed d.ts, so new strict boundaries should
// use `z.strictObject`.
export const userIntentSchema = z.strictObject({
  effort: intentEffortLevelSchema.optional(),
  thinkingBudgetTokens: generationKnobSchemas.thinkingBudgetTokens,
  thinkingDisplay: z.enum(REASONING_DISPLAY_MODES).optional(),
  // How the model EXECUTES the turn's reasoning, on a route that states the modes (`reasoning.executionModes`). Absent ⇒
  // the route sends none, so the model runs its own default.
  reasoningMode: z.enum(REASONING_EXECUTION_MODES).optional(),
  // How much of the model's own prior thinking rides back (§8.8). Absent ⇒ `CARRY_REASONING_DEFAULT`.
  carryReasoning: z.enum(CARRY_REASONING_MODES).optional(),
  // The authored chain of thought the model CONTINUES FROM on a prefilled reply (§8.8 seed): rule 5a stamps it
  // on the continue row and the model answers from it. A partial seed that stops mid-thought is completed by
  // the model in its own reasoning (measured 6/6, `docs/law/deepseek-api-surface.md`); a finished one is
  // adopted whole (3/3, response reasoning empty). Rides only a turn that ends on the assistant's half-started
  // row; every other route drops it with its own notice.
  reasoningSeed: z.string().optional(),

  maxOutputTokens: generationKnobSchemas.maxOutputTokens,
  maxContextTokens: generationKnobSchemas.maxContextTokens,
  providerContextCompression: z.boolean().optional(),
  responseCache: responseCacheSettingsSchema.optional(),

  temperature: generationKnobSchemas.temperature,
  topP: generationKnobSchemas.topP,
  topK: generationKnobSchemas.topK,
  minP: generationKnobSchemas.minP,
  topA: generationKnobSchemas.topA,
  frequencyPenalty: generationKnobSchemas.frequencyPenalty,
  presencePenalty: generationKnobSchemas.presencePenalty,
  repetitionPenalty: generationKnobSchemas.repetitionPenalty,
  // The local-server samplers (`SAMPLING_RANGE_KNOBS` past the hosted eight). Each rides only where the
  // connection's capability states it; on every other model it drops like any other unlisted knob.
  repetitionPenaltyRange: generationKnobSchemas.repetitionPenaltyRange,
  typicalP: generationKnobSchemas.typicalP,
  topNSigma: generationKnobSchemas.topNSigma,
  xtcProbability: generationKnobSchemas.xtcProbability,
  xtcThreshold: generationKnobSchemas.xtcThreshold,
  dryMultiplier: generationKnobSchemas.dryMultiplier,
  dryBase: generationKnobSchemas.dryBase,
  dryAllowedLength: generationKnobSchemas.dryAllowedLength,
  dryPenaltyLastN: generationKnobSchemas.dryPenaltyLastN,
  // llama.cpp refuses the whole request on an empty breaker list or an empty breaker, so neither can be stored.
  drySequenceBreakers: z.array(z.string().min(1)).min(1).optional(),
  mirostatMode: generationKnobSchemas.mirostatMode,
  mirostatTau: generationKnobSchemas.mirostatTau,
  mirostatEta: generationKnobSchemas.mirostatEta,
  dynatempRange: generationKnobSchemas.dynatempRange,
  dynatempExponent: generationKnobSchemas.dynatempExponent,
  smoothingFactor: generationKnobSchemas.smoothingFactor,
  smoothingCurve: generationKnobSchemas.smoothingCurve,
  adaptiveTarget: generationKnobSchemas.adaptiveTarget,
  adaptiveDecay: generationKnobSchemas.adaptiveDecay,
  minKeep: generationKnobSchemas.minKeep,
  // Phrases the model may not write, each server taking them its own way. A turn's expansion of `wordLists` and
  // `wordExtras` writes it; a stored preset never holds it (the write door refuses it, and the v9 lift moved it).
  bannedStrings: z.array(z.string().min(1)).min(1).optional(),
  // The Word lists library lists this preset attaches, by name (D358). Inference expands them on every turn.
  wordLists: z.array(wordListNameSchema).max(WORD_LISTS_ATTACHED_MAX).optional(),
  // The phrases this preset carries itself, each with its own effect. Uncapped here: the v9 lift keeps every phrase the
  // retired knobs held, and the editor stops adding at `WORD_EXTRAS_MAX`.
  wordExtras: z.array(wordEntrySchema).optional(),
  // Keep the model from ending its reply (llama.cpp and vLLM `ignore_eos`, KoboldCpp `ban_eos_token`).
  banEos: z.boolean().optional(),
  // The stage order to run; a stage it leaves out runs after it, in the server's own order (D295).
  samplerOrder: samplerOrderSchema.optional(),
  // The preset's slop list: a Word lists library list by name. On an antislop proxy the name rides as the list the
  // proxy holds; elsewhere the list's phrases are pushed down at its effect. `slopStrength` is the proxy's alone: how
  // hard it pushes the list's words down (each weight raised to this power).
  slopList: z.string().min(1).optional(),
  slopStrength: z.number().positive().optional(),
  seed: generationKnobSchemas.seed,
  // Turn-only like `bannedStrings`: the expansion writes each non-ban word entry here, keyed by its phrase.
  logitBias: z.record(z.string(), z.number()).optional(),
  stop: z.array(z.string()).optional(),
  // Vocab derived from connection's VERBOSITY_LEVELS (never re-spelled).
  verbosity: z.enum(VERBOSITY_LEVELS).optional(),
  replyMedia: z.enum(REPLY_MEDIA).optional(),
  // Ask for each reply token's logprob with this many alternatives; rides only a route whose model returns them.
  logprobs: logprobDepthSchema.optional(),
  // The values of the parameters the Chat connection declares (`declared.params`), by body key. A key the connection does
  // not declare is never sent, so a value kept here for another server waits until that server is the Chat connection.
  serverParams: declaredParamValuesSchema.optional(),

  compaction: z
    .object({
      mode: z.enum(COMPACTION_MODES).optional(),
      thresholdPct: generationKnobSchemas.compactionThresholdPct,
      instructions: z.string().optional(),
      // The newest-N canon rows kept literal on the no-fit-boundary (agent-sdk) path; older rows compact.
      // Absent ⇒ the engine floor (`MANAGED_VERBATIM_TAIL`), derived from that const — byte-identical default.
      verbatimTail: generationKnobSchemas.compactionVerbatimTail,
    })
    .strip()
    .optional(),

  // Escape hatch — limited to `CLAUDE_RUNTIME_ENV_KNOBS` here (see `claudeEnvSchema`); the env builder filters the
  // reserved names again and pins the credential and routing ones unset after it.
  advanced: z
    .object({
      claudeEnv: claudeEnvSchema.optional(),
      // Merge CONSECUTIVE system-note runs before they convert to `user` rows — orthogonal to the
      // adjacent-same-role merge below (roleHandling). Absent ⇒ no pre-merge.
      squashSystemMessages: z.boolean().optional(),
      // The message-handling level (`ROLE_HANDLING` minus the model-only levels): same-role merging and where a
      // system row may sit. Clamped against the model's `turns.roleHandlingFloor` (a preset may go stricter,
      // never looser).
      roleHandling: userRoleHandlingSchema.optional(),
      // Whether the model may emit SEVERAL tool calls in one turn (OpenRouter `parallel_tool_calls`).
      // Rides the wire only when the request carries tools + the model is tool-capable. Absent ⇒ the
      // provider default (parallel allowed).
      parallelToolCalls: z.boolean().optional(),
    })
    .strip()
    .optional(),
});
export type UserIntent = z.infer<typeof userIntentSchema>;

/** What the preset readout previews on the caller's own connection for a role or a connection id, from `params` as the
 *  preset stores them. */
interface PresetPreview {
  /** The route a send would take for the preset, as the route selector chooses it, with its cache context and output
   *  facts. */
  readonly route: ResolvedCacheConnectionView;
  /** The params the turn carries: the preset's, minus every value no offered route's model takes (D68). */
  readonly intent: UserIntent;
  /** Each compose axis on the addressed route and every model control carried or refused across the offered routes. */
  readonly carriage: PresetCarriage;
}

/** Reads a {@link PresetPreview} for the acting Principal and an optional target, owner-checked by the connection domain,
 *  so it answers only for the caller's own connections. It sits here because it reads the preset's own intent shape. */
export type ResolvePresetPreviewOp<Signal> = (
  params: ResolveChatCapabilityParams & { readonly signal: Signal; readonly params: UserIntent },
) => Promise<PresetPreview>;

// A generation runs only on the controls its model takes (D68). The editor hides every control no offered route's model
// takes and the preset keeps its value, so `statedOnRoutes` removes the value where a generation forms its params, and
// no reader downstream ever sees it: no body field, no clamp, no warning, no recorded param.

// The Reasoning switch stores its off as `effort: "none"`; every other effort value is the level select.
const EFFORT_OFF = "none";

/** Every preset setting `UserIntent` holds, the `advanced` group's fields flattened. */
type IntentField = Exclude<keyof UserIntent, "advanced"> | keyof NonNullable<UserIntent["advanced"]>;

// The registry as `statedOnRoutes` reads it, checked against `UserIntent`: an entry for a field the intent does not have
// is typed `never` here, so a stale entry of any kind fails `tsc`.
const INTENT_CONTROLS = PRESET_CONTROLS satisfies Readonly<Record<Exclude<PresetControlField, IntentField>, never>>;

// Every key of `source` must be a registry field: an intent field with no `PRESET_CONTROLS` entry is typed `never`
// here, so `statedOnRoutes` fails `tsc` until the field is registered.
function statedFields<T extends object>(
  source: T & Readonly<Record<Exclude<keyof T, PresetControlField>, never>>,
  capabilities: readonly GenerationCapability[],
): Partial<T> {
  const kept: Partial<T> = {};
  // `Object.keys` is typed `string[]`; the keys of `source` are exactly its control fields (the `stripUndefined` posture).
  for (const key of Object.keys(source) as (keyof T & PresetControlField)[]) {
    if (capabilities.some((capability) => controlApplies(capability, key))) {
      kept[key] = source[key];
    }
  }
  return kept;
}

/** The params a turn on a connection runs with, given each offered route's model: `intent` minus every value no route's
 *  model takes. A value some route takes rides the turn, so the selector can send it to that route, and the route it is
 *  sent on drops what its own model does not take, with that drop's warning. The stored preset is untouched, so a model
 *  that takes the control uses the value again. */
export function statedOnRoutes(intent: UserIntent, capabilities: readonly [GenerationCapability, ...GenerationCapability[]]): UserIntent {
  const { effort, advanced, ...rest } = intent;
  const stated: UserIntent = statedFields(rest, capabilities);
  const effortStated = effort === EFFORT_OFF ? INTENT_CONTROLS.effort.off : INTENT_CONTROLS.effort.states;
  const statedAdvanced = advanced === undefined ? undefined : statedFields(advanced, capabilities);
  return {
    ...stated,
    ...(effort !== undefined && capabilities.some(effortStated) ? { effort } : {}),
    ...(statedAdvanced === undefined || Object.keys(statedAdvanced).length === 0 ? {} : { advanced: statedAdvanced }),
  };
}

/** Folds the EFFECTIVE generation params at the ONE seam — the value every resolver and fit-budget reads: the preset's
 *  `params`, with the host's custom stops joined onto its stop set, Set-deduped. With no custom stops the preset's
 *  params are returned BY REFERENCE. Chat's turn pipeline and the buddy's build step both fold here. */
export function foldGenerationParams(base: UserIntent, extras: readonly string[] | undefined): UserIntent {
  const extraStops = extras ?? [];
  if (extraStops.length === 0) {
    return base;
  }
  return { ...base, stop: [...new Set([...(base.stop ?? []), ...extraStops])] };
}

/** The materialized output reserve — the EFFECTIVE `max_tokens` a runner sends AND the fit reserves, one value so the
 *  two can't diverge. Unset ⇒ the shared response-length default (NOT the model's output cap). */
export function materializeOutputReserve(maxOutputTokens: number | undefined): number {
  return maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
}

/** Pins the effective output length to a concrete number: an explicit `maxOutputTokens` (preset/per-turn, clamped later
 *  against the model's `output.maxTokens` at `resolveChat`) passes through; unset resolves to {@link
 *  materializeOutputReserve}. Returned BY REFERENCE when already set (byte-identical intent). */
export function materializeMaxOutput(intent: UserIntent): UserIntent {
  return intent.maxOutputTokens !== undefined ? intent : { ...intent, maxOutputTokens: materializeOutputReserve(intent.maxOutputTokens) };
}

// What a non-chat model role takes from its preset (D304): the registry's `role`-scoped fields plus its inline reasoning
// tag pair, which splits a prose reply; never other prompt structure.
/** The inline reasoning tag pair a role's preset splits a prose reply with (its `reasoningParse`). */
export interface ReasoningTagPair {
  readonly prefix: string;
  readonly suffix: string;
}
export type RolePresetParams = Pick<UserIntent, RolePresetField> & { readonly reasoningTags?: ReasoningTagPair | undefined };
/** A user's Utility-role preset params, `undefined` under task defaults. The preset domain owns the verb; every domain that
 *  runs a background summarize or structured call takes it as an injected op. */
export type ResolveUtilityPresetParams = (userId: UserId) => Promise<RolePresetParams | undefined>;

/** A user's buddy-role preset params, `undefined` under the loop's own defaults. The preset domain owns the verb; the
 *  buddy loop takes it as an injected op and folds it exactly as a chat turn folds a preset. */
export type ResolveBuddyPresetParams = (userId: UserId) => Promise<RolePresetParams | undefined>;

/** The params a user's Chat-role turn sends outside any one room: their active preset's, or the built-in's. The preset
 *  domain owns the verb; a read that previews a chat turn with no room behind it takes it as an injected op. */
export type ResolveChatRolePresetParams = (userId: UserId) => Promise<UserIntent>;

/** A user's preset prompt config by id, or `null` when the preset is absent. */
export type ReadOptionalPresetConfig = (userId: UserId, id: PresetId) => Promise<PromptConfig | null>;

const XML_OPEN_TAG_RE = /^<(?<name>[A-Za-z][\w:-]*)>$/u;

/** A tag pair as the stream splitter carries it: trimmed (an imported pair wraps the tags in newlines), and
 *  only when it is an XML-shaped `<x>`/`</x>`. `undefined` for any other pair, which would split nothing. The same
 *  shape rule as the openai-compat splitter (`think-tags.ts`). */
export function splittableTagPair(pair: ReasoningTagPair | undefined): ReasoningTagPair | undefined {
  if (pair === undefined) {
    return;
  }
  const prefix = pair.prefix.trim();
  const suffix = pair.suffix.trim();
  const name = XML_OPEN_TAG_RE.exec(prefix)?.groups?.["name"];
  return name !== undefined && suffix === `</${name}>` ? { prefix, suffix } : undefined;
}

/** Project a preset's `params` to the fields a non-chat role takes, keeping a tag pair already carried. Absent
 *  fields stay absent. */
export function rolePresetParamsOf(params: UserIntent & Pick<RolePresetParams, "reasoningTags">): RolePresetParams {
  const out: Record<string, unknown> = {};
  for (const field of ROLE_PRESET_FIELDS) {
    if (params[field] !== undefined) {
      out[field] = params[field];
    }
  }
  if (params.reasoningTags !== undefined) {
    out["reasoningTags"] = params.reasoningTags;
  }
  return out;
}

// ══════════════════════════════════════════════════════════════════════════════════════════════════
// Guided actions — the config half (the resolver + ZWSP neutralization live in `@orb/kit/guided`).
// ══════════════════════════════════════════════════════════════════════════════════════════════════

export const GUIDED_ACTION_KINDS = [
  "response",
  "swipe",
  "impersonate",
  "rewrite",
  "opening",
  "continue",
  "greeting_rewrite",
  "greeting_new",
] as const satisfies readonly string[];
export type GuidedActionKind = (typeof GUIDED_ACTION_KINDS)[number];

// The `impersonate` action's `{{person}}` word — spliced verbatim into "{{person}}-person perspective"
// templates. ONE importable union so the composer picker and the domain steer field can't drift apart.
export const GUIDED_IMPERSONATE_PERSONS = ["first", "second", "third"] as const satisfies readonly string[];
export type GuidedImpersonatePerson = (typeof GUIDED_IMPERSONATE_PERSONS)[number];
export const guidedActionKindSchema = z.enum(GUIDED_ACTION_KINDS) satisfies z.ZodType<GuidedActionKind>;

// The guided-action default TEMPLATES are PROSE-1 slots — the bytes are authored once in `./prose` and read
// here, so the shipped default, the registry row and the editor's ghosted placeholder can never disagree.
// Revising one is a `text` + `version` edit in `./prose`; `tests/contracts/prose/prose-baseline.repo.int.test.ts` fails the edit unless the version rises.
//
// Greeting studio — the guided-action machinery pointed at a BASE greeting text (the card's own
// opening), NOT a chat turn. `greeting_rewrite` carries `{{base}}` — the existing greeting text, spliced
// (ZWSP-neutralized, other-author content) by the same guided-only pre-substitution as `{{person}}`
// (@orb/kit/guided). Keep-close prose adapted from the source's editIntros.editExisting (verbatim
// sanctioned). `greeting_new` writes fresh from the instructions (editIntros.makeNew). Both resolve
// {{char}}/{{user}} through the normal macro engine, so the templates read naturally in the card editor.
const OPENING_DEFAULT_PROMPT = PRESET_PROSE_SLOTS["preset.guided.opening"].text;
const CONTINUE_DEFAULT_PROMPT = PRESET_PROSE_SLOTS["preset.guided.continue"].text;
const RESPONSE_DEFAULT_PROMPT = PRESET_PROSE_SLOTS["preset.guided.response"].text;
const IMPERSONATE_DEFAULT_PROMPT = PRESET_PROSE_SLOTS["preset.guided.impersonate"].text;
const REWRITE_DEFAULT_PROMPT = PRESET_PROSE_SLOTS["preset.guided.rewrite"].text;
const GREETING_REWRITE_DEFAULT_PROMPT = PRESET_PROSE_SLOTS["preset.guided.greetingRewrite"].text;
const GREETING_NEW_DEFAULT_PROMPT = PRESET_PROSE_SLOTS["preset.guided.greetingNew"].text;

const GUIDED_DEFAULT_ROLE: MessageRole = "system";

// Strip mode: also reads imported files and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
// A guided action carries its TEMPLATE + delivery role and NOTHING about sampling: a guided generation runs at
// the preset's normal generation params, exactly like every other turn. Unknown keys on a stored blob are
// STRIPPED by this non-strict object, so a stored `sampling` key parses and is dropped.
const guidedActionConfigSchema = z
  .object({
    /** The injection template; `{{input}}` = the user's steering text. Missing/empty falls back to `{{input}}` alone.
     *
     *  CAPPED at the shared injection-template max (owner ruling): it reaches BOTH the preset row and the model's
     *  system block (`assembly/macros.ts` resolveGuidedInstruction). Its functional sibling `formatStrings` carries
     *  the same number; they are one class. */
    prompt: z.string().max(MAX_INJECTION_TEMPLATE_LENGTH),
    /** Conversation role the resolved text is delivered with; `system` rides the `guided_instruction` marker
     *  wherever the prompt order places it, `user`/`assistant` push as an in-chat injection. */
    role: z.enum(MESSAGE_ROLES).default(GUIDED_DEFAULT_ROLE),
    /** In-chat delivery DEPTH for a `user`/`assistant` role: 0 = the tail (with `assistant` that IS the
     *  prefill-shaped position — prefill is a POSITION, not a role), N = N turns back. ABSENT (never
     *  `.default()`) ⇒ 0, so every stored blob keeps its exact bytes. Inert on a `system`
     *  role: that steer rides the `guided_instruction` marker, whose placement is its prompt-order position. */
    depth: z.int().min(MIN_INJECT_DEPTH).max(MAX_INJECTION_DEPTH).optional(),
  })
  .strip() satisfies z.ZodType<{ readonly prompt: string; readonly role: MessageRole; readonly depth?: number | undefined }>;

// Strip mode: also reads imported files and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
export const guidedActionsSchema = z
  .object({
    response: guidedActionConfigSchema,
    swipe: guidedActionConfigSchema,
    impersonate: guidedActionConfigSchema,
    rewrite: guidedActionConfigSchema,
    // Defaulted (not required) so a stored blob predating opening/continue still parses.
    opening: guidedActionConfigSchema.default({
      prompt: OPENING_DEFAULT_PROMPT,
      role: GUIDED_DEFAULT_ROLE,
    }),
    continue: guidedActionConfigSchema.default({
      prompt: CONTINUE_DEFAULT_PROMPT,
      role: GUIDED_DEFAULT_ROLE,
    }),
    // Greeting-studio kinds — defaulted like opening/continue so a stored blob predating them
    // still parses. `role` is inert for these (the studio verbs run a standalone bounded completion, never a
    // chat-turn injection) but kept for schema uniformity. The keys ARE the `GuidedActionKind` strings (the
    // schema map is keyed by kind, so key === kind avoids a translation layer); the audit-ratified vocabulary
    // is snake_case.
    greeting_rewrite: guidedActionConfigSchema.default({
      prompt: GREETING_REWRITE_DEFAULT_PROMPT,
      role: GUIDED_DEFAULT_ROLE,
    }),
    greeting_new: guidedActionConfigSchema.default({
      prompt: GREETING_NEW_DEFAULT_PROMPT,
      role: GUIDED_DEFAULT_ROLE,
    }),
  })
  .strip();
export type GuidedActionsConfig = z.infer<typeof guidedActionsSchema>;

export const DEFAULT_GUIDED_ACTIONS: GuidedActionsConfig = {
  response: { prompt: RESPONSE_DEFAULT_PROMPT, role: GUIDED_DEFAULT_ROLE },
  swipe: { prompt: RESPONSE_DEFAULT_PROMPT, role: GUIDED_DEFAULT_ROLE },
  impersonate: { prompt: IMPERSONATE_DEFAULT_PROMPT, role: GUIDED_DEFAULT_ROLE },
  rewrite: { prompt: REWRITE_DEFAULT_PROMPT, role: GUIDED_DEFAULT_ROLE },
  opening: { prompt: OPENING_DEFAULT_PROMPT, role: GUIDED_DEFAULT_ROLE },
  continue: { prompt: CONTINUE_DEFAULT_PROMPT, role: GUIDED_DEFAULT_ROLE },
  greeting_rewrite: { prompt: GREETING_REWRITE_DEFAULT_PROMPT, role: GUIDED_DEFAULT_ROLE },
  greeting_new: { prompt: GREETING_NEW_DEFAULT_PROMPT, role: GUIDED_DEFAULT_ROLE },
};

// ══════════════════════════════════════════════════════════════════════════════════════════════════
// Rewrite toggle catalog — the "toggle options to guide it" the Rewrite modal renders (owner ruling).
// Only the transforms that make sense for a MID-CONVERSATION reply correction are kept: prose STYLE and
// TENSE. The perspective/gender options are excluded — they reframe {{user}} in an OPENING and belong to
// the greeting-studio surface, not a reply rewrite. `concise`/`expand` are the two universal
// correction-length fragments a reply correction implies ("change it to reflect …").
//
// Registry-as-data (the databank SCRAPER_KINDS / steer-library precedent — "substrate not a type home":
// contracts owns the shape+data both the client chips and the server's composer need). Each toggle = a
// stable `id`, a display `label`, and the PROSE SLOT holding the instruction sentence it contributes.
//
// THE FRAGMENT BYTES ARE NOT HERE (the templating fork, ARM B — owner ruling,
// D172). They are host-editable prose slots
// (`PRESET_REWRITE_TOGGLE_PROSE_SLOTS`, ./prose.ts), resolved by the SERVER at the assembly seam that
// already holds the preset's prose blob, and joined there by the same pure `composeRewriteSteer`
// (`@orb/kit/guided`) — selected fragments join `. ` in CATALOG ORDER, then the user's free-text instruction
// is appended, producing the ONE steer string that becomes `{{input}}` inside the preset's `rewrite`
// template. Layering:
//   preset rewrite template  ⊃  (resolved slot fragments joined) + free-text instruction
// The WIRE carries only the picked ids (`guidedSteerSchema.rewriteToggles`), never the fragment text — the
// `gameSteer` doctrine, so a host's override is the bytes the model actually got and the capture proves it.
export interface RewriteToggle {
  readonly id: RewriteToggleId;
  readonly label: string;
  /** The prose slot whose resolved text this toggle contributes to the composed steer (no trailing period —
   *  the composer joins with `. ` and terminates the whole steer). */
  readonly slot: ProseSlotId;
}

/** The wire vocabulary (`guidedSteerSchema.rewriteToggles` derives its enum from this). Declared as its own
 *  tuple rather than inferred off the catalog so the schema gets a literal union; the catalog covers it
 *  exactly, both directions, by `satisfies` + the exhaustiveness pin below. */
export const REWRITE_TOGGLE_IDS = ["concise", "expand", "novella", "internet-rp", "literary", "past-tense", "present-tense"] as const;
export type RewriteToggleId = (typeof REWRITE_TOGGLE_IDS)[number];

/** One row per `REWRITE_TOGGLE_IDS` member, which `everyRow` holds; a row whose id is not in the tuple fails to assign. */
export const REWRITE_TOGGLES = everyRow<RewriteToggle, "id">()([
  { id: "concise", label: "More concise", slot: "preset.rewriteToggle.concise" },
  { id: "expand", label: "Expand", slot: "preset.rewriteToggle.expand" },
  { id: "novella", label: "Novella prose", slot: "preset.rewriteToggle.novella" },
  { id: "internet-rp", label: "Internet-RP style", slot: "preset.rewriteToggle.internetRp" },
  { id: "literary", label: "Literary style", slot: "preset.rewriteToggle.literary" },
  { id: "past-tense", label: "Past tense", slot: "preset.rewriteToggle.pastTense" },
  { id: "present-tense", label: "Present tense", slot: "preset.rewriteToggle.presentTense" },
]);

// ══════════════════════════════════════════════════════════════════════════════════════════════════
// Greeting transform catalog — the greeting studio's one-click steer set, a 4-axis catalog
// (perspective / tense / style / gender): the "steer an OPENING without prose-writing" ergonomic.
// Unlike REWRITE_TOGGLES (which drops the perspective/gender axes as nonsensical for a mid-conversation
// reply), the greeting studio keeps ALL FOUR — they reframe the user's viewpoint in an opening, which is
// exactly the greeting-authoring surface.
//
// Registry-as-data (the REWRITE_TOGGLES / databank SCRAPER_KINDS precedent — "substrate not a type home":
// contracts owns the shape+data both the client chips and the server's composer need). Each transform = a
// stable `id`, an `axis` (the group it belongs to — the client renders chips grouped), a display `label`,
// and the PROSE SLOT holding the instruction sentence it contributes.
//
// THE FRAGMENT BYTES ARE NOT HERE — same ARM B ruling as REWRITE_TOGGLES above: they are host-editable
// slots (`PRESET_GREETING_TRANSFORM_PROSE_SLOTS`, ./prose.ts) resolved SERVER-side by the greeting verbs
// against the caller's default-preset blob, then joined by `composeRewriteSteer` (@orb/kit/guided) in
// CATALOG ORDER with the free-text instruction appended — the ONE steer string that becomes `{{input}}`
// inside the preset's `greeting_rewrite`/`greeting_new` template. The client renders chips BLIND from this
// data and sends the picked IDS (`RewriteGreetingParams.transforms`), never fragment text. Fragments carry
// NO macros (`macros:"none"` on every slot: the composed steer is ZWSP-neutralized downstream as
// `{{input}}`, so a `{{user}}` in one would render as literal braces): "the user" / "the character" are
// spelled in plain words; the template's OWN {{char}}/{{user}} macros resolve the names.
export const GREETING_TRANSFORM_AXES = ["perspective", "tense", "style", "gender"] as const satisfies readonly string[];
export type GreetingTransformAxis = (typeof GREETING_TRANSFORM_AXES)[number];

export interface GreetingTransform {
  readonly id: GreetingTransformId;
  readonly axis: GreetingTransformAxis;
  readonly label: string;
  /** The prose slot whose resolved text this transform contributes to the composed steer (no trailing
   *  period — the composer joins with `. ` and terminates the whole steer). */
  readonly slot: ProseSlotId;
}

/** The wire vocabulary (`RewriteGreetingParams.transforms` / `GenerateGreetingParams.transforms` validate
 *  against this). Its own tuple, for the same reason `REWRITE_TOGGLE_IDS` is one. */
export const GREETING_TRANSFORM_IDS = [
  "first-person-standard",
  "first-person-by-name",
  "first-person-as-you",
  "second-person",
  "third-person",
  "past-tense",
  "present-tense",
  "novella-style",
  "internet-rp-style",
  "literary-style",
  "script-style",
  "he-him",
  "she-her",
  "they-them",
] as const;
/** Id twin of `GREETING_TRANSFORMS`, the catalog the greeting studio renders. */
export type GreetingTransformId = (typeof GREETING_TRANSFORM_IDS)[number];

/** One row per `GREETING_TRANSFORM_IDS` member, which `everyRow` holds; a row whose id is not in the tuple fails to assign. */
export const GREETING_TRANSFORMS = everyRow<GreetingTransform, "id">()([
  // ── perspective ──
  { id: "first-person-standard", axis: "perspective", label: "First person (I/me)", slot: "preset.greetingTransform.firstPersonStandard" },
  { id: "first-person-by-name", axis: "perspective", label: "First person (by name)", slot: "preset.greetingTransform.firstPersonByName" },
  { id: "first-person-as-you", axis: "perspective", label: "First person (as 'you')", slot: "preset.greetingTransform.firstPersonAsYou" },
  { id: "second-person", axis: "perspective", label: "Second person", slot: "preset.greetingTransform.secondPerson" },
  { id: "third-person", axis: "perspective", label: "Third person", slot: "preset.greetingTransform.thirdPerson" },
  // ── tense ──
  { id: "past-tense", axis: "tense", label: "Past tense", slot: "preset.greetingTransform.pastTense" },
  { id: "present-tense", axis: "tense", label: "Present tense", slot: "preset.greetingTransform.presentTense" },
  // ── style ──
  { id: "novella-style", axis: "style", label: "Novella prose", slot: "preset.greetingTransform.novellaStyle" },
  { id: "internet-rp-style", axis: "style", label: "Internet-RP style", slot: "preset.greetingTransform.internetRpStyle" },
  { id: "literary-style", axis: "style", label: "Literary style", slot: "preset.greetingTransform.literaryStyle" },
  { id: "script-style", axis: "style", label: "Script style", slot: "preset.greetingTransform.scriptStyle" },
  // ── gender ──
  { id: "he-him", axis: "gender", label: "He/him", slot: "preset.greetingTransform.heHim" },
  { id: "she-her", axis: "gender", label: "She/her", slot: "preset.greetingTransform.sheHer" },
  { id: "they-them", axis: "gender", label: "They/them", slot: "preset.greetingTransform.theyThem" },
]);

// Extra body fields are the CONNECTION's, on a route entry's `extras` (where the quirk lives), not the preset's; the
// belt-owned keys are `BELT_OWNED_BODY_KEYS` in `@orb/contracts/inference/features.ts` beside the endpoint
// feature schema. The preset keeps sampling only.

// ══════════════════════════════════════════════════════════════════════════════════════════════════
// PromptConfig — the `presets.config` blob: an ordered (= array index) list of sections + generation
// knobs + regex/variables/customParameters + the names/postfix/format/guided/postProcess knobs.
// ══════════════════════════════════════════════════════════════════════════════════════════════════

/** Marker = a SLOT filled from chat data at assembly time. `chat_history` is the PIVOT — sections before
 *  build the system block, sections after land after the conversation. Templated markers carry an
 *  editable `template`; plain markers (content owned by the assembler) do not. */
const TEMPLATED_MARKERS = [
  "main_prompt",
  "char_description",
  "char_personality",
  "scenario",
  "dialogue_examples",
  "post_history",
  "persona",
  "memory",
  // The `{{databank}}` retrieval slot — a TEMPLATED marker "exactly parallel to
  // {{memory}}": the wrapper prose ("Related information:", ST `file_template_db`) belongs to the SECTION
  // TEMPLATE around the slot, never to databank's own value, so the framing is a preset-editable default here
  // and databank supplies only the retrieved chunks.
  "databank",
  "compact_summary",
  "guided_instruction",
] as const satisfies readonly string[];
type TemplatedMarker = (typeof TEMPLATED_MARKERS)[number];

const PLAIN_MARKERS = ["chat_history", "world_info_before", "world_info_after"] as const satisfies readonly string[];

export const MARKER_TYPES = [...TEMPLATED_MARKERS, ...PLAIN_MARKERS] as const;
export type MarkerType = (typeof MARKER_TYPES)[number];

// Speaker-name handling on outgoing message arrays (ST `names_behavior`). `none` never includes names;
// `default` = ST persona-switch prefixing; `content` always prefixes `${name}: `; `completion` populates
// the OpenAI-spec `name` field.
export const NAMES_BEHAVIOR = ["none", "default", "content", "completion"] as const;
export type NamesBehavior = (typeof NAMES_BEHAVIOR)[number];

/** What an UNSET `namesBehavior` resolves to on the wire. Exported because the EDITOR must ghost the
 *  effective default in its select rather than render blank — a select that shows nothing
 *  for "inherited" hides the very datum it exists to state. The assembler's two `?? "default"` sites read
 *  this same constant, so the shown default and the sent default cannot drift. */
export const DEFAULT_NAMES_BEHAVIOR: NamesBehavior = "default";

// Generation types a section's `trigger` can gate on (ST `injection_trigger`).
export const GENERATION_TYPES = ["normal", "continue", "impersonate", "swipe", "regenerate", "quiet"] as const;
export type GenerationType = (typeof GENERATION_TYPES)[number];

// Continuation delimiter inserted between existing tip + new chunk on a continue turn.
export const CONTINUE_POSTFIX_TYPES = ["none", "space", "newline", "double-newline"] as const;
export type ContinuePostfix = (typeof CONTINUE_POSTFIX_TYPES)[number];

/** What an UNSET `continuePostfix` resolves to (the engine's `?? "none"`). Exported for the same reason as
 *  {@link DEFAULT_NAMES_BEHAVIOR} — the editor ghosts the effective default instead of rendering blank. */
export const DEFAULT_CONTINUE_POSTFIX: ContinuePostfix = "none";

/** A section's conditional gate (ST `injection_trigger`). Empty/absent ⇒ always fires. */
const triggerSchema = z.array(z.enum(GENERATION_TYPES)).max(GENERATION_TYPES.length);

// Strip mode: also reads imported files and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
/** Absolute-depth placement (ST `injection_position: ABSOLUTE`). Depth 0 = the tail; N = N turns back.
 *  Ceiling shared with `@orb/kit/injection.MAX_INJECTION_DEPTH` (one source of truth). */
const injectSchema = z
  .object({
    depth: z.int().min(MIN_INJECT_DEPTH).max(MAX_INJECTION_DEPTH),
    order: z.int().min(INJECT_ORDER_MIN).max(INJECT_ORDER_MAX).optional(),
  })
  .strip();
type SectionInject = z.infer<typeof injectSchema>;

// Strip mode: also reads imported files and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
/** A prompt section's key inside its preset: authored or imported text, unique per preset, never an entity row id.
 *  @remarks The assembly readout keys each section's cost by it, so the two sides join on one brand. */
export type PromptSectionId = Branded<"PromptSectionId">;
export const promptSectionIdSchema = brandedId("PromptSectionId");
/** The one mint of a section key the host chooses: a built-in key or a fresh uuid, never imported text. */
export const mintPromptSectionId = (key: string): PromptSectionId => promptSectionIdSchema.parse(key);

const literalSection = z
  .object({
    type: z.literal("literal"),
    id: promptSectionIdSchema,
    name: z.string().max(MAX_NAME_LENGTH),
    role: z.enum(MESSAGE_ROLES).default("system"),
    content: z.string().max(MAX_TEXT_LENGTH),
    enabled: z.boolean().default(true),
    inject: injectSchema.optional(),
    trigger: triggerSchema.optional(),
  })
  .strip();

// Strip mode: also reads imported files and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
const plainMarkerSection = z
  .object({
    type: z.literal("marker"),
    id: promptSectionIdSchema,
    name: z.string().max(MAX_NAME_LENGTH),
    marker: z.enum(PLAIN_MARKERS),
    role: z.enum(MESSAGE_ROLES).default("system"),
    enabled: z.boolean().default(true),
    /** The firing gate, on the plain markers too (owner ruling: ST sets `injection_trigger` on EVERY
     *  prompt-manager entry including the World Info and Chat History rows, and the neo-parity oracle is a
     *  FLOOR). Its absence here was a PARITY GAP, not a design boundary: `sectionFromPrompt` silently dropped
     *  an imported `injection_trigger` for these three, and the assembler's world-info anchor routing had no
     *  gate to read. Every reader is the shared one — `assembly/sections::sectionTriggers` for the walk and
     *  `hasActiveMarker` for the anchor-fallback routing, plus the `chat_history` pivot's own `sendHistory`.
     *
     *  `inject` is deliberately NOT added alongside it: `assembly/assemble::injectionDepthFor` returns `null`
     *  unconditionally for all three plain markers (they are placement ANCHORS, not injectable content), so an
     *  `inject` here would be a stored field no reader could ever honour. */
    trigger: triggerSchema.optional(),
  })
  .strip();

// Strip mode: also reads imported files and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
const templatedMarkerSection = z
  .object({
    type: z.literal("marker"),
    id: promptSectionIdSchema,
    name: z.string().max(MAX_NAME_LENGTH),
    marker: z.enum(TEMPLATED_MARKERS),
    role: z.enum(MESSAGE_ROLES).default("system"),
    enabled: z.boolean().default(true),
    /** Custom framing template (macros allowed). Omit ⇒ `DEFAULT_MARKER_TEMPLATES[marker]` — except
     *  `main_prompt`, whose default is MODE-AWARE (a narrator turn resolves `NARRATOR_MAIN_PROMPT_TEMPLATE`;
     *  the pick lives in `assembly/assemble.ts` templateFor). This field is ONE stored text either way: an
     *  override REPLACES the default on both turn kinds, and there is no per-mode override slot.
     *  There is no "render nothing" arm: an EMPTY string is the same thing as omitted (the editor writes
     *  `undefined` when you clear the field), and turning a marker off is `enabled: false` — the one
     *  mechanism (the tri-state retirement; the v4→v5 lift retires every
     *  stored `""`). */
    template: z.string().max(MAX_TEXT_LENGTH).optional(),
    inject: injectSchema.optional(),
    trigger: triggerSchema.optional(),
    /** Block the character-card override for `main_prompt`/`post_history` (ST `forbid_overrides`). */
    forbidCharacterOverride: z.boolean().optional(),
    /** Block the host ROOM override; independent of the card override. */
    forbidRoomOverride: z.boolean().optional(),
  })
  .strip();

// Regular union (not discriminatedUnion): both marker branches share `type: "marker"`.
const promptSectionSchema = z.union([literalSection, plainMarkerSection, templatedMarkerSection]);
export type PromptSection = z.infer<typeof promptSectionSchema>;

// Every section key that appears more than once, in first-appearance order. The editor, the assembly readout and
// the token costs key a section by its id, so two sections with one key would be edited and priced as one.
function repeatedSectionIds(sections: readonly { readonly id: string }[]): readonly string[] {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { id } of sections) {
    if (seen.has(id)) {
      repeated.add(id);
    }
    seen.add(id);
  }
  return [...repeated];
}

// The first section of each key. The read path keeps a stored blob readable this way, and the next save writes it
// back without the repeats; the write and file doors refuse a repeat instead (`repeatedSectionIds`).
function firstOfEachSectionId<S extends { readonly id: string }>(sections: S[]): S[] {
  const seen = new Set<string>();
  return sections.filter(({ id }) => {
    if (seen.has(id)) {
      return false;
    }
    seen.add(id);
    return true;
  });
}

function repeatedSectionMessage(id: string): string {
  return `Two sections share the key "${id}". Each section needs its own key.`;
}

// The stored and imported section list: bounded, with a repeated key read as its first section.
const readSectionsSchema = z.array(promptSectionSchema).max(MAX_SECTIONS).transform(firstOfEachSectionId);

// The authored section list: a repeated key is refused by name.
const writeSectionsSchema = z
  .array(promptSectionSchema)
  .max(MAX_SECTIONS)
  .superRefine((sections, ctx): void => {
    for (const id of repeatedSectionIds(sections)) {
      ctx.addIssue({ code: "custom", path: [sections.findLastIndex((section) => section.id === id), "id"], message: repeatedSectionMessage(id) });
    }
  });

/** The FALLBACK the assembler uses when a preset doesn't supply a `formatStrings.<key>` — one PROSE-1 slot
 *  each, so the bytes are authored once in `./prose`. The KEYS are the editable/importable
 *  format-string vocabulary (the ST import mapper keys off this
 *  literal); the VALUES are read from the registry.
 *
 *  `impersonateNudge` is the measured voice-lock (`./prose` carries the measurement + the IMP-1 probe-harness
 *  note); `responseNudge` fires only when a Response lands on an ASSISTANT tail; macros are RENDERED on the
 *  `nudgeOf` path (turn.ts `resolveNudgeText`). */
export const DEFAULT_FORMAT_STRINGS = {
  continueNudge: PRESET_PROSE_SLOTS["preset.format.continueNudge"].text,
  impersonateNudge: PRESET_PROSE_SLOTS["preset.format.impersonateNudge"].text,
  responseNudge: PRESET_PROSE_SLOTS["preset.format.responseNudge"].text,
  wiFormat: PRESET_PROSE_SLOTS["preset.format.wiFormat"].text,
  /** The history-START boundary (ST `new_chat_prompt`/`new_group_chat_prompt` — ONE key covers both; we have
   *  no chat/group split). Always a user row (`assembly/context.ts` newChatMarkerCandidate). */
  newChatMarker: PRESET_PROSE_SLOTS["preset.format.newChatMarker"].text,
} as const;

/** The editable/importable format-string vocabulary, DERIVED from the one literal above (never re-spelled —
 *  the ST import mapper keys off that literal). */
export type FormatStringKey = keyof typeof DEFAULT_FORMAT_STRINGS;

/** One format string whose token IS its payload slot. */
interface FormatCarrierToken {
  readonly key: FormatStringKey;
  /** The macro the value MUST keep: it is where the wrapped content lands. */
  readonly token: string;
}

/** CARRIER tokens — the write-boundary guard's whole enumeration (owner ruling: "format strings
 *  must not silently break"). A carrier format string WRAPS content, so a non-empty value that drops its
 *  token renders the wrapper with the content GONE (`wrapWiFormat` skips the wrap entirely and the author's
 *  framing silently never ships). That write is REFUSED with a message naming the token — never accepted and
 *  quietly ignored. Blank/absent stays legal: blank means "the shipped default rides", the storage semantic
 *  everywhere in this schema.
 *
 *  THE LINE IS "DELETES CONTENT", NOT "IS A FORMAT STRING" (owner ruling). A carrier is any token whose absence deletes the payload, wherever it is stored: the two
 *  injection note frames are carriers too and refuse alongside these, from `PROSE_CARRIER_TOKENS` beside the
 *  write schema (a separate list only because their storage is the `prose` blob, not `formatStrings`).
 *
 *  PROSE-1's general `requiredMacros` STAYS A LINT (`contracts/prose-slot`: "a lint in the editor — never a
 *  block") and this ruling does not widen it: those are voice guidance whose absence WEAKENS prose (the
 *  identity macros in the impersonate nudge). Same reason the guided templates' missing-`{{input}}` check
 *  stays a display lint (`guidedFooterState`) and is not enumerated here — an empty steer template
 *  legitimately means "the steer lands on its own, unwrapped".
 *
 *  A new carrier = one row here; the refine below reads nothing else. */
const FORMAT_STRING_CARRIER_TOKENS = [{ key: "wiFormat", token: "{{entry}}" }] as const satisfies readonly FormatCarrierToken[];

// ══════════════════════════════════════════════════════════════════════════════════════════════════
// THE TEMPLATE DEFINITION REGISTRY — the Actions view's ONE data source.
// ══════════════════════════════════════════════════════════════════════════════════════════════════
//
// Registry-as-data (the REWRITE_TOGGLES / GREETING_TRANSFORMS precedent — contracts owns the shape+data both
// the client rows and any server consumer need). The Actions view DERIVES groups, rows, kind badges and
// drill-in FIELDS from this table: a new template is one enum member + one row here (the D117
// registration-cost shape), never a new editor. `label`/`fires` are the ONE home for the row copy.
//
// SCOPE (owner ruling — "templates need to have one home in presets not scattered between that and settings
// or hiding in code"): `guidedActions` ∪ the ACTION-shaped `formatStrings` ∪ every `PRESET_PROSE_SLOT_ID`,
// whatever domain authored it (the rpg steering-reminder teaches are promptConfig prose like the rest). The
// tab is the one home for authorable prompt TEXT, and a row's `kind` says which kind it is.
// `wiFormat` is NOT here: it frames world-info ENTRIES and is edited in the WI marker's body editor, so a row
// would mint the second home the one-home rule prevents. Marker templates
// (scenario/personality/…) likewise keep their section home.
//
// `label`/`fires` are the ROW's copy (per-kind: `response` and `swipe` are two rows), distinct from the
// PROSE-1 slot's `title`/`fires` (per-SLOT copy — those two kinds SHARE one slot, so slot copy cannot name a
// row). `defaultSlot` is the one pointer between them: the ghost/placeholder bytes always come from PROSE-1.

// `teach` is the kind that does NOT fire on a user action: a teach is standing copy the GAME TURN's steering
// reminder composes — it teaches the model an output grammar (`<lie …/>`, `:::card`, `:::choices`) or labels a
// block of tracked state. It is its own kind rather than more `format` rows because a group kicker is what tells
// a preset author "these only do anything on a game turn"; folding them into Format would put game vocabulary
// under the New-chat marker with nothing on screen saying so.
// `extract` is the WRITE-surface twin of `teach` (PROSE-1 S4): a `teach` row shapes what the NARRATOR is told
// the tracked values mean; an `extract` row shapes what the EXTRACTOR is told to write back — the per-plane
// teaching, the state tools' descriptions, the two state-round system framings, and the born-state
// (populate) round's own header/teaching/user-turn blocks. Its own kind rather
// than more `teach` rows because the two groups fire on different CALLS (the character turn vs the state
// round) and a host tuning one has no reason to read the other.
// `group` is the wire framings a GROUP round puts around content — the co-speaker card headings, the
// per-speaker/narrator round nudges + speaker-tag instruction, and the person heading over each other present
// human's persona. Its own kind rather than more `format` rows for the exact reason `teach` is: the kicker is
// what tells a preset author "these only do anything in a room of several characters or several humans";
// folding them into Format would bury group vocabulary under the New-chat marker with nothing on screen saying
// so. Like `format`/`nudge` they fire on the shape of the WIRE (a merged/narrator round, a multi-human room),
// never on a user action.
export const TEMPLATE_KINDS = ["steer", "voice", "studio", "format", "nudge", "group", "teach", "extract"] as const satisfies readonly string[];
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];

/** Sub-clusters for a kind whose row count outgrew a glance (the Actions-tab IA): the `extract` rows
 *  render as collapsed disclosure bands, one per member here, in THIS tuple's order. Membership is DECLARED
 *  per def (`TemplateDef.cluster`) rather than derived from the slot-id dot-prefixes, because the grouping
 *  follows what a HOST TUNES TOGETHER, not the engineering id structure (`rpg.extract.plane.party` clusters
 *  with the party teaching, which no string-split can know). The client's band labels are keyed by this
 *  union (`TEMPLATE_CLUSTER_LABEL`), so a new member fails `tsc` there until labeled — the
 *  `TEMPLATE_KIND_LABEL` registration shape, one level down. */
export const TEMPLATE_CLUSTERS = ["round", "scene", "party", "planes", "tools", "refs"] as const satisfies readonly string[];
export type TemplateClusterId = (typeof TEMPLATE_CLUSTERS)[number];

/** One declared capability of a template — the EXTENSIBLE axis. A template needing a genuinely new field
 *  class is a NEW MEMBER here plus its renderer row in the editor's exhaustive `Record`, never a fork of the
 *  editor ([[lock-the-extensible-shape]]). A def declaring NO capabilities renders text-only BY DERIVATION
 *  (that is why the nudges need no branch on their name). */
export type TemplateCapability =
  | { readonly kind: "role" }
  | { readonly kind: "depth" }
  /** The substitution vocabulary the editor offers as chips + lints. Membership here is EDITOR vocabulary,
   *  never a write refusal: a missing `{{input}}` is a lint (empty legitimately means "the steer lands on its
   *  own"). The refusal set is `FORMAT_STRING_CARRIER_TOKENS`, above. */
  | { readonly kind: "tokens"; readonly tokens: readonly string[] };

/** WHICH slot a def edits — three storage arms, every vocabulary derived rather than re-spelled: a
 *  guided-action kind (`guidedActions.<kind>.prompt`), a format-string key (`formatStrings.<key>`), or a
 *  PROSE-1 slot id (`prose[<id>].text` — the re-homed framing rows). The id IS the storage key in all
 *  three, which is what keeps "one enum member + one def row" true for the new arm too.
 *
 *  The prose arm is typed as the WHOLE `ProseSlotId` union because the `home` that narrows it to the
 *  preset-owned subset is runtime data in `#prose`, and `#prose` imports THIS module (the `no-circular`
 *  reason `#prose-slot` exists). The narrowing is enforced two-sidedly instead — every
 *  `PRESET_PROSE_SLOT_IDS` member has a row and every prose-armed row is a member — by
 *  `tests/contracts/prose/preset-storage.contract.test.ts`, which can import both. */
export type TemplateDefId = GuidedActionKind | FormatStringKey | ProseSlotId;

export interface TemplateDef {
  readonly id: TemplateDefId;
  /** The GROUP header AND the row badge — one vocabulary, two renderings. */
  readonly kind: TemplateKind;
  readonly label: string;
  /** The fires-on gloss. DESCRIPTIVE ONLY — never a control: a template's firing condition is the user's
   *  click, and the editable trigger vocabulary lives exclusively in the section drill-in (§5.0). */
  readonly fires: string;
  readonly caps: readonly TemplateCapability[];
  /** The ghost's byte source — the PROSE-1 one-home for every default (`./prose`). */
  readonly defaultSlot: ProseSlotId;
  /** The Actions-list SUB-CLUSTER this row renders under ({@link TEMPLATE_CLUSTERS}) — declared on every
   *  `extract` row and on nothing else, a pairing the type system cannot state (the kind and the cluster are
   *  two independent fields), so it is enforced two-sidedly by the registry contract test instead: an
   *  extract row WITHOUT a cluster would render mis-filed above the bands, and a clustered row of an
   *  un-banded kind would declare a band no renderer draws. */
  readonly cluster?: TemplateClusterId | undefined;
}

/** Every guided template delivers in-chat, so each carries role + depth; the token list is the editor's chip
 *  vocabulary for that template. */
const STEER_CAPS: readonly TemplateCapability[] = [{ kind: "role" }, { kind: "depth" }, { kind: "tokens", tokens: ["{{input}}"] }];

/** The ids the registry MUST cover: every guided kind + every ACTION-shaped format string. `wiFormat` is
 *  excluded by the scope boundary (it lives in the WI section editor). */
type RegistryTemplateId = GuidedActionKind | Exclude<FormatStringKey, "wiFormat">;
/** `everyRow` holds a row for every `RegistryTemplateId`, so a new guided kind or format string with no row fails `tsc`
 *  naming the missing id, not as a silently absent row in the Actions view. */
export const TEMPLATE_DEFS = everyRow<TemplateDef, "id", RegistryTemplateId>()([
  {
    id: "response",
    kind: "steer",
    label: "Response",
    fires: "You steer your next reply from the composer",
    caps: STEER_CAPS,
    defaultSlot: "preset.guided.response",
  },
  { id: "swipe", kind: "steer", label: "Swipe", fires: "You steer a re-roll of the last reply", caps: STEER_CAPS, defaultSlot: "preset.guided.response" },
  {
    id: "rewrite",
    kind: "steer",
    label: "Rewrite",
    fires: "You rewrite the last reply out of character",
    caps: STEER_CAPS,
    defaultSlot: "preset.guided.rewrite",
  },
  { id: "opening", kind: "steer", label: "Greeting", fires: "A new chat's first message", caps: STEER_CAPS, defaultSlot: "preset.guided.opening" },
  // ── THE REWRITE MODAL'S ONE-CLICK STEER VOCABULARY (the templating fork, ARM B — owner ruling) ────
  // The toggle sentences the Rewrite modal joins into the correction steer. `steer` kind, and they sit
  // under the Rewrite row they compose into: their bytes reach the model INSIDE that steer, by exactly the
  // delivery `TEMPLATE_KIND_DELIVERY.steer` already states (a system-role steer rides the
  // `{{guided_instruction}}` marker). A new kind would have had to restate that sentence, which is the
  // doubling one-home forbids — the kicker "Steers" is true of these rows too.
  // `caps: []` — a fragment is a plain sentence: no role, no depth (the Rewrite ACTION owns delivery) and no
  // token vocabulary (`macros:"none"`; a `{{…}}` here would ship as literal braces past the neutralizer).
  {
    id: "preset.rewriteToggle.concise",
    kind: "steer",
    label: "More concise",
    fires: 'The Rewrite modal with "More concise" picked',
    caps: [],
    defaultSlot: "preset.rewriteToggle.concise",
  },
  {
    id: "preset.rewriteToggle.expand",
    kind: "steer",
    label: "Expand",
    fires: 'The Rewrite modal with "Expand" picked',
    caps: [],
    defaultSlot: "preset.rewriteToggle.expand",
  },
  {
    id: "preset.rewriteToggle.novella",
    kind: "steer",
    label: "Novella prose",
    fires: 'The Rewrite modal with "Novella prose" picked',
    caps: [],
    defaultSlot: "preset.rewriteToggle.novella",
  },
  {
    id: "preset.rewriteToggle.internetRp",
    kind: "steer",
    label: "Internet-RP style",
    fires: 'The Rewrite modal with "Internet-RP style" picked',
    caps: [],
    defaultSlot: "preset.rewriteToggle.internetRp",
  },
  {
    id: "preset.rewriteToggle.literary",
    kind: "steer",
    label: "Literary style",
    fires: 'The Rewrite modal with "Literary style" picked',
    caps: [],
    defaultSlot: "preset.rewriteToggle.literary",
  },
  {
    id: "preset.rewriteToggle.pastTense",
    kind: "steer",
    label: "Past tense",
    fires: 'The Rewrite modal with "Past tense" picked',
    caps: [],
    defaultSlot: "preset.rewriteToggle.pastTense",
  },
  {
    id: "preset.rewriteToggle.presentTense",
    kind: "steer",
    label: "Present tense",
    fires: 'The Rewrite modal with "Present tense" picked',
    caps: [],
    defaultSlot: "preset.rewriteToggle.presentTense",
  },
  {
    id: "continue",
    kind: "steer",
    label: "Continue",
    fires: "You steer a continuation of the last reply",
    caps: STEER_CAPS,
    defaultSlot: "preset.guided.continue",
  },
  {
    id: "impersonate",
    kind: "voice",
    label: "Impersonate",
    fires: "The model writes as you for one turn",
    caps: [{ kind: "role" }, { kind: "depth" }, { kind: "tokens", tokens: ["{{input}}", "{{person}}"] }],
    defaultSlot: "preset.guided.impersonate",
  },
  {
    id: "greeting_rewrite",
    kind: "studio",
    label: "Greeting rewrite",
    fires: "You rewrite an existing greeting in the character studio",
    caps: [{ kind: "role" }, { kind: "depth" }, { kind: "tokens", tokens: ["{{input}}", "{{base}}"] }],
    defaultSlot: "preset.guided.greetingRewrite",
  },
  {
    id: "greeting_new",
    kind: "studio",
    label: "New greeting",
    fires: "You generate a fresh greeting in the character studio",
    caps: STEER_CAPS,
    defaultSlot: "preset.guided.greetingNew",
  },
  // ── THE GREETING STUDIO'S ONE-CLICK STEER VOCABULARY (the same ARM B ruling) ──────────────────────────
  // The transform sentences the studio joins into the greeting steer, across its four axes
  // (perspective / tense / style / gender — the axis groups the CHIPS, so it lives on the catalog row, not
  // here). `studio` kind for the same reason the toggles are `steer`: these bytes reach the model inside the
  // `greeting_rewrite`/`greeting_new` steer, which is the delivery that kind already states. `caps: []`.
  {
    id: "preset.greetingTransform.firstPersonStandard",
    kind: "studio",
    label: "First person (I/me)",
    fires: 'The greeting studio with "First person (I/me)" picked',
    caps: [],
    defaultSlot: "preset.greetingTransform.firstPersonStandard",
  },
  {
    id: "preset.greetingTransform.firstPersonByName",
    kind: "studio",
    label: "First person (by name)",
    fires: 'The greeting studio with "First person (by name)" picked',
    caps: [],
    defaultSlot: "preset.greetingTransform.firstPersonByName",
  },
  {
    id: "preset.greetingTransform.firstPersonAsYou",
    kind: "studio",
    label: "First person (as 'you')",
    fires: "The greeting studio with \"First person (as 'you')\" picked",
    caps: [],
    defaultSlot: "preset.greetingTransform.firstPersonAsYou",
  },
  {
    id: "preset.greetingTransform.secondPerson",
    kind: "studio",
    label: "Second person",
    fires: 'The greeting studio with "Second person" picked',
    caps: [],
    defaultSlot: "preset.greetingTransform.secondPerson",
  },
  {
    id: "preset.greetingTransform.thirdPerson",
    kind: "studio",
    label: "Third person",
    fires: 'The greeting studio with "Third person" picked',
    caps: [],
    defaultSlot: "preset.greetingTransform.thirdPerson",
  },
  {
    id: "preset.greetingTransform.pastTense",
    kind: "studio",
    label: "Past tense",
    fires: 'The greeting studio with "Past tense" picked',
    caps: [],
    defaultSlot: "preset.greetingTransform.pastTense",
  },
  {
    id: "preset.greetingTransform.presentTense",
    kind: "studio",
    label: "Present tense",
    fires: 'The greeting studio with "Present tense" picked',
    caps: [],
    defaultSlot: "preset.greetingTransform.presentTense",
  },
  {
    id: "preset.greetingTransform.novellaStyle",
    kind: "studio",
    label: "Novella prose",
    fires: 'The greeting studio with "Novella prose" picked',
    caps: [],
    defaultSlot: "preset.greetingTransform.novellaStyle",
  },
  {
    id: "preset.greetingTransform.internetRpStyle",
    kind: "studio",
    label: "Internet-RP style",
    fires: 'The greeting studio with "Internet-RP style" picked',
    caps: [],
    defaultSlot: "preset.greetingTransform.internetRpStyle",
  },
  {
    id: "preset.greetingTransform.literaryStyle",
    kind: "studio",
    label: "Literary style",
    fires: 'The greeting studio with "Literary style" picked',
    caps: [],
    defaultSlot: "preset.greetingTransform.literaryStyle",
  },
  {
    id: "preset.greetingTransform.scriptStyle",
    kind: "studio",
    label: "Script style",
    fires: 'The greeting studio with "Script style" picked',
    caps: [],
    defaultSlot: "preset.greetingTransform.scriptStyle",
  },
  {
    id: "preset.greetingTransform.heHim",
    kind: "studio",
    label: "He/him",
    fires: 'The greeting studio with "He/him" picked',
    caps: [],
    defaultSlot: "preset.greetingTransform.heHim",
  },
  {
    id: "preset.greetingTransform.sheHer",
    kind: "studio",
    label: "She/her",
    fires: 'The greeting studio with "She/her" picked',
    caps: [],
    defaultSlot: "preset.greetingTransform.sheHer",
  },
  {
    id: "preset.greetingTransform.theyThem",
    kind: "studio",
    label: "They/them",
    fires: 'The greeting studio with "They/them" picked',
    caps: [],
    defaultSlot: "preset.greetingTransform.theyThem",
  },
  // A `formatStrings` slot is a plain string: no role, no depth (nothing to deliver it as — the assembler
  // owns where each one lands), so its drill-in renders text-only by declaring no such capability.
  {
    id: "continueNudge",
    kind: "nudge",
    label: "Continue nudge",
    fires: "A Continue fired with no steering text",
    caps: [],
    defaultSlot: "preset.format.continueNudge",
  },
  {
    id: "impersonateNudge",
    kind: "nudge",
    label: "Impersonate nudge",
    fires: "An Impersonate fired with no steering text — the measured voice-lock",
    caps: [{ kind: "tokens", tokens: ["{{person}}", "{{user}}", "{{char}}"] }],
    defaultSlot: "preset.format.impersonateNudge",
  },
  {
    id: "responseNudge",
    kind: "nudge",
    label: "Response nudge",
    fires: "A Response fired on an assistant tail — a reply with nothing to reply to",
    caps: [],
    defaultSlot: "preset.format.responseNudge",
  },
  {
    id: "newChatMarker",
    kind: "format",
    label: "New-chat marker",
    fires: "Opens the conversation as a user message, at the top of the history",
    caps: [],
    defaultSlot: "preset.format.newChatMarker",
  },
  // ── THE TURN-WIRE FRAMINGS (owner ruling) ──────────────────────────────────────────────────
  // The wrappers assembly puts AROUND content on the way to the model. They are `format`, not `nudge`:
  // a nudge is prose fired by an ACTION with nothing to steer it; these fire on the shape of the WIRE (an
  // operator note, a re-roled assistant note, a history that would end on the model's own reply). Their id is a
  // PROSE-1 slot id, so their storage is `prose[<id>].text` — the third form path.
  {
    id: "chat.injection.userNote",
    kind: "format",
    label: "User-note frame",
    fires: "Every user-role injection — author's note, host steering",
    caps: [{ kind: "tokens", tokens: ["{{note}}"] }],
    defaultSlot: "chat.injection.userNote",
  },
  {
    id: "chat.injection.assistantNote",
    kind: "format",
    label: "Assistant-note frame",
    fires: "An assistant-role injection just above the tail, re-roled to user text",
    caps: [{ kind: "tokens", tokens: ["{{note}}"] }],
    defaultSlot: "chat.injection.assistantNote",
  },
  {
    id: "chat.assembly.continuationNudge",
    kind: "format",
    label: "Continuation cue",
    fires: "A turn you didn't type into, on a history that would otherwise end on the model's own reply",
    caps: [],
    defaultSlot: "chat.assembly.continuationNudge",
  },
  // The frames two teaching notes carry so a note folded into a player's message never reads as their words.
  // Each frame's one token carries the note's whole payload, so both are carrier rows. `format`, not `teach`: they wrap
  // a note on any chat's wire, and the `teach` kicker tells an author its rows fire only on a game turn.
  {
    id: "chat.teach.choicesFrame",
    kind: "format",
    label: "Choices-teach frame",
    fires: "A turn with Offer choices on — wraps the choices teach",
    caps: [{ kind: "tokens", tokens: ["{{teach}}"] }],
    defaultSlot: "chat.teach.choicesFrame",
  },
  {
    id: "automation.guidance.frame",
    kind: "format",
    label: "Story-direction frame",
    fires: "A turn a story-analysis rule has standing guidance for — wraps that guidance",
    caps: [{ kind: "tokens", tokens: ["{{guidance}}"] }],
    defaultSlot: "automation.guidance.frame",
  },
  // ── THE GROUP-ROUND FRAMINGS (F4 re-home, owner ruling — D132(B) amendment) ─────────────────────
  // The `chat.group.*` slots a group room puts around content: the merged/narrator co-speaker card headings,
  // the per-speaker/narrator round nudges + the speaker-tag instruction, and the person heading of a
  // multi-human room's people block. Their storage is `promptConfig.prose` because they resolve during the
  // turn's own context build, where the preset IS in scope, and each ghosts its own slot's bytes
  // (`defaultSlot === id`).
  // `group` kind (not `format`) so the "Group rounds" kicker tells a preset author these only fire in a
  // group room. The `{{name}}`/`{{names}}` are PRE-SUBSTITUTION tokens the assembler splices per
  // member — the editor offers them as chips and lints their absence; `speakerTags` carries no macro token.
  {
    id: "chat.group.characterHeading",
    kind: "group",
    label: "Character heading",
    fires: "A merged or narrator group turn — opens each character's card block beside the primary",
    caps: [{ kind: "tokens", tokens: ["{{name}}"] }],
    defaultSlot: "chat.group.characterHeading",
  },
  {
    id: "chat.group.scenarioHeading",
    kind: "group",
    label: "Scenario heading",
    fires: "A merged group turn — heads each present member's scenario",
    caps: [{ kind: "tokens", tokens: ["{{name}}"] }],
    defaultSlot: "chat.group.scenarioHeading",
  },
  {
    id: "chat.group.exampleHeading",
    kind: "group",
    label: "Example heading",
    fires: "A merged group turn — heads each present member's example dialogue",
    caps: [{ kind: "tokens", tokens: ["{{name}}"] }],
    defaultSlot: "chat.group.exampleHeading",
  },
  {
    id: "chat.group.personaHeading",
    kind: "group",
    label: "Person heading",
    fires: "A room with more than one human — heads each other present human's persona",
    caps: [{ kind: "tokens", tokens: ["{{name}}"] }],
    defaultSlot: "chat.group.personaHeading",
  },
  {
    id: "chat.group.roundNudge",
    kind: "group",
    label: "Speaker nudge",
    fires: "Every speaker of a MULTI-speaker group round — the per-speaker voice fence",
    caps: [{ kind: "tokens", tokens: ["{{name}}"] }],
    defaultSlot: "chat.group.roundNudge",
  },
  {
    id: "chat.group.narratorNudge",
    kind: "group",
    label: "Narrator nudge",
    fires: "A multi-member narrator round with the group nudge on — names the characters this one reply voices",
    caps: [{ kind: "tokens", tokens: ["{{names}}"] }],
    defaultSlot: "chat.group.narratorNudge",
  },
  {
    id: "chat.group.speakerTags",
    kind: "group",
    label: "Speaker tags",
    fires: 'A multi-member narrator round with "Label each speaker" on — asks for the <speaker> markers',
    caps: [],
    defaultSlot: "chat.group.speakerTags",
  },
  // ── THE GAME-TURN TEACHES (owner ruling, "we are putting everything in presets") ────────────────
  // The slots the rpg steering reminder composes. They live on `promptConfig.prose`, which is what puts them
  // here — a preset-homed prose slot with no row is a slot no host can reach, and the two-sided coverage test
  // in `tests/contracts/prose/preset-storage.contract.test.ts` REDs on it.
  // Each row's `fires` states its GATE, because most of these are conditional on a per-game feature knob: the
  // copy is authored on the preset, the FIRING is still the game's.
  // The `names-only` teaches declare `{{user}}`/`{{char}}` as token vocabulary — the identity registry
  // really does resolve them in an override (`resolveTeach`), so the chips are a true statement, not decoration.
  {
    id: "rpg.reminder.steeringLicense",
    kind: "teach",
    label: "Steering license",
    fires: "Every game turn — licenses the tracked values to shape the fiction",
    caps: [{ kind: "tokens", tokens: ["{{user}}", "{{char}}"] }],
    defaultSlot: "rpg.reminder.steeringLicense",
  },
  {
    id: "rpg.reminder.deceptionTeach",
    kind: "teach",
    label: "Deception teach",
    fires: "A game turn with Deception on — teaches the hidden <lie …/> tag",
    caps: [{ kind: "tokens", tokens: ["{{user}}", "{{char}}"] }],
    defaultSlot: "rpg.reminder.deceptionTeach",
  },
  {
    id: "rpg.reminder.omniscienceTeach",
    kind: "teach",
    label: "Perception teach",
    fires: "A game turn with Perception filter on — teaches the hidden <ofilter …/> tag",
    caps: [{ kind: "tokens", tokens: ["{{user}}", "{{char}}"] }],
    defaultSlot: "rpg.reminder.omniscienceTeach",
  },
  // The pair's `fires` glosses FRONT-LOAD the discriminator: at any one-line truncation the two rows would
  // otherwise read identically.
  {
    id: "rpg.card.askInteractive",
    kind: "teach",
    label: "Interactive card",
    fires: "Interactivity allowed — a game turn with immersive cards on",
    caps: [{ kind: "tokens", tokens: ["{{user}}", "{{char}}"] }],
    defaultSlot: "rpg.card.askInteractive",
  },
  {
    id: "rpg.card.askStatic",
    kind: "teach",
    label: "Static card",
    fires: "Interactivity off — a game turn with immersive cards on",
    caps: [{ kind: "tokens", tokens: ["{{user}}", "{{char}}"] }],
    defaultSlot: "rpg.card.askStatic",
  },
  {
    id: "rpg.card.example",
    kind: "teach",
    label: "Card example",
    fires: "Appended to whichever card teach is running",
    caps: [{ kind: "tokens", tokens: ["{{user}}", "{{char}}"] }],
    defaultSlot: "rpg.card.example",
  },
  {
    id: "rpg.reminder.cyoaTeach",
    kind: "teach",
    label: "Choices teach",
    fires: "A game turn with CYOA on — teaches the standing :::choices fence",
    caps: [{ kind: "tokens", tokens: ["{{user}}", "{{char}}"] }],
    defaultSlot: "rpg.reminder.cyoaTeach",
  },
  {
    id: "rpg.reminder.playerRolledDice",
    kind: "teach",
    label: "Player roll note",
    fires: "A game turn answering a player message that carries a dice stamp",
    caps: [{ kind: "tokens", tokens: ["{{user}}", "{{char}}"] }],
    defaultSlot: "rpg.reminder.playerRolledDice",
  },
  // The frame around the whole reminder. Its one token carries the entire reminder, so it is a carrier row.
  {
    id: "rpg.reminder.frame",
    kind: "teach",
    label: "Game-notes frame",
    fires: "Every game turn — wraps the whole reminder so it never reads as the player's words",
    caps: [{ kind: "tokens", tokens: ["{{reminder}}"] }],
    defaultSlot: "rpg.reminder.frame",
  },
  // The four `macros:"none"` labels — no token vocabulary, because a header has no character context to
  // substitute and a `{{…}}` in an override would ship as literal braces.
  {
    id: "rpg.reminder.castHeader",
    kind: "teach",
    label: "Present header",
    fires: "Heads the present characters, whenever a scene member carries a standing guide",
    caps: [],
    defaultSlot: "rpg.reminder.castHeader",
  },
  {
    id: "rpg.reminder.offstageHeader",
    kind: "teach",
    label: "Offstage header",
    fires: "Heads the established characters who are not in this scene",
    caps: [],
    defaultSlot: "rpg.reminder.offstageHeader",
  },
  {
    id: "rpg.delta.changesHeading",
    kind: "teach",
    label: "Changes heading",
    fires: "Heads the what-changed block, on a game turn where tracked state moved",
    caps: [],
    defaultSlot: "rpg.delta.changesHeading",
  },
  {
    id: "rpg.delta.sceneOpensHeading",
    kind: "teach",
    label: "Scene opens",
    fires: "Heads the first beat's state — an opening, not a diff",
    caps: [],
    defaultSlot: "rpg.delta.sceneOpensHeading",
  },
  // ── THE EXTRACTION SEAM (PROSE-1 S4) ───────────────────────────────────────────────────────────────
  // The write surface's own prose: what the state round is told to record, per plane, per tool. Several rows
  // carry a PRE-SUBSTITUTION token vocabulary — this game's tracker catalogue, the resolved ref lists, the
  // worked example's keys — which the seam splices as DATA (never the macro engine, which has no binding to
  // offer an extraction prompt). Those chips are true statements: drop a token from an override and the value
  // it carried is simply gone, which is exactly what the footer lint warns about.
  //
  // EVERY row here declares a `cluster` (the Actions-list bands — the tuple order within a cluster is this
  // table's own), and the `fires` glosses do NOT re-say the cluster's noun: the band names the scene plane /
  // the ref block ONCE, so a row under it states only its own condition (the X-7 anti-echo rule).
  {
    id: "rpg.extract.deceptionSurface",
    kind: "extract",
    label: "Surface only",
    fires: "Heads every extraction on a Deception/Perception game",
    caps: [],
    defaultSlot: "rpg.extract.deceptionSurface",
    cluster: "round",
  },
  {
    id: "rpg.extract.party.resources",
    kind: "extract",
    label: "Resource trackers",
    fires: "This game defines a spend/restore tracker on an actor",
    caps: [{ kind: "tokens", tokens: ["{{trackerCatalogue}}"] }],
    defaultSlot: "rpg.extract.party.resources",
    cluster: "party",
  },
  {
    id: "rpg.extract.party.states",
    kind: "extract",
    label: "State trackers",
    fires: "This game defines a set-the-reading tracker on an actor",
    caps: [{ kind: "tokens", tokens: ["{{trackerCatalogue}}"] }],
    defaultSlot: "rpg.extract.party.states",
    cluster: "party",
  },
  {
    id: "rpg.extract.party.trackerScope",
    kind: "extract",
    label: "Not every actor",
    fires: "Closes the per-actor tracker teaching",
    caps: [],
    defaultSlot: "rpg.extract.party.trackerScope",
    cluster: "party",
  },
  {
    id: "rpg.extract.scene.core",
    kind: "extract",
    label: "Scene basics",
    fires: "Opens the plane on every extraction",
    caps: [{ kind: "tokens", tokens: ["{{timeOfDayValues}}"] }],
    defaultSlot: "rpg.extract.scene.core",
    cluster: "scene",
  },
  {
    id: "rpg.extract.scene.clock",
    kind: "extract",
    label: "Keep time moving",
    fires: "When to advance the clock",
    caps: [],
    defaultSlot: "rpg.extract.scene.clock",
    cluster: "scene",
  },
  {
    id: "rpg.extract.scene.weather",
    kind: "extract",
    label: "Weather steer",
    fires: "The sky, never the room",
    caps: [{ kind: "tokens", tokens: ["{{weatherTypes}}"] }],
    defaultSlot: "rpg.extract.scene.weather",
    cluster: "scene",
  },
  {
    id: "rpg.extract.scene.dayStructured",
    kind: "extract",
    label: "Day counter",
    fires: "A game whose dates are structured (an integer day)",
    caps: [],
    defaultSlot: "rpg.extract.scene.dayStructured",
    cluster: "scene",
  },
  {
    id: "rpg.extract.scene.dayNarrated",
    kind: "extract",
    label: "Narrated date",
    fires: "A game whose dates are narrated (no day counter)",
    caps: [],
    defaultSlot: "rpg.extract.scene.dayNarrated",
    cluster: "scene",
  },
  {
    id: "rpg.extract.scene.present",
    kind: "extract",
    label: "Who is present",
    fires: "The present-characters upsert/remove teaching",
    caps: [],
    defaultSlot: "rpg.extract.scene.present",
    cluster: "scene",
  },
  {
    id: "rpg.extract.scene.mood",
    kind: "extract",
    label: "Mood is short",
    fires: "The 1-3 word contract on mood",
    caps: [],
    defaultSlot: "rpg.extract.scene.mood",
    cluster: "scene",
  },
  {
    id: "rpg.extract.scene.emoji",
    kind: "extract",
    label: "Portrait emoji",
    fires: "A newly-seen character's fallback",
    caps: [],
    defaultSlot: "rpg.extract.scene.emoji",
    cluster: "scene",
  },
  {
    id: "rpg.extract.scene.plot",
    kind: "extract",
    label: "Plot act rail",
    fires: "A game with Plot progression on",
    caps: [],
    defaultSlot: "rpg.extract.scene.plot",
    cluster: "scene",
  },
  {
    id: "rpg.extract.plane.party",
    kind: "extract",
    label: "Party plane",
    fires: "Mechanical changes only",
    caps: [],
    defaultSlot: "rpg.extract.plane.party",
    cluster: "party",
  },
  {
    id: "rpg.extract.plane.inventory",
    kind: "extract",
    label: "Inventory plane",
    fires: "Every extraction, and the born-state round",
    caps: [],
    defaultSlot: "rpg.extract.plane.inventory",
    cluster: "planes",
  },
  {
    id: "rpg.extract.plane.trackers",
    kind: "extract",
    label: "Game trackers",
    fires: "This game defines an unlocked game-wide tracker",
    caps: [{ kind: "tokens", tokens: ["{{trackerCatalogue}}"] }],
    defaultSlot: "rpg.extract.plane.trackers",
    cluster: "party",
  },
  {
    id: "rpg.extract.plane.quests",
    kind: "extract",
    label: "Quests plane",
    fires: "Every extraction, and the born-state round",
    caps: [],
    defaultSlot: "rpg.extract.plane.quests",
    cluster: "planes",
  },
  {
    id: "rpg.extract.plane.journal",
    kind: "extract",
    label: "Journal plane",
    fires: "Opens the plane on every extraction",
    caps: [],
    defaultSlot: "rpg.extract.plane.journal",
    cluster: "planes",
  },
  {
    id: "rpg.extract.journal.customType",
    kind: "extract",
    label: "Custom log type",
    fires: "A game that defines no journal-type labels of its own",
    caps: [],
    defaultSlot: "rpg.extract.journal.customType",
    cluster: "planes",
  },
  {
    id: "rpg.extract.journal.customLabels",
    kind: "extract",
    label: "This game's logs",
    fires: "A game that defines its own journal-type labels",
    caps: [{ kind: "tokens", tokens: ["{{journalTypeLabels}}"] }],
    defaultSlot: "rpg.extract.journal.customLabels",
    cluster: "planes",
  },
  // The reconcile rule tails the plane teaching on every extraction — both rows' `fires` glosses FRONT-LOAD
  // what tells them apart, because two rows whose one-line glosses differ only past the ellipsis read as one.
  {
    id: "rpg.extract.stateTrackingGuide",
    kind: "extract",
    label: "Be thorough",
    fires: "The record-everything push — sums the planes on every extraction",
    caps: [],
    defaultSlot: "rpg.extract.stateTrackingGuide",
    cluster: "round",
  },
  {
    id: "rpg.extract.reconcileDoctrine",
    kind: "extract",
    label: "Reconcile rule",
    fires: "The contradiction fix — closes the plane teaching on every extraction",
    caps: [],
    defaultSlot: "rpg.extract.reconcileDoctrine",
    cluster: "round",
  },
  // The eight TOOL rows wear HUMAN labels (the Actions-tab IA — `template-rows.ts`'s own kicker law applies
  // to a row title too); the WIRE name each row edits stays in its `fires` gloss verbatim, so the author can
  // still map row → tool without a second registry field.
  {
    id: "rpg.extract.tool.updateParty",
    kind: "extract",
    label: "Party update",
    fires: "The update_party tool's description, every tool vehicle",
    caps: [{ kind: "tokens", tokens: ["{{actorTrackers}}", "{{partyExample}}"] }],
    defaultSlot: "rpg.extract.tool.updateParty",
    cluster: "tools",
  },
  {
    id: "rpg.extract.tool.partyExample",
    kind: "extract",
    label: "Party example",
    fires: "The worked call update_party's description ends on",
    caps: [{ kind: "tokens", tokens: ["{{trackerDeltaArg}}", "{{trackerSetArg}}"] }],
    defaultSlot: "rpg.extract.tool.partyExample",
    cluster: "tools",
  },
  {
    id: "rpg.extract.tool.updateInventory",
    kind: "extract",
    label: "Inventory update",
    fires: "The update_inventory tool's description",
    caps: [],
    defaultSlot: "rpg.extract.tool.updateInventory",
    cluster: "tools",
  },
  {
    id: "rpg.extract.tool.updateScene",
    kind: "extract",
    label: "Scene update",
    fires: "The update_scene tool's description",
    caps: [{ kind: "tokens", tokens: ["{{weatherTypes}}"] }],
    defaultSlot: "rpg.extract.tool.updateScene",
    cluster: "tools",
  },
  {
    id: "rpg.extract.tool.setTracker",
    kind: "extract",
    label: "Set tracker",
    fires: "The set_tracker tool — only when this game has one",
    caps: [{ kind: "tokens", tokens: ["{{gameTrackerCatalogue}}", "{{exampleTrackerKey}}"] }],
    defaultSlot: "rpg.extract.tool.setTracker",
    cluster: "tools",
  },
  {
    id: "rpg.extract.tool.rollDice",
    kind: "extract",
    label: "Roll dice",
    fires: "The roll_dice tool's model-facing description",
    caps: [],
    defaultSlot: "rpg.extract.tool.rollDice",
    cluster: "tools",
  },
  {
    id: "rpg.extract.tool.upsertQuest",
    kind: "extract",
    label: "Quest update",
    fires: "The upsert_quest tool's description",
    caps: [],
    defaultSlot: "rpg.extract.tool.upsertQuest",
    cluster: "tools",
  },
  {
    id: "rpg.extract.tool.addJournalEntry",
    kind: "extract",
    label: "Journal entry",
    fires: "The add_journal_entry tool's description",
    caps: [],
    defaultSlot: "rpg.extract.tool.addJournalEntry",
    cluster: "tools",
  },
  {
    id: "rpg.extract.tool.noChanges",
    kind: "extract",
    label: "No changes",
    fires: "The no_changes quiet-beat escape tool's description",
    caps: [],
    defaultSlot: "rpg.extract.tool.noChanges",
    cluster: "tools",
  },
  {
    id: "rpg.extract.systemHeader",
    kind: "extract",
    label: "Extraction header",
    fires: "Opens the structured extraction's system prompt",
    caps: [],
    defaultSlot: "rpg.extract.systemHeader",
    cluster: "round",
  },
  {
    id: "rpg.extract.toolRoundHeader",
    kind: "extract",
    label: "Tool-round header",
    fires: "Opens the cheap tool round's system prompt",
    caps: [],
    defaultSlot: "rpg.extract.toolRoundHeader",
    cluster: "round",
  },
  {
    id: "rpg.extract.structuredRoundFrame",
    kind: "extract",
    label: "Structured-round frame",
    fires: "Frames the state round as one JSON object where a model cannot be forced to call a tool",
    caps: [],
    defaultSlot: "rpg.extract.structuredRoundFrame",
    cluster: "round",
  },
  {
    id: "rpg.extract.patchRoundFrame",
    kind: "extract",
    label: "Patch-list frame",
    fires: "Frames the state round as a flat list of field changes for a model with tight structured-output limits",
    caps: [],
    defaultSlot: "rpg.extract.patchRoundFrame",
    cluster: "round",
  },
  {
    id: "rpg.extract.userPrompt.latestBeatLabel",
    kind: "extract",
    label: "Latest-beat label",
    fires: "Closes the extraction user-turn body on every window/full call",
    caps: [],
    defaultSlot: "rpg.extract.userPrompt.latestBeatLabel",
    cluster: "round",
  },
  {
    id: "rpg.extract.reconcilePass",
    kind: "extract",
    label: "Reconcile pass",
    fires: "A reconcile beat's state round, and a host resync",
    caps: [],
    defaultSlot: "rpg.extract.reconcilePass",
    cluster: "round",
  },
  {
    id: "rpg.extract.foldedReconcile",
    kind: "extract",
    label: "Folded reconcile",
    fires: "A reconcile beat on a folded game — rides the reminder",
    caps: [],
    defaultSlot: "rpg.extract.foldedReconcile",
    cluster: "round",
  },
  {
    id: "rpg.extract.toolRoundUserLine",
    kind: "extract",
    label: "Tool round cue",
    fires: "The cheap tool round and its inventory audit, last line of the user message",
    caps: [],
    defaultSlot: "rpg.extract.toolRoundUserLine",
    cluster: "round",
  },
  {
    id: "rpg.extract.lockedPaths",
    kind: "extract",
    label: "Locked paths",
    fires: "A turn where a player has pinned a tracked field",
    caps: [{ kind: "tokens", tokens: ["{{lockedPaths}}"] }],
    defaultSlot: "rpg.extract.lockedPaths",
    cluster: "round",
  },
  {
    id: "rpg.extract.refs.targets",
    kind: "extract",
    label: "Valid targets",
    fires: "When this call resolved a targetable actor",
    caps: [{ kind: "tokens", tokens: ["{{targetRefs}}"] }],
    defaultSlot: "rpg.extract.refs.targets",
    cluster: "refs",
  },
  {
    id: "rpg.extract.refs.playerToken",
    kind: "extract",
    label: "Player token",
    fires: 'When the "player" token is in the enum',
    caps: [{ kind: "tokens", tokens: ["{{playerRef}}", "{{playerName}}"] }],
    defaultSlot: "rpg.extract.refs.playerToken",
    cluster: "refs",
  },
  {
    id: "rpg.extract.refs.trackerGroup",
    kind: "extract",
    label: "Per-actor keys",
    fires: "Once per distinct writable-tracker set on this game's actors",
    caps: [{ kind: "tokens", tokens: ["{{targetRefs}}", "{{trackerKeys}}"] }],
    defaultSlot: "rpg.extract.refs.trackerGroup",
    cluster: "refs",
  },
  {
    id: "rpg.extract.refs.gameTrackerKeys",
    kind: "extract",
    label: "Game-wide keys",
    fires: "When this game has a writable game tracker",
    caps: [{ kind: "tokens", tokens: ["{{trackerKeys}}"] }],
    defaultSlot: "rpg.extract.refs.gameTrackerKeys",
    cluster: "refs",
  },
  {
    id: "rpg.extract.refs.conditions",
    kind: "extract",
    label: "Live conditions",
    fires: "When somebody is carrying a condition",
    caps: [{ kind: "tokens", tokens: ["{{conditions}}"] }],
    defaultSlot: "rpg.extract.refs.conditions",
    cluster: "refs",
  },
  {
    id: "rpg.extract.refs.closing",
    kind: "extract",
    label: "Never invent",
    fires: "Closes the block on every extraction",
    caps: [],
    defaultSlot: "rpg.extract.refs.closing",
    cluster: "refs",
  },
  // ── THE BORN-STATE ROUND ──────────────────────────────────────────────────────────────────────────
  // The host's one card-read click: its system framing, the identity-sheet clause, the invent-nothing doctrine,
  // and the three user-turn blocks (plus the blank-card stand-in). `extract` kind — they shape what a WRITE
  // surface is told to record, which is the kind's own definition; the round they fire on is what each `fires`
  // gloss front-loads ("Born-state round …"), because the `round` band holds both this round and the turn-loop
  // extraction and a row that only said "Opens the system prompt" would read as either.
  // CLUSTER `round` rather than a seventh TEMPLATE_CLUSTERS member: a new band member is a `tsc` error in the
  // client's `TEMPLATE_CLUSTER_LABEL` until labeled, and these rows ARE round framings — the band's own noun.
  {
    id: "rpg.populate.systemHeader",
    kind: "extract",
    label: "Populate header",
    fires: "Born-state round — opens its system prompt",
    caps: [],
    defaultSlot: "rpg.populate.systemHeader",
    cluster: "round",
  },
  {
    id: "rpg.populate.identity",
    kind: "extract",
    label: "Identity sheet",
    fires: "Born-state round — the sheet plane no turn writes",
    caps: [],
    defaultSlot: "rpg.populate.identity",
    cluster: "round",
  },
  {
    id: "rpg.populate.doctrine",
    kind: "extract",
    label: "Invent nothing",
    fires: "Born-state round — closes its teaching",
    caps: [],
    defaultSlot: "rpg.populate.doctrine",
    cluster: "round",
  },
  {
    id: "rpg.populate.cardBlock",
    kind: "extract",
    label: "Card block",
    fires: "Born-state round — the card itself, always",
    caps: [{ kind: "tokens", tokens: ["{{cardName}}", "{{cardBody}}"] }],
    defaultSlot: "rpg.populate.cardBlock",
    cluster: "round",
  },
  {
    id: "rpg.populate.emptyCard",
    kind: "extract",
    label: "Empty card",
    fires: "Born-state round — a card with no written description",
    caps: [],
    defaultSlot: "rpg.populate.emptyCard",
    cluster: "round",
  },
  {
    id: "rpg.populate.openingBlock",
    kind: "extract",
    label: "Greeting block",
    fires: "Born-state round — the room has posted a greeting",
    caps: [{ kind: "tokens", tokens: ["{{opening}}"] }],
    defaultSlot: "rpg.populate.openingBlock",
    cluster: "round",
  },
  {
    id: "rpg.populate.targetLine",
    kind: "extract",
    label: "Target line",
    fires: "Born-state round — names the one actor it fills",
    caps: [{ kind: "tokens", tokens: ["{{targetRef}}"] }],
    defaultSlot: "rpg.populate.targetLine",
    cluster: "round",
  },
]);

/** Default `/compact` steering (RP-tuned vs the SDK's generic coding-agent summary). DERIVED from the
 *  PROSE-1 slot: the override stays `promptConfig.compaction.instructions`; the
 *  slot is what gives the default a version, a staleness signal and registry coverage from ONE place. */
export const DEFAULT_COMPACT_INSTRUCTIONS = PRESET_PROSE_SLOTS[PRESET_COMPACTION_SLOT_ID].text;

/** Managed-compaction trigger threshold (fraction of `contextWindow`). Overridable per preset. */
export const MANAGED_COMPACT_DEFAULT_PCT = 0.85;

/** How many newest canon rows managed compaction keeps VERBATIM on the no-fit-boundary (agent-sdk) path —
 *  the engine floor `params.compaction.verbatimTail` overrides. Homed HERE, beside the knob's own bounds,
 *  because it has TWO consumers (the engine's coverage point AND the deck's blank-means-default
 *  placeholder) and both must read one number. */
export const MANAGED_VERBATIM_TAIL = 8;

/** The RESOLVED default compaction mode — the ONE home BOTH consumers read: the engine's
 *  `resolveEffectiveCompaction` (unset ⇒ this) AND the preset UI's unset placeholder. `"managed"` per the owner
 *  ruling: compaction is a SAFETY property (no chat may error from context growth), and `auto` (the SDK's native
 *  compaction) cannot be the safe floor while its functioning on non-Anthropic backends is UNVERIFIED — so an
 *  unconfigured chat gets OUR durable managed marker, never nothing. */
export const DEFAULT_COMPACTION_MODE = "managed" as const satisfies CompactionMode;

/** The default inline-reasoning tag pair (`reasoningParse`) — the `<think>` convention. ONE pair, no registry;
 *  shared by the schema defaults + the form mapper so they can't drift. */
export const THINK_PREFIX_DEFAULT = "<think>";
export const THINK_SUFFIX_DEFAULT = "</think>";

const macro = (name: string): string => `{{${name}}}`;

export const DEFAULT_MARKER_TEMPLATES: Record<TemplatedMarker, string> = {
  // THE STARTER FRAMING LIVES HERE, NOT IN A STORED `template`: the built-in's main section carries
  // `template: undefined`, which the editor ghosts as a placeholder and the `custom` cue derives honestly from.
  // The WIRE is unchanged: the assembler resolves `section.template ?? DEFAULT_MARKER_TEMPLATES[marker]`
  // (`assembly/assemble.ts`), so the same bytes go out and a marker-less ST import inherits this framing —
  // the same "the built-in default rides" rule every other marker follows.
  // The ADDRESS clause is not filler (owner-ruled). `{{user}}` resolves to a persona NAME, and a
  // default persona's name is a LABEL, not a name its owner picked — so a model reaching for a vocative
  // produced "Goodnight, You." The clause is deliberately CONDITIONAL rather than a name ban: a persona the
  // user actually named ("Sarah") must stay addressable, and only the placeholder case degrades to "you".
  // It lives HERE, on the marker defaults — BOTH of them, verbatim and identically (see
  // {@link NARRATOR_MAIN_PROMPT_TEMPLATE}) — and not in a PROSE-1 slot: the only identity-framing slot
  // (`chat.assembly.anchorIdentity`) fires solely on a persona SWAP, the default persona block ships
  // deliberately unframed, and the per-section `template` override IS this template's edit path.
  // THIS entry is the PER-SPEAKER/SOLO text — the mode-aware pick is made where the default RESOLVES
  // (`assembly/assemble.ts` templateFor), never re-derived here; see the narrator sibling below. It names no
  // single perspective (owner ruling): in a group room `{{char}}` binds the whole roster and the round cue names
  // the speaker, and a solo or group-of-one turn reads the same bytes.
  ["main_prompt"]:
    "You are {{char}} in an immersive, ongoing roleplay with {{user}}. Stay in character. " +
    "Address {{user}} in the second person; use their name only when it is one they have chosen for themselves.",
  ["post_history"]: "",
  ["char_description"]: macro("description"),
  ["char_personality"]: macro("personality"),
  ["scenario"]: macro("scenario"),
  ["dialogue_examples"]: macro("example"),
  ["persona"]: macro("persona"),
  ["compact_summary"]: `Summary of the conversation so far:\n${macro("compact_summary")}`,
  ["memory"]: `Past events:\n${macro("memory")}`,
  // ST's `file_template_db` wrapper. The section renders NOTHING when retrieval is
  // empty (the assembler's server-marker arm gates on the value, so this header can never ship alone) — which
  // is what keeps a bankless turn byte-identical to a pre-slot one.
  ["databank"]: `Related information:\n${macro("databank")}`,
  ["guided_instruction"]: macro("guided_instruction"),
};

/** The NARRATOR-turn `main_prompt` default — the sibling of `DEFAULT_MARKER_TEMPLATES.main_prompt`, not a
 *  replacement for it. A narrator round is ONE generation voicing the WHOLE cast and the world around them,
 *  which the per-speaker framing (`You are {{char}} … Stay in character.`) does not say. `{{char}}` binds to the
 *  JOINED cast on that arm (`assembly/macros` charForSpeaker), which is exactly what `voicing {{char}}` wants.
 *
 *  WHICH text a turn gets is decided ONCE, where the default resolves (`assembly/assemble.ts` templateFor,
 *  keyed on the speaker arm). There is deliberately NO second resolution home and NO mode-keyed record here:
 *  this file owns the BYTES, the assembler owns the pick.
 *
 *  The ADDRESS clause is byte-identical to the per-speaker default's, on purpose (owner ruling —
 *  see the comment above): the vocative defect is a property of `{{user}}`, not of the turn's mode.
 *
 *  A host's per-section `template` override is ONE stored text and REPLACES both arms: the override
 *  IS the edit path; there is no per-mode override slot. */
export const NARRATOR_MAIN_PROMPT_TEMPLATE =
  "You are the narrator of an immersive, ongoing roleplay with {{user}}, voicing {{char}} and the world around them. " +
  "Give each speaking character a distinct, consistent voice. " +
  "Address {{user}} in the second person; use their name only when it is one they have chosen for themselves.";

// Strip mode: also reads imported files and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
// ChoiceBlock — preset-author-declared named variables (POV/tense/style); the macro engine exposes
// them as `{{getvar::<name>}}` / `{{<name>}}`.
const choiceBlockOptionSchema = z
  .object({
    label: z.string().min(MIN_ID_LENGTH).max(MAX_CHOICE_LABEL_LENGTH),
    value: z.string().max(MAX_CHOICE_VALUE_LENGTH),
  })
  .strip();
// Strip mode: also reads imported files and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
export const choiceBlockSchema = z
  .object({
    name: z.string().min(MIN_ID_LENGTH).max(MAX_NAME_LENGTH),
    question: z.string().min(MIN_QUESTION_LENGTH).max(MAX_QUESTION_LENGTH),
    options: z.array(choiceBlockOptionSchema).min(MIN_CHOICE_OPTIONS).max(MAX_CHOICE_OPTIONS),
    defaultValue: z.string().max(MAX_CHOICE_VALUE_LENGTH).optional(),
    multiSelect: z.boolean().default(false),
    separator: z.string().max(MAX_SEPARATOR_LENGTH).default(", "),
    randomPick: z.boolean().default(false),
  })
  .strip();
export type ChoiceBlockSpec = z.infer<typeof choiceBlockSchema>;

/** The per-chat ChoiceBlock PICKS bag (`chats.variableValues`, written by `setVariables`): variable name →
 *  the picked option value. The `userMacroValuesSchema` sibling — FLAT because a ChoiceBlock pick is one
 *  string (a `multiSelect` pick is its chosen values `separator`-joined, the exact shape
 *  `resolveChoiceVariables` splits again at turn time). An absent key OR an empty string is UNSET (the
 *  resolver treats both alike): the turn falls back to the declared `defaultValue`, else the first option. */
export const choiceBlockValuesSchema = z.record(z.string().max(MAX_NAME_LENGTH), z.string().max(MAX_CHOICE_VALUE_LENGTH));
export type ChoiceBlockValues = z.infer<typeof choiceBlockValuesSchema>;

// ══════════════════════════════════════════════════════════════════════════════════════════════════
// User macros (the typed-input fold). The DEFINITION home is
// preset/game CONFIG (D345 — never a global runtime): `promptConfig.userMacros` here and
// `rpg_games.config.userMacros` (contracts/rpg/config.ts imports THIS schema — one shape, two homes).
// The vocabulary (kinds/arg-types/name shape) derives from `@orb/kit/macro` — the engine half
// (`registerUserMacros`/`resolveUserMacroInputs`, kit/macro/user-macros.ts) consumes exactly these
// shapes. A name colliding with a builtin is refused
// at REGISTRATION (never silently shadowed) — the schema pins only the parseable-name shape.
// ══════════════════════════════════════════════════════════════════════════════════════════════════

export const MAX_USER_MACROS = 100;
const MAX_USER_MACRO_ARGS = 16;
const MAX_USER_MACRO_INPUTS = 16;

// Strip mode: also reads imported files and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
/** One declared positional arg — kit's `MacroArgDef` authored (checkMacroArgs enforces it at render). */
const userMacroArgSchema = z
  .object({
    name: z.string().regex(MACRO_NAME_RE).max(MAX_NAME_LENGTH),
    type: z.enum(MACRO_ARG_TYPES).default("string"),
    optional: z.boolean().default(false),
    default: z.string().max(MAX_CHOICE_VALUE_LENGTH).optional(),
    description: z.string().max(MAX_QUESTION_LENGTH).optional(),
  })
  .strip();

// Strip mode: also reads imported files and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
const userMacroInputOptionSchema = z
  .object({
    label: z.string().min(MIN_ID_LENGTH).max(MAX_CHOICE_LABEL_LENGTH),
    value: z.string().max(MAX_CHOICE_VALUE_LENGTH),
  })
  .strip();

// Strip mode: also reads imported files and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
/** One typed input: a FLAT shape (kind + per-kind knobs, the ChoiceBlock editor idiom) — the
 *  semantics table lives on kit's `UserMacroInputDef` (resolveUserMacroInputs is the ONE resolution
 *  home). Every knob is defaulted so a stored def predating a knob self-heals at the parse seam. */
const userMacroInputSchema = z
  .object({
    kind: z.enum(USER_MACRO_INPUT_KINDS),
    name: z.string().regex(MACRO_NAME_RE).max(MAX_NAME_LENGTH),
    label: z.string().max(MAX_QUESTION_LENGTH).default(""),
    options: z.array(userMacroInputOptionSchema).max(MAX_CHOICE_OPTIONS).default([]),
    separator: z.string().max(MAX_SEPARATOR_LENGTH).default(", "),
    onValue: z.string().max(MAX_CHOICE_VALUE_LENGTH).default("true"),
    offValue: z.string().max(MAX_CHOICE_VALUE_LENGTH).default(""),
    defaultValue: z.string().max(MAX_CHOICE_VALUE_LENGTH).default(""),
  })
  .strip();

// Strip mode: also reads imported files and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
/** One user macro definition. `args` must declare optionals as a CONTIGUOUS SUFFIX (the arity model
 *  counts on it — the same shape rule the builtin metadata follows). */
export const userMacroSchema = z
  .object({
    name: z.string().regex(MACRO_NAME_RE).max(MAX_NAME_LENGTH),
    description: z.string().max(MAX_QUESTION_LENGTH).default(""),
    args: z.array(userMacroArgSchema).max(MAX_USER_MACRO_ARGS).default([]),
    body: z.string().max(MAX_TEXT_LENGTH),
    inputs: z.array(userMacroInputSchema).max(MAX_USER_MACRO_INPUTS).default([]),
    strict: z.boolean().default(false),
  })
  .strip()
  .superRefine((def, ctx) => {
    const firstOptional = def.args.findIndex((a) => a.optional);
    if (firstOptional !== -1 && def.args.slice(firstOptional).some((a) => !a.optional)) {
      ctx.addIssue({ code: "custom", message: "optional args must form a contiguous suffix after the required ones", path: ["args"] });
    }
  });
export type UserMacroSpec = z.infer<typeof userMacroSchema>;

// Drift guard: the authored schema must produce EXACTLY kit's UserMacroDef — the engine half consumes it
// unmapped. A schema field diverging from the kit shape is a compile error here, not a runtime surprise.
const [_userMacroIsKitDef]: [UserMacroSpec extends UserMacroDef ? true : never] = [true];

// The per-turn per-user input VALUES bag: macro name → input name → pick. This is the WIRE shape
//  the FOREIGN-inputs threading (`ResolveForeignInputsOp`, the post-P2 stint) carries UNRESHAPED into
//  kit's `resolveUserMacroInputs` — string (single-select) · boolean (boolean-toggle) · string[]
//  (multi-select picks / the random-pick POOL).
//
//  This schema bounds the value's TYPE and LENGTH and can never bound its VOCABULARY: it is per-VALUE, and
//  the declared `options` live on the macro DEFINITION, one level up and in another row. The membership
//  check therefore lives at the seam that holds both — `domain/chat` `setUserMacroValues` refuses a new
//  off-vocabulary select pick (`unknown_macro_pick`) — with kit's `resolveStaticInput` as the
//  resolve-side belt for values already stored. Do not "fix" that by reshaping this union.
const userMacroInputValueSchema = z.union([
  z.string().max(MAX_CHOICE_VALUE_LENGTH),
  z.boolean(),
  z.array(z.string().max(MAX_CHOICE_VALUE_LENGTH)).max(MAX_CHOICE_OPTIONS),
]);
export const userMacroValuesSchema = z.record(z.string().max(MAX_NAME_LENGTH), z.record(z.string().max(MAX_NAME_LENGTH), userMacroInputValueSchema));
export type UserMacroValues = z.infer<typeof userMacroValuesSchema>;

// The values-bag wire type must stay assignable to kit's per-macro bag (the threading passes it through).
const [_valueIsKitValue]: [z.infer<typeof userMacroInputValueSchema> extends UserMacroInputValue ? true : never] = [true];

/** Current blob shape. Bump + add a lift below when the shape changes. A bump also owes a forward db migration:
 *  `presets.schema_version` defaults to this value (`@orb/db` schema/preset), so the migration chain must record
 *  the new DEFAULT. */
export const PROMPT_CONFIG_SCHEMA_VERSION = 10;
const SCHEMA_VERSION_V1 = 1; // walk floor — a versionless/garbage blob probes as v1
const SCHEMA_VERSION_V2 = 2;
const SCHEMA_VERSION_V3 = 3;
const SCHEMA_VERSION_V4 = 4;
const SCHEMA_VERSION_V5 = 5;
const SCHEMA_VERSION_V6 = 6;
const SCHEMA_VERSION_V7 = 7;
const SCHEMA_VERSION_V8 = 8;
const SCHEMA_VERSION_V9 = 9;
const SCHEMA_VERSION_V10 = 10;

// Strip mode: also reads imported files and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
/** The per-preset format-string overrides. Every key is optional and blank-means-default. NO carrier refine
 *  here on purpose — this schema is also the READ path (`parsePromptConfig` degrades a failed parse to
 *  DEFAULT_PROMPT_CONFIG), so refusing on read would nuke an entire stored preset over one bad wrapper. The
 *  guard rides `promptConfigWriteSchema` below. */
const formatStringsSchema = z
  .object({
    continueNudge: z.string().max(MAX_INJECTION_TEMPLATE_LENGTH).optional(),
    impersonateNudge: z.string().max(MAX_INJECTION_TEMPLATE_LENGTH).optional(),
    responseNudge: z.string().max(MAX_INJECTION_TEMPLATE_LENGTH).optional(),
    wiFormat: z.string().max(MAX_INJECTION_TEMPLATE_LENGTH).optional(),
    newChatMarker: z.string().max(MAX_INJECTION_TEMPLATE_LENGTH).optional(),
  })
  .strip();

// Strip mode: also reads imported files and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
export const promptConfigSchema = z
  .object({
    schemaVersion: z.int().positive().default(PROMPT_CONFIG_SCHEMA_VERSION),
    sections: readSectionsSchema,
    // `.catch({})` bounds a malformed params blob to JUST this field — `userIntentSchema` is strict,
    // so without this a single unknown nested key would degrade the WHOLE preset to DEFAULT_PROMPT_CONFIG. A refused
    // `claudeEnv` name is dropped before the parse, so it costs that name alone (D372).
    params: z.preprocess(withoutRefusedClaudeEnv, userIntentSchema).catch({}).default({}),
    // NO `regexScripts` (D121-E): a preset's regex set is a REFERENCE list in `preset_regex_scripts`, not an
    // embedded copy. `promptConfigSchema` is a plain (non-strict) object, so a stored pre-D121-E blob simply
    // strips the retired key at the parse seam — no lift, no schema bump; the owner re-attaches by hand
    // (BACKREST-MANUAL, the ruled NO-LEGACY carryover posture).
    variables: z.array(choiceBlockSchema).max(MAX_VARIABLES).default([]),
    // Preset-authored user macros — additive defaulted (a pre-MU blob parses; no
    // version bump needed, the `variables`/`guidedActions` precedent).
    userMacros: z.array(userMacroSchema).max(MAX_USER_MACROS).default([]),
    namesBehavior: z.enum(NAMES_BEHAVIOR).optional(),
    continuePostfix: z.enum(CONTINUE_POSTFIX_TYPES).optional(),
    formatStrings: formatStringsSchema.optional(),
    guidedActions: guidedActionsSchema.optional(),
    // The per-PRESET PROSE-1 overrides (owner ruling: templates have ONE home and it is presets).
    // Keyed by slot id, holding the SAME `{text, baseVersion}` record every other home stores — which is why
    // `resolveProse` needs no per-home arm. Additive + `.prefault({})`, so a pre-ruling blob parses unchanged
    // and resolves every slot to its shipped default (the `variables`/`userMacros` precedent — no version bump).
    // NOT a second door for the guided/format slots: those stay in their own fields and
    // `PRESET_PROSE_SLOT_IDS` excludes them.
    prose: proseOverridesSchema,
    postProcess: z
      .object({
        collapseNewlines: z.boolean().default(false),
        trimTrailingWhitespace: z.boolean().default(false),
        dropIncompleteSentence: z.boolean().default(false),
        singleLine: z.boolean().default(false),
      })
      .strip()
      .optional(),
    // Inline `<think>` reasoning-tag fallback: native reasoning is always preferred; this only fires when
    // the reply has no native reasoning AND `autoParse` is on. Defaults OFF (opt-in per preset).
    reasoningParse: z
      .object({
        autoParse: z.boolean().default(false),
        prefix: z.string().default(THINK_PREFIX_DEFAULT),
        suffix: z.string().default(THINK_SUFFIX_DEFAULT),
      })
      .strip()
      .optional(),
  })
  .strip();
export type PromptConfig = z.infer<typeof promptConfigSchema>;

// ── THE PIPELINE ORDER (the ONE declaration of what runs when) ─────────────────────────────────────
// The order the prompt-side and reply-side transforms execute in is a FACT OF THE ENGINE, declared once here
// and CONSUMED: `applyReceivePostProcess`/`applyAssemblePostProcess` iterate the two flag tuples below,
// and the preset editor's Transforms readout renders its rows off the lanes. It lives in `contracts` because it
// is the one shape both the server executor and the client readout must agree on, and the cake gives them
// no lower shared home that can see `postProcess`'s keys.
//
// WHAT IS DELIBERATELY NOT A STEP: the per-speaker reply clean (`cleanPerSpeakerContent`, which runs
// between the post-process block and the `REASONING` pass). It is driven by the TURN's shape, not by a
// preset switch, so a row for it in a preset editor would name a control that does not exist there. Its
// absence does not make the printed order wrong — every step that IS printed keeps its true position.

/** One post-process switch, by the side of the pipeline it runs on. */
export type PostProcessFlag = keyof NonNullable<PromptConfig["postProcess"]>;

// WHICH LANE EACH SWITCH RUNS ON — a TOTAL map over the schema's own keys, so a new switch must answer the lane
// question and a renamed one fails `tsc` here (`collapseNewlines` is the assemble one: the reply path never calls it).
const POST_PROCESS_LANE = {
  singleLine: "receive",
  dropIncompleteSentence: "receive",
  trimTrailingWhitespace: "receive",
  collapseNewlines: "assemble",
} as const satisfies Readonly<Record<PostProcessFlag, "assemble" | "receive">>;

type FlagsOnLane<L extends "assemble" | "receive"> = { [K in PostProcessFlag]: (typeof POST_PROCESS_LANE)[K] extends L ? K : never }[PostProcessFlag];
export type ReceivePostProcessFlag = FlagsOnLane<"receive">;
export type AssemblePostProcessFlag = FlagsOnLane<"assemble">;

/** The RECEIVE switches in the order `applyReceivePostProcess` applies them — single-line FIRST (the most
 *  aggressive cut), so the later sentence/whitespace trims operate on the already-reduced line. That the
 *  tuple is COMPLETE (a receive-lane flag left out here would simply never run) is checked against the schema's own key set. */
export const RECEIVE_POST_PROCESS_ORDER = [
  "singleLine",
  "dropIncompleteSentence",
  "trimTrailingWhitespace",
] as const satisfies readonly ReceivePostProcessFlag[];

/** The ASSEMBLE switches, same contract on the prompt side (`applyAssemblePostProcess`). The split is the
 *  point: a flag in this tuple runs on a rendered system half and NEVER on a reply. */
export const ASSEMBLE_POST_PROCESS_ORDER = ["collapseNewlines"] as const satisfies readonly AssemblePostProcessFlag[];

/** ONE step of a lane. `native-reasoning` and `reasoning-parse` are the reply's two reasoning-source arms
 *  (native is always preferred; the inline `<think>` parse only fires when the reply carried no native
 *  channel AND `autoParse` is on) — the parse is a real executor step and the native arm is the gate on it. */
export type PromptPipelineStep =
  | { readonly kind: "native-reasoning" }
  | { readonly kind: "reasoning-parse" }
  | { readonly kind: "regex"; readonly pass: RegexPass; readonly targets: readonly RegexTarget[] }
  | { readonly kind: "post-process"; readonly flag: PostProcessFlag };

/** A step's STABLE identity — the key a total label map is keyed by and the token an order pin compares.
 *  Never a rendered string (the copy is the client's), and never an index (the index IS the drift). */
export function pipelineStepKey(step: PromptPipelineStep): string {
  if (step.kind === "regex") {
    return `regex:${step.pass}:${step.targets.join("+")}`;
  }
  if (step.kind === "post-process") {
    return `post-process:${step.flag}`;
  }
  return step.kind;
}

/** THE PROMPT-SIDE LANE. The save pass rewrites the draft before it is persisted, the prompt pass rewrites each
 *  world-info entry as it is rendered, the ASSEMBLE collapse runs on the joined system halves at the end of BUILD,
 *  and only then does the prompt pass rewrite the assembled transcript on its way to the wire, the stage whose
 *  output never becomes canon. */
export const PROMPT_LANE_STEPS: readonly PromptPipelineStep[] = [
  { kind: "regex", pass: "save", targets: ["USER_INPUT"] },
  { kind: "regex", pass: "prompt", targets: ["WORLD_INFO"] },
  ...ASSEMBLE_POST_PROCESS_ORDER.map((flag): PromptPipelineStep => ({ kind: "post-process", flag })),
  { kind: "regex", pass: "prompt", targets: ["USER_INPUT", "AI_OUTPUT"] },
];

/** THE REPLY-SIDE LANE, in the order `applyReceiveTransforms` runs it: the inline-reasoning demux, the save
 *  pass over the content, the post-process block, then the save pass over the demuxed reasoning, and last,
 *  client-side, the display pass, which changes what you read and never touches the wire. */
export const REPLY_LANE_STEPS: readonly PromptPipelineStep[] = [
  { kind: "native-reasoning" },
  { kind: "reasoning-parse" },
  { kind: "regex", pass: "save", targets: ["AI_OUTPUT"] },
  ...RECEIVE_POST_PROCESS_ORDER.map((flag): PromptPipelineStep => ({ kind: "post-process", flag })),
  { kind: "regex", pass: "save", targets: ["REASONING"] },
  { kind: "regex", pass: "display", targets: ["USER_INPUT", "AI_OUTPUT", "REASONING"] },
];

/** One PROSE slot whose pre-substitution token IS its payload slot — the `FormatCarrierToken` sibling for the
 *  frames that store in `promptConfig.prose` instead of `formatStrings`. */
export interface ProseCarrierToken {
  readonly slotId: ProseSlotId;
  /** The token NAME, brace-less — the key `spliceProseTokens` splices by, and what `hasProseToken` recognises. */
  readonly name: string;
  /** The BRACED spelling — what the refusal message says and what the editor's chip shows. It is also the exact
   *  string the slot's own `requiredMacros` carries. */
  readonly token: string;
}

/** PROSE CARRIER slots — the write guard's SECOND enumeration (owner ruling,
 *  option C). The user-note frame carries `{{note}}`, the game-notes frame `{{reminder}}`, the choices-teach frame
 *  `{{teach}}` and the story-direction frame `{{guidance}}`, each the injection's ENTIRE payload:
 *  `spliceProseTokens` is a replace, so an override that drops the token matches nothing and the frame ships as
 *  an empty wrapper (`[Note from user: ]`) with the author's note gone. That is byte-for-byte the `{{entry}}`
 *  failure the carrier ruling refuses, so these refuse with it.
 *
 *  WHY A SECOND LIST rather than a row in `FORMAT_STRING_CARRIER_TOKENS`: that enum keys off `FormatStringKey`
 *  and its loop reads `config.formatStrings`. These frames are `kind:"format"` rows in the same Templates tab,
 *  but their STORAGE is `promptConfig.prose[<slot id>].text` — a different field with a different key type, so
 *  the enum structurally cannot absorb them.
 *
 *  WHAT DID NOT CHANGE: PROSE-1's general `requiredMacros` stays a LINT (`contracts/prose-slot` — "a lint in
 *  the editor, never a block"). That posture is ruled and correct for VOICE macros, whose absence weakens
 *  prose. This list is not a widening of it — it names the slots whose token absence DELETES content, which
 *  is the carrier-bucket's own membership test.
 *
 *  A new prose carrier = one row here; the refine below reads nothing else. */
const PROSE_CARRIER_TOKENS = [
  { slotId: "chat.injection.userNote", name: "note", token: "{{note}}" },
  { slotId: "rpg.reminder.frame", name: "reminder", token: "{{reminder}}" },
  { slotId: "chat.teach.choicesFrame", name: "teach", token: "{{teach}}" },
  { slotId: "automation.guidance.frame", name: "guidance", token: "{{guidance}}" },
] as const satisfies readonly ProseCarrierToken[];

/** THE CARRIER PREDICATE — every stored note-frame override that is non-blank and DROPPED its token, i.e.
 *  exactly the set {@link promptConfigWriteSchema} refuses.
 *
 *  EXPORTED because the refusal needs a SECOND consumer, not a second spelling: the preset editor's form
 *  validator holds the autosave on this (`validatePresetProse`), so a host who deletes `{{note}}` sees the save
 *  withheld with the reason in the field — instead of the autosave firing and bouncing off the server, which is
 *  the exact fail-shape the over-cap prose regime already fixed on this surface. The server guard stays the
 *  FLOOR regardless: an import, a foreign API write and a preset file never pass through an editor. */
export function proseCarrierMisses(prose: ProseOverrides): readonly ProseCarrierToken[] {
  return PROSE_CARRIER_TOKENS.filter((carrier) => {
    const text = prose[carrier.slotId]?.text;
    // `hasProseToken`, never a hand-rolled `includes`: the splice recognises `{{ note }}` and `{{NOTE}}` too,
    // and a refusal stricter than the renderer would bounce text that works.
    return text !== undefined && text.trim().length > 0 && !hasProseToken(text, carrier.name);
  });
}

/** THE WRITE BOUNDARY (the `injectionDirectiveSchema` → wire-guard layering precedent, `@orb/kit/injection`):
 *  `promptConfigSchema` plus the guards that may REFUSE an author's edit. The transport create/update procs
 *  parse through THIS; every read path (`parsePromptConfig`, `parsePresetFile`, the assembler) keeps the
 *  plain schema, so a preset already carrying a broken wrapper still LOADS (and the editor can show it) —
 *  a refusal on read would degrade the whole preset to default over one field.
 *
 *  ONE guard, TWO enumerations — the carrier-token refusal over `FORMAT_STRING_CARRIER_TOKENS` (the
 *  `formatStrings` field) and over `PROSE_CARRIER_TOKENS` (the `prose` blob). Blank/absent is legal on both:
 *  blank means "the shipped default rides", the storage semantic everywhere in this schema. */
export const promptConfigWriteSchema = promptConfigSchema
  // The read schema's `.catch({})` heals a stored blob; on a write it would silently reset every knob over one
  // stray key, so the write door takes `params` strictly and refuses (Spine-Config "Degrading is read-only"). The
  // server-parameter bounds sit here only: a preset stored past one still reads with every setting kept. The word knobs a
  // turn's expansion writes are no stored setting: a preset carries its words as `wordLists` and `wordExtras` (D358).
  .extend({
    params: userIntentSchema.omit({ bannedStrings: true, logitBias: true }).extend({ serverParams: declaredParamValuesWriteSchema.optional() }).default({}),
    sections: writeSectionsSchema,
  })
  .superRefine((config, ctx): void => {
    const formatStrings = config.formatStrings;
    if (formatStrings !== undefined) {
      for (const { key, token } of FORMAT_STRING_CARRIER_TOKENS) {
        const text = formatStrings[key];
        if (text !== undefined && text.trim().length > 0 && !text.includes(token)) {
          ctx.addIssue({
            code: "custom",
            path: ["formatStrings", key],
            message: `${key} must contain ${token} — that is where the wrapped content lands, so without it the content is dropped. Leave it blank to use the default.`,
          });
        }
      }
    }
    for (const { slotId, token } of proseCarrierMisses(config.prose)) {
      ctx.addIssue({
        code: "custom",
        path: ["prose", slotId, "text"],
        message: `${slotId} must contain ${token} — that is where the injection's own content lands, so without it the note ships as an empty frame. Leave it blank to use the default.`,
      });
    }
  }) satisfies z.ZodType<PromptConfig>;

// ── The lift chain (maps a blob at version N → N+1; the versioned-config primitive walks it) ───────
type RawSection = Record<string, unknown>;
const isMarker = (s: RawSection, m: string): boolean => s["type"] === "marker" && s["marker"] === m;

/** v1→v2 per-section transform. Returns `null` to DROP the section: `jailbreak` content folds into
 *  `post_history`'s template; the literal `'main'` becomes a `main_prompt` marker. */
function liftSectionV1(s: RawSection, jailbreakContent: string | undefined): RawSection | null {
  if (isMarker(s, "char_system")) {
    return null;
  }
  if (isMarker(s, "jailbreak")) {
    return null;
  }
  if (s["type"] === "literal" && s["id"] === "main") {
    return {
      type: "marker",
      id: "main",
      name: typeof s["name"] === "string" ? s["name"] : "Main",
      marker: "main_prompt",
      role: s["role"] ?? "system",
      enabled: s["enabled"] ?? true,
      template: typeof s["content"] === "string" ? s["content"] : "",
    };
  }
  if (isMarker(s, "post_history")) {
    const existing = typeof s["template"] === "string" ? s["template"] : "";
    return { ...s, template: jailbreakContent ?? existing };
  }
  return s;
}

/** Insert a `chat_history` pivot immediately before `post_history` when one exists and no pivot is
 *  present yet. Mutates `lifted`. */
function insertChatHistoryPivot(lifted: RawSection[]): void {
  const hasPivot = lifted.some((s): boolean => isMarker(s, "chat_history"));
  const phIdx = lifted.findIndex((s): boolean => isMarker(s, "post_history"));
  if (!hasPivot && phIdx >= 0) {
    lifted.splice(phIdx, 0, {
      type: "marker",
      id: "chat-history",
      name: "Chat history",
      marker: "chat_history",
      role: "system",
      enabled: true,
    });
  }
}

const CONFIG_LIFTS: Record<number, (config: Record<string, unknown>) => Record<string, unknown>> = {
  1: (c): Record<string, unknown> => {
    const sections = Array.isArray(c["sections"]) ? (c["sections"] as RawSection[]) : [];
    const jailbreak = sections.find((s): boolean => isMarker(s, "jailbreak"));
    const jailbreakTemplate = jailbreak?.["template"];
    const jailbreakContent = typeof jailbreakTemplate === "string" ? jailbreakTemplate : undefined;

    const lifted: RawSection[] = [];
    for (const s of sections) {
      const next = liftSectionV1(s, jailbreakContent);
      if (next !== null) {
        lifted.push(next);
      }
    }
    insertChatHistoryPivot(lifted);

    return { ...c, schemaVersion: SCHEMA_VERSION_V2, sections: lifted };
  },
  // v2 → v3: purely additive (trigger, inject.order optional/defaulted). Stamp the version only.
  2: (c): Record<string, unknown> => ({ ...c, schemaVersion: SCHEMA_VERSION_V3 }),
  // v3 → v4: `compaction.mode:"off"` is retired (compaction is a SAFETY property — a chat may never error from
  // context growth). A stored "off" lifts to "managed" (our durable marker); all other fields untouched.
  3: (c): Record<string, unknown> => ({ ...c, schemaVersion: SCHEMA_VERSION_V4, params: liftCompactionOff(c["params"]) }),
  // v4 → v5 (redesign G8): the Default/Custom/SILENT tri-state is retired. Silent's stored form was
  // `template: ""` ("render nothing") — which is the ENABLE mechanism wearing a second face. A stored
  // empty template becomes `{ template: undefined, enabled: false }`: the marker is off, and clearing the
  // field in the editor now means "the built-in default rides" for every section alike.
  4: (c): Record<string, unknown> => ({ ...c, schemaVersion: SCHEMA_VERSION_V5, sections: liftSilentTemplates(c["sections"]) }),
  // v5 → v6: `params.maxBudgetUsd` is DELETED (owner ruling, resolving the redesign's D6 fork:
  // the knob had no editor on any surface, so no user could ever set, see, or clear it). A LIFT and not a
  // silent drop, because `userIntentSchema` is strict and `promptConfigSchema` `.catch({})`s the whole
  // params blob on a parse failure: without this, one stored budget key would take EVERY other knob on that
  // preset down with it. Strip the key, keep the rest.
  5: (c): Record<string, unknown> => ({ ...c, schemaVersion: SCHEMA_VERSION_V6, params: liftDropMaxBudgetUsd(c["params"]) }),
  // v6 → v7: the `databank` marker + its DEFAULT_PROMPT_CONFIG section. STAMP-ONLY, the v2→v3
  // precedent: the addition is purely additive to the marker vocabulary, so a stored blob at v6 is already a
  // valid v7 blob and NOTHING of an author's config is rewritten — a user-owned preset survives this lift
  // byte-identical but for the version stamp. The bump exists for the SEEDER: `ensureSystemDefaultPreset`
  // reseeds the ownerless row only when its stored version is below the default's, so
  // without it an existing install's built-in preset would keep the slotless arrangement forever. A stored
  // OWNED preset that names no slot is DELIBERATELY left alone — the per-chat Documents warning chip covers
  // those (an imported ST preset is never silently rewritten), the owner's ruled shape for a slotless preset.
  6: (c): Record<string, unknown> => ({ ...c, schemaVersion: SCHEMA_VERSION_V7 }),
  // v7 → v8: DEFAULT_PROMPT_CONFIG moves memory, databank and the guided instruction below the pivot
  // (D251). STAMP-ONLY, the v6→v7 precedent: the bump exists so the boot seeder reseeds the ownerless
  // rows; a stored OWNED preset keeps its author's order byte-identical but for the version stamp.
  7: (c): Record<string, unknown> => ({ ...c, schemaVersion: SCHEMA_VERSION_V8 }),
  // v8 → v9: the quality dial is retired and a preset's stored `params.quality` is dropped (owner ruling: the fold stays on
  // a message variant's recorded params, not on presets). A fold would write `effort` and `temperature`, which a background
  // role reads from its preset (D304), so a `deep` preset would run every summary at high effort. A LIFT and not a silent
  // drop for the same reason as v5 → v6: `userIntentSchema` is strict, so a leftover key would drop every other knob.
  8: (c): Record<string, unknown> => ({ ...c, schemaVersion: SCHEMA_VERSION_V9, params: liftDropQuality(c["params"]) }),
  // v9 → v10: the per-preset banned phrases and word bias become the preset's inline word extras (D358). A LIFT for the
  // v5 → v6 reason: the write door no longer takes either key, and a stored one must keep its meaning.
  9: (c): Record<string, unknown> => ({ ...c, schemaVersion: SCHEMA_VERSION_V10, params: liftWordKnobs(c["params"]) }),
};

// A stored entry as a v10 extra: trimmed, within the phrase cap, an effect on the scale. `null` = nothing to keep.
function liftedExtra(phrase: unknown, effect: unknown): WordEntry | null {
  if (typeof phrase !== "string" || typeof effect !== "number" || !Number.isFinite(effect)) {
    return null;
  }
  const trimmed = phrase.trim();
  if (trimmed.length === 0 || trimmed.length > WORD_PHRASE_MAX) {
    return null;
  }
  return { phrase: trimmed, effect: Math.round(Math.min(WORD_EFFECT_MAX, Math.max(WORD_EFFECT_BAN, effect))) };
}

/** v9→v10: `params.bannedStrings` (each a ban) and `params.logitBias` (each its own value) move into
 *  `params.wordExtras`. A phrase in both stays a ban, the rule the bias spelling already followed. Non-object params /
 *  a blob that carried neither pass through UNTOUCHED (by reference). */
function liftWordKnobs(params: unknown): unknown {
  if (!(isPlainObject(params) && ("bannedStrings" in params || "logitBias" in params))) {
    return params;
  }
  const { bannedStrings, logitBias, ...rest } = params;
  const byKey = new Map<string, WordEntry>();
  const bias = isPlainObject(logitBias) ? Object.entries(logitBias) : [];
  for (const [phrase, value] of bias) {
    const extra = liftedExtra(phrase, value);
    if (extra !== null) {
      byKey.set(wordPhraseKey(extra.phrase), extra);
    }
  }
  for (const phrase of Array.isArray(bannedStrings) ? bannedStrings : []) {
    const extra = liftedExtra(phrase, WORD_EFFECT_BAN);
    if (extra !== null) {
      byKey.set(wordPhraseKey(extra.phrase), extra);
    }
  }
  const wordExtras = [...byKey.values()];
  return wordExtras.length === 0 ? rest : { ...rest, wordExtras };
}

/** v8→v9: drop the retired `quality`; an `effort` or `temperature` the preset states stays. Non-object params / a blob
 *  that never carried it pass through UNTOUCHED (by reference). */
function liftDropQuality(params: unknown): unknown {
  if (!(isPlainObject(params) && "quality" in params)) {
    return params;
  }
  const { quality: _retired, ...rest } = params;
  return rest;
}

/** v5→v6: drop the retired `maxBudgetUsd` knob. Non-object params / a blob that never carried it pass
 *  through UNTOUCHED (by reference where nothing changes — the same shape every lift above uses). */
function liftDropMaxBudgetUsd(params: unknown): unknown {
  if (params === null || typeof params !== "object" || !("maxBudgetUsd" in params)) {
    return params;
  }
  const { maxBudgetUsd: _retired, ...rest } = params as Record<string, unknown>;
  return rest;
}

/** v4→v5: `template: ""` ⇒ drop the template AND disable the section. Non-array sections / non-object
 *  entries / a non-empty template pass through untouched (by reference where nothing changes). */
function liftSilentTemplates(sections: unknown): unknown {
  if (!Array.isArray(sections)) {
    return sections;
  }
  return sections.map((entry: unknown): unknown => {
    if (!isPlainObject(entry)) {
      return entry;
    }
    const section: RawSection = entry;
    if (section["template"] !== "") {
      return entry;
    }
    const { template: _silent, ...rest } = section;
    return { ...rest, enabled: false };
  });
}

/** v3→v4: map a stored `params.compaction.mode:"off"` → `"managed"`. Non-object params / absent compaction / a
 *  non-"off" mode pass through untouched (return by reference where nothing changes). */
function liftCompactionOff(params: unknown): unknown {
  if (!isPlainObject(params)) {
    return params;
  }
  const compaction = params["compaction"];
  if (!isPlainObject(compaction) || compaction["mode"] !== "off") {
    return params;
  }
  return { ...params, compaction: { ...compaction, mode: "managed" } };
}

/** The version a versioned blob probes as: its positive-integer `schemaVersion`, else v1 (the floor). */
function probeSchemaVersion(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= SCHEMA_VERSION_V1 ? value : SCHEMA_VERSION_V1;
}

/** The starter arrangement (used when a chat pins no preset). */
export const DEFAULT_PROMPT_CONFIG: PromptConfig = {
  schemaVersion: PROMPT_CONFIG_SCHEMA_VERSION,
  sections: [
    {
      type: "marker",
      id: mintPromptSectionId("main"),
      name: "Main",
      marker: "main_prompt",
      role: "system",
      enabled: true,
      // NO `template`: the starter framing is `DEFAULT_MARKER_TEMPLATES.main_prompt`, so
      // the built-in ships this section UNSET like every other marker — the editor ghosts the default and
      // the `custom` cue stays honest. Same bytes on the wire (the assembler's `?? DEFAULT_MARKER_TEMPLATES`).
    },
    {
      type: "marker",
      id: mintPromptSectionId("wi-before"),
      name: "World info (before)",
      marker: "world_info_before",
      role: "system",
      enabled: true,
    },
    {
      type: "marker",
      id: mintPromptSectionId("char-desc"),
      name: "Description",
      marker: "char_description",
      role: "system",
      enabled: true,
    },
    {
      type: "marker",
      id: mintPromptSectionId("char-pers"),
      name: "Personality",
      marker: "char_personality",
      role: "system",
      enabled: true,
    },
    {
      type: "marker",
      id: mintPromptSectionId("scenario"),
      name: "Scenario",
      marker: "scenario",
      role: "system",
      enabled: true,
    },
    {
      type: "marker",
      id: mintPromptSectionId("persona"),
      name: "User persona",
      marker: "persona",
      role: "system",
      enabled: true,
    },
    {
      type: "marker",
      id: mintPromptSectionId("wi-after"),
      name: "World info (after)",
      marker: "world_info_after",
      role: "system",
      enabled: true,
    },
    {
      type: "marker",
      id: mintPromptSectionId("examples"),
      name: "Dialogue examples",
      marker: "dialogue_examples",
      role: "system",
      enabled: true,
    },
    // THE PIVOT — sections before build the system block; sections after land after the conversation.
    {
      type: "marker",
      id: mintPromptSectionId("chat-history"),
      name: "Chat history",
      marker: "chat_history",
      role: "system",
      enabled: true,
    },
    // Memory, databank and the guided instruction change every turn, so they sit BELOW the pivot (D251):
    // above it they would rewrite the system prompt each turn and cost the whole history its cache. Below it
    // each is depth-0 tail content, a system row where the model takes one and folded into the user tail
    // elsewhere.
    {
      type: "marker",
      id: mintPromptSectionId("memory"),
      name: "Memory",
      marker: "memory",
      role: "system",
      enabled: true,
    },
    // Attached documents feed out of the box: seated immediately after `memory` ("exactly parallel to
    // {{memory}}"; the rpg GM preset's `continuity` region, D58).
    {
      type: "marker",
      id: mintPromptSectionId("databank"),
      name: "Databank",
      marker: "databank",
      role: "system",
      enabled: true,
    },
    {
      type: "marker",
      id: mintPromptSectionId("guided-instruction"),
      name: "Guided instruction",
      marker: "guided_instruction",
      role: "system",
      enabled: true,
    },
    // Post-history ("jailbreak") — after the pivot; a card's `post_history_instructions` overrides in place.
    {
      type: "marker",
      id: mintPromptSectionId("post-history"),
      name: "Post-history",
      marker: "post_history",
      role: "system",
      enabled: true,
    },
  ],
  params: {},
  variables: [],
  userMacros: [],
  formatStrings: { ...DEFAULT_FORMAT_STRINGS },
  guidedActions: DEFAULT_GUIDED_ACTIONS,
  // EMPTY, not the shipped framing bytes: an override record IS the "the host wrote this" signal, so seeding
  // it would make every new preset read Customized and would freeze today's wording into stored data that a
  // revised default could never reach. Absent ⇒ the slot's own text, byte-identical.
  prose: {},
};

export const promptConfigConfig = defineVersionedConfig<PromptConfig>({
  schema: promptConfigSchema,
  version: PROMPT_CONFIG_SCHEMA_VERSION,
  lifts: CONFIG_LIFTS,
  default: DEFAULT_PROMPT_CONFIG,
});

/** Parse a stored config blob, lifting older shapes forward. LENIENT: a malformed blob degrades to
 *  DEFAULT_PROMPT_CONFIG rather than throwing mid-load (vs `parsePresetFile`'s STRICT validation).
 *
 *  D121-E asymmetry, deliberate — do NOT "fix" it: the retired `regexScripts` field needs NO lift here
 *  because `promptConfigSchema` is a plain (non-strict) `z.object`, so a stored pre-D121-E key is simply
 *  stripped at this seam. `UserSettings` DID take a version bump + a lift-to-drop for the same deletion,
 *  because its `USER_SETTINGS_SECTIONS` tuple is the section-PATCH door: an unlisted stored key there
 *  survives in the blob as an unaddressable orphan. Non-strict parse ⇒ strip; addressable door ⇒ lift. */
export function parsePromptConfig(raw: unknown): PromptConfig {
  return promptConfigConfig.parse(raw);
}

// ══════════════════════════════════════════════════════════════════════════════════════════════════
// Serde — the ST Chat-Completion preset importer + the neo native preset-file codec.
// `parsePresetFile` is STRICT (a broken file errors loudly); `parsePromptConfig` is LENIENT (a
// malformed stored blob degrades to default). This distinction is load-bearing — preserved here.
// ══════════════════════════════════════════════════════════════════════════════════════════════════

// ── ST Chat-Completion preset → PromptConfig (one-way importer) ───────────────────────────────────
const ST_INJECTION_ABSOLUTE = 1;
const ST_DEFAULT_DEPTH = 4;
const ST_DEFAULT_ORDER = 100;
const ST_NAMES_NONE = -1;
const ST_NAMES_DEFAULT = 0;
const ST_NAMES_COMPLETION = 1;
const ST_NAMES_CONTENT = 2;
// ST's own default is 0 = "off" (`top_a_openai`) — the same sentinel discipline as `min_p`. The sentinel is
// load-bearing: 1 would invert it (dropping a deliberate 1 and importing an "off" 0 as an explicit knob).
const ST_TOP_A_DEFAULT = 0;
const ST_MIN_P_DEFAULT = 0;
const ST_DISABLED_NUMERIC = 0; // ST top_k 0 / seed -1 / max 0 = disabled/unset

const ST_MARKERS = {
  main: "main_prompt",
  jailbreak: "post_history",
  charDescription: "char_description",
  charPersonality: "char_personality",
  scenario: "scenario",
  dialogueExamples: "dialogue_examples",
  personaDescription: "persona",
  chatHistory: "chat_history",
  worldInfoBefore: "world_info_before",
  worldInfoAfter: "world_info_after",
} as const satisfies Record<string, MarkerType>;
/** ST canonical prompt identifier → MarkerType. Identifiers not here are custom prompts (→ literals). */
const ST_IDENTIFIER_TO_MARKER: Readonly<Record<string, MarkerType>> = ST_MARKERS;

/** The templated slots no SillyTavern prompt identifier maps to, which only orb fills. */
type OrbOnlySlot = Exclude<TemplatedMarker, (typeof ST_MARKERS)[keyof typeof ST_MARKERS]>;
const ST_MAPPED_MARKERS: ReadonlySet<MarkerType> = new Set(Object.values(ST_MARKERS));
const ORB_ONLY_SLOTS = TEMPLATED_MARKERS.filter((marker): marker is OrbOnlySlot => !ST_MAPPED_MARKERS.has(marker));

type MarkerSection = Extract<PromptSection, { type: "marker" }>;
const isPivotSection = (section: PromptSection): boolean => section.type === "marker" && section.marker === "chat_history";

/** The summary slot as an import seats it. The shipped default holds no summary section, since the assembler adds an
 *  implicit one just before the pivot (`assembly/assemble.ts` withImplicitCompactSummary), so the import seats it there. */
const IMPORTED_SUMMARY_SECTION = {
  type: "marker",
  id: mintPromptSectionId("compact-summary"),
  name: "Summary",
  marker: "compact_summary",
  role: "system",
  enabled: true,
} as const satisfies MarkerSection;

/** Each orb-only slot's section, in the shipped default's order, and whether it sits before the pivot there. A slot
 *  the default does not seat, other than the summary, has no section to add and is left out. */
interface SlotSeat {
  readonly section: MarkerSection;
  readonly beforePivot: boolean;
}

function orbSlotSeats(): readonly SlotSeat[] {
  const seeded = DEFAULT_PROMPT_CONFIG.sections;
  const pivot = seeded.findIndex(isPivotSection);
  const seats = ORB_ONLY_SLOTS.flatMap((slot): (SlotSeat & { readonly index: number })[] => {
    const index = seeded.findIndex((candidate) => candidate.type === "marker" && candidate.marker === slot);
    const seed = seeded[index];
    if (seed?.type === "marker") {
      return [{ section: seed, beforePivot: index < pivot, index }];
    }
    return slot === IMPORTED_SUMMARY_SECTION.marker ? [{ section: IMPORTED_SUMMARY_SECTION, beforePivot: true, index: pivot }] : [];
  });
  return seats.sort((a, b) => a.index - b.index).map(({ section, beforePivot }) => ({ section, beforePivot }));
}
const ORB_SLOT_SECTIONS = orbSlotSeats();

/** The first key from `base` no section already holds, so the slot's id is the same on every import of one file. */
function freeSectionId(base: PromptSectionId, taken: ReadonlySet<string>): PromptSectionId {
  let id = base;
  for (let n = 2; taken.has(id); n += 1) {
    id = mintPromptSectionId(`${base}-${String(n)}`);
  }
  return id;
}

/**
 * The author's sections with a section for each orb-only slot (memory, databank, the summary, the guided instruction),
 * so retrieval reaches the prompt on an imported preset. The author's entries keep their order: only `chat_history`
 * anchors, the summary directly before it and the rest directly after it in the shipped default's order; a file with
 * no `chat_history` gets them all at the end. Each is a real section, visible, switchable and movable in the editor,
 * and carries no template, so the slot's built-in default renders.
 */
function withOrbSlots(sections: readonly PromptSection[]): { readonly sections: PromptSection[]; readonly added: readonly string[] } {
  const taken = new Set<string>(sections.map((section) => section.id));
  const seat = (section: MarkerSection): MarkerSection => {
    const id = freeSectionId(section.id, taken);
    taken.add(id);
    return { ...section, id };
  };
  const before = ORB_SLOT_SECTIONS.filter((slot) => slot.beforePivot).map((slot) => seat(slot.section));
  const after = ORB_SLOT_SECTIONS.filter((slot) => !slot.beforePivot).map((slot) => seat(slot.section));
  const pivot = sections.findIndex(isPivotSection);
  const placed =
    pivot < 0
      ? [...sections, ...before, ...after]
      : [...sections.slice(0, pivot), ...before, ...sections.slice(pivot, pivot + 1), ...after, ...sections.slice(pivot + 1)];
  return { sections: placed, added: [...before, ...after].map((section) => section.name) };
}

const PLAIN_MARKER_SET: ReadonlySet<string> = new Set(PLAIN_MARKERS);
const OVERRIDABLE_MARKERS: ReadonlySet<MarkerType> = new Set<MarkerType>(["main_prompt", "post_history"]);

// ST character_names_behavior enum → NamesBehavior.
const ST_NAMES_BEHAVIOR: Record<number, NamesBehavior> = {
  [ST_NAMES_NONE]: "none",
  [ST_NAMES_DEFAULT]: "default",
  [ST_NAMES_COMPLETION]: "completion",
  [ST_NAMES_CONTENT]: "content",
};

// ST wire field names are snake_case — they must match the foreign JSON verbatim.
const stPromptSchema = z.looseObject({
  identifier: z.string(),
  name: z.string().optional(),
  role: z.string().optional(),
  content: z.string().optional(),
  system_prompt: z.boolean().optional(),
  marker: z.boolean().optional(),
  injection_position: z.number().optional(),
  injection_depth: z.number().optional(),
  injection_order: z.number().optional(),
  injection_trigger: z.array(z.string()).optional(),
  forbid_overrides: z.boolean().optional(),
});

// Strip mode: also reads imported files.
const stOrderEntrySchema = z
  .object({
    identifier: z.string(),
    enabled: z.boolean().optional(),
  })
  .strip();

// Strip mode: also reads imported files.
const stPresetSchema = z.looseObject({
  prompts: z.array(stPromptSchema).optional(),
  prompt_order: z.array(z.object({ character_id: z.number(), order: z.array(stOrderEntrySchema) }).strip()).optional(),
});

interface StImportResult {
  config: PromptConfig;
  dropped: ImportFieldNote[];
  /** How many sections the import produced (markers + literals). */
  sectionCount: number;
  /** The names of the sections the import added for orb's own slots, which the file has no prompt for. */
  addedSections: readonly string[];
}

type StPrompt = z.infer<typeof stPromptSchema>;
type StOrderGroup = NonNullable<z.infer<typeof stPresetSchema>["prompt_order"]>[number];

function roleOf(prompt: StPrompt): MessageRole {
  return prompt.role === "user" || prompt.role === "assistant" ? prompt.role : "system";
}

/** A non-empty trimmed name, else the fallback id. */
function resolveSectionName(raw: string | undefined, fallback: PromptSectionId): string {
  const trimmed = raw?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : fallback;
}

/** ST injection_trigger → GenerationType[] (the enums coincide). Unknown values are dropped. */
function triggerOf(prompt: StPrompt): GenerationType[] | undefined {
  const t = prompt.injection_trigger;
  if (t === undefined || t.length === 0) {
    return;
  }
  const valid = t.filter((v): v is GenerationType => (GENERATION_TYPES as readonly string[]).includes(v));
  return valid.length > 0 ? valid : undefined;
}

/**
 * Clamp ONE foreign ST number into the bound the orb schema actually stores, recording every adjustment on
 * `dropped`. A foreign value carried through unclamped fails the whole-config schema at the parse
 * seam below, and the lenient parser answers that by returning DEFAULT_PROMPT_CONFIG — so one out-of-range
 * `injection_depth` would silently replace the user's entire preset with orb's default while `dropped`
 * stayed empty. A per-value clamp degrades ONE field, visibly.
 */
function clampForeignValue(value: number, [min, max]: readonly [number, number], field: string, dropped: ImportFieldNote[]): number {
  const clamped = Math.min(Math.max(Math.round(value), min), max);
  if (clamped !== value) {
    dropped.push({
      field,
      reason: `The file sets ${value}. This app keeps whole numbers from ${min} to ${max}, so it was imported as ${clamped}.`,
      clamped: { sent: value, landedAs: clamped },
    });
  }
  return clamped;
}

/** Absolute-depth injection (ST injection_position === ABSOLUTE) → `inject`. Foreign values are CLAMPED to
 *  the schema's bounds ({@link clampForeignValue}), never carried through to sink the whole import. */
function injectOf(prompt: StPrompt, dropped: ImportFieldNote[]): SectionInject | undefined {
  if (prompt.injection_position !== ST_INJECTION_ABSOLUTE) {
    return;
  }
  const rawDepth = Number.isFinite(prompt.injection_depth) ? (prompt.injection_depth as number) : ST_DEFAULT_DEPTH;
  const depth = clampForeignValue(rawDepth, [MIN_INJECT_DEPTH, MAX_INJECTION_DEPTH], `prompts.${prompt.identifier}.injection_depth`, dropped);
  const order = prompt.injection_order;
  if (order === undefined || order === ST_DEFAULT_ORDER) {
    return { depth };
  }
  return { depth, order: clampForeignValue(order, [INJECT_ORDER_MIN, INJECT_ORDER_MAX], `prompts.${prompt.identifier}.injection_order`, dropped) };
}

/** The optional `inject`/`trigger` fields, present only when set (shared by both section branches). */
function injectTriggerFields(inject: SectionInject | undefined, trigger: GenerationType[] | undefined): { inject?: SectionInject; trigger?: GenerationType[] } {
  return {
    ...(inject !== undefined ? { inject } : {}),
    ...(trigger !== undefined ? { trigger } : {}),
  };
}

/** The override-block fields a templated marker carries when it's one of the two overridable slots. */
function overrideFields(prompt: StPrompt, marker: MarkerType): { template?: string; forbidCharacterOverride?: boolean } {
  if (!OVERRIDABLE_MARKERS.has(marker)) {
    return {};
  }
  const content = prompt.content ?? "";
  return {
    ...(content.length > 0 ? { template: content } : {}),
    ...(prompt.forbid_overrides === true ? { forbidCharacterOverride: true } : {}),
  };
}

/** Build ONE section from an ST prompt + its prompt_order enabled flag. `dropped` collects the per-value
 *  clamps this section's foreign numbers needed. */
function sectionFromPrompt(prompt: StPrompt, id: PromptSectionId, enabled: boolean, dropped: ImportFieldNote[]): PromptSection {
  const name = resolveSectionName(prompt.name, id);
  const marker = ST_IDENTIFIER_TO_MARKER[id];
  const inject = injectOf(prompt, dropped);
  const trigger = triggerOf(prompt);
  const role = roleOf(prompt);

  if (marker !== undefined) {
    if (PLAIN_MARKER_SET.has(marker)) {
      // `trigger` only: a plain marker is a placement ANCHOR, and `injectionDepthFor` refuses to give one a
      // depth, so ST's `injection_position`/`injection_depth` have no orb reader here and stay dropped.
      return { type: "marker", id, name, marker, role, enabled, ...(trigger === undefined ? {} : { trigger }) };
    }
    return {
      type: "marker",
      id,
      name,
      marker,
      role,
      enabled,
      ...overrideFields(prompt, marker),
      ...injectTriggerFields(inject, trigger),
    };
  }

  // Custom prompt → a literal section carrying its content verbatim.
  return {
    type: "literal",
    id,
    name,
    role,
    content: prompt.content ?? "",
    enabled,
    ...injectTriggerFields(inject, trigger),
  };
}

/** Pick the authored prompt_order: ST ships a short default alongside the real arrangement — take the
 *  LONGEST (the one the author actually built). */
function pickOrder(orders: StOrderGroup[]): StOrderGroup["order"] {
  if (orders.length === 0) {
    return [];
  }
  return orders.reduce((best, o): StOrderGroup => (o.order.length > best.order.length ? o : best)).order;
}

const CONTINUE_POSTFIX_TO_ST: Readonly<Record<ContinuePostfix, string>> = {
  none: "",
  space: " ",
  newline: "\n",
  "double-newline": "\n\n",
};
const ST_CONTINUE_POSTFIX: Readonly<Partial<Record<string, ContinuePostfix>>> = Object.fromEntries(
  CONTINUE_POSTFIX_TYPES.map((postfix) => [CONTINUE_POSTFIX_TO_ST[postfix], postfix]),
);

// Top-level ST fields with no neo home — reported (when present + meaningful) so the user knows.
const DROPPABLE_FIELDS: readonly ImportFieldNote[] = [
  {
    field: "group_nudge_prompt",
    reason: "SillyTavern uses it to nudge the next speaker in a group chat. Here nudges are set per chat, so it was not imported.",
  },
  // `new_chat_prompt` is NOT here: its orb seat EXISTS —
  // `formatStrings.newChatMarker`, the history-START boundary the assembler reads
  // (`assembly/context.ts` newChatMarkerCandidate) — so `collectFormatStrings` maps it.
  // The GROUP variant stays dropped with the truthful reason: ST fires it only in group chats, and orb's
  // one boundary key is ROOM-AGNOSTIC — landing a group-only string on it would inject group framing into
  // every SOLO chat, a different behavior than the author recorded, not a translation.
  {
    field: "new_group_chat_prompt",
    reason:
      "SillyTavern uses it to open a new group chat. Here one opening line, from the new chat prompt, serves every chat, so a group-only line was not imported.",
  },
  {
    field: "new_example_chat_prompt",
    reason: "SillyTavern uses it to mark where example dialogue starts. This app has no separate line for that, so it was not imported.",
  },
  {
    field: "bias_preset_selected",
    reason: "SillyTavern uses it to pick a saved logit bias preset. This app has no saved logit bias presets, so it was not imported.",
  },
  { field: "assistant_prefill", reason: "SillyTavern starts the reply with this text. Not every provider supports that, so it was not imported." },
  {
    field: "assistant_impersonation",
    reason: "SillyTavern starts an impersonated reply with this text. This app has no such prefill, so it was not imported.",
  },
  { field: "wrap_in_quotes", reason: "SillyTavern uses it to wrap your message in quotes. This app has no such setting, so it was not imported." },
  {
    field: "function_calling",
    reason: "SillyTavern uses it to let the model call tools. Chat presets here do not switch tool calling on, so it was not imported.",
  },
  { field: "enable_web_search", reason: "SillyTavern uses it to turn on web search. This app has no such setting, so it was not imported." },
];

/** The reason for a populated top-level field the mapper neither maps nor lists. */
const UNUSED_FIELD_REASON = "This app does not use this SillyTavern setting, so it was not imported.";

/** Where the mapped ST fields land: the sampling intent, the format strings, the two prompt-config knobs, and what
 *  a field lost on the way in. */
interface StSeats {
  readonly params: Record<string, unknown>;
  readonly formatStrings: Record<string, string>;
  readonly dropped: ImportFieldNote[];
  namesBehavior?: NamesBehavior;
  continuePostfix?: ContinuePostfix;
}

type StSeatReader = (value: unknown, seats: StSeats, field: string) => void;

type NumericKnob = keyof typeof generationKnobSchemas;

/** Judge one foreign number against the stored knob's own schema, alone, so no field can sink another: a value in
 *  range lands as sent; one past the range, or a fraction where a whole number is stored, lands at the nearest stored
 *  value and is reported as clamped; a whole number past the safe integers, or one the schema still refuses at its
 *  bound (an exclusive one), is left out. */
function judgeKnob(key: NumericKnob, value: number, field: string, seats: StSeats): void {
  const stored = generationKnobSchemas[key].unwrap();
  const whole = stored.format === "safeint";
  // Clamping such a value to the largest safe integer would store a number the file never meant.
  if (whole && !Number.isSafeInteger(Math.round(value))) {
    seats.dropped.push({ field, reason: `SillyTavern sent ${value}, past the largest whole number this app stores, so it was left out.` });
    return;
  }
  const landed = Math.min(
    Math.max(whole ? Math.round(value) : value, stored.minValue ?? Number.NEGATIVE_INFINITY),
    stored.maxValue ?? Number.POSITIVE_INFINITY,
  );
  if (!stored.safeParse(landed).success) {
    seats.dropped.push({ field, reason: `SillyTavern sent ${value}, which this app cannot store here, so it was left out.` });
    return;
  }
  seats.params[key] = landed;
  if (landed !== value) {
    seats.dropped.push({
      field,
      reason: `SillyTavern sent ${value}; it was imported as ${landed}, the nearest value this app stores.`,
      clamped: { sent: value, landedAs: landed },
    });
  }
}

/** A sampler or limit. Absent or null carries nothing, and so does a value SillyTavern itself reads as off (`isOff`);
 *  a value that is not a finite number is left out and named. */
const intoKnob =
  (key: NumericKnob, isOff: (n: number) => boolean = (): boolean => false): StSeatReader =>
  (value, seats, field): void => {
    if (value === undefined || value === null) {
      return;
    }
    if (typeof value !== "number" || !Number.isFinite(value)) {
      seats.dropped.push({ field, reason: "it is not a number, so it was left out." });
      return;
    }
    if (!isOff(value)) {
      judgeKnob(key, value, field, seats);
    }
  };

/** ST disables the knob at or below this. */
const offAtOrBelow =
  (floor: number) =>
  (n: number): boolean =>
    n <= floor;

/** A prompt-string slot. A blank slot is omitted so the assembler falls back to `DEFAULT_FORMAT_STRINGS`, and each is
 *  bounded to the schema max so a hostile import cannot smuggle an oversized nudge. */
const intoFormatString =
  (slot: string): StSeatReader =>
  (value, seats): void => {
    if (typeof value === "string" && value.trim().length > 0) {
      seats.formatStrings[slot] = value.slice(0, MAX_INJECTION_TEMPLATE_LENGTH);
    }
  };

// Every top-level ST field the mapper reads, with the seat it lands on, in one table: the unrecognised-field report
// reads its keys, so a field the mapper reads is never reported as lost and a listed field always has a reader.
// `new_chat_prompt` lands on `formatStrings.newChatMarker`, the history-start boundary the assembler reads.
const ST_FIELD_SEATS = {
  temperature: intoKnob("temperature"),
  top_p: intoKnob("topP"),
  top_k: intoKnob("topK", offAtOrBelow(ST_DISABLED_NUMERIC)),
  frequency_penalty: intoKnob("frequencyPenalty"),
  presence_penalty: intoKnob("presencePenalty"),
  repetition_penalty: intoKnob("repetitionPenalty"),
  // A default that means "off" is "no preference", so only another value is carried.
  min_p: intoKnob("minP", (n) => n === ST_MIN_P_DEFAULT),
  top_a: intoKnob("topA", (n) => n === ST_TOP_A_DEFAULT),
  openai_max_tokens: intoKnob("maxOutputTokens", offAtOrBelow(ST_DISABLED_NUMERIC)),
  openai_max_context: intoKnob("maxContextTokens", offAtOrBelow(ST_DISABLED_NUMERIC)),
  // ST -1 is random, so only a seed of 0 or more is carried.
  seed: intoKnob("seed", (n) => n < ST_DISABLED_NUMERIC),
  reasoning_effort: (value, seats): void => {
    if (typeof value === "string" && (INTENT_EFFORT_LEVELS as readonly string[]).includes(value)) {
      seats.params["effort"] = value;
    }
  },
  show_thoughts: (value, seats): void => {
    if (typeof value === "boolean") {
      seats.params["thinkingDisplay"] = value ? "summarized" : "omitted";
    }
  },
  // Only a `true` is carried: ST's default `false` is "no preference".
  squash_system_messages: (value, seats): void => {
    if (value === true) {
      seats.params["advanced"] = { squashSystemMessages: true };
    }
  },
  names_behavior: (value, seats): void => {
    const names = namesBehaviorOf(value);
    if (names !== undefined) {
      seats.namesBehavior = names;
    }
  },
  continue_postfix: (value, seats): void => {
    const postfix = typeof value === "string" ? ST_CONTINUE_POSTFIX[value] : undefined;
    if (postfix !== undefined) {
      seats.continuePostfix = postfix;
    }
  },
  continue_nudge_prompt: intoFormatString("continueNudge"),
  impersonation_prompt: intoFormatString("impersonateNudge"),
  new_chat_prompt: intoFormatString("newChatMarker"),
} as const satisfies Readonly<Record<string, StSeatReader>>;

/** Map every top-level ST field the mapper has a seat for. */
function mapSeats(raw: Record<string, unknown>): StSeats {
  const seats: StSeats = { params: {}, formatStrings: {}, dropped: [] };
  for (const [field, read] of Object.entries(ST_FIELD_SEATS)) {
    read(raw[field], seats, field);
  }
  return seats;
}

// The fields read structurally (the prompt list and its order) plus every field with a seat.
const MAPPED_FIELDS: ReadonlySet<string> = new Set([...Object.keys(stPresetSchema.shape), ...Object.keys(ST_FIELD_SEATS)]);

const DROPPABLE_FIELD_NAMES: ReadonlySet<string> = new Set(DROPPABLE_FIELDS.map(({ field }) => field));

/** A dropped field is "meaningful" (worth reporting) when it carries a real value. */
function isMeaningful(v: unknown): boolean {
  return (
    (typeof v === "string" && v.trim().length > 0) ||
    (typeof v === "boolean" && v) ||
    (typeof v === "number" && v !== ST_DISABLED_NUMERIC && v !== ST_NAMES_NONE)
  );
}

/** Resolve ST `names_behavior` (numeric enum OR a literal string) → NamesBehavior. */
function namesBehaviorOf(raw: unknown): NamesBehavior | undefined {
  if (typeof raw === "number") {
    return ST_NAMES_BEHAVIOR[raw];
  }
  return typeof raw === "string" && (NAMES_BEHAVIOR as readonly string[]).includes(raw) ? (raw as NamesBehavior) : undefined;
}

/** The authored walk: the prompt_order if present, else the prompts[] declaration order (all enabled). */
function buildWalk(order: StOrderGroup["order"], prompts: StPrompt[]): { identifier: string; enabled: boolean }[] {
  if (order.length > 0) {
    return order.map((e): { identifier: string; enabled: boolean } => ({
      identifier: e.identifier,
      enabled: e.enabled !== false,
    }));
  }
  return prompts.map((p): { identifier: string; enabled: boolean } => ({
    identifier: p.identifier,
    enabled: true,
  }));
}

const REPEATED_PROMPT_REASON = "The prompt order lists this prompt more than once. It was imported once, at its first place.";

/** Build the section list from the id→prompt map walked in the authored order, or name the first prompt whose
 *  identifier cannot key a section (the import refuses it rather than inventing a key). */
function buildSections(
  byId: Map<string, StPrompt>,
  walk: { identifier: string; enabled: boolean }[],
  dropped: ImportFieldNote[],
): PromptSection[] | { readonly unkeyed: string } {
  const sections: PromptSection[] = [];
  const placed = new Set<string>();
  for (const entry of walk) {
    const prompt = byId.get(entry.identifier);
    if (prompt === undefined) {
      continue;
    }
    // A section key is unique per preset, so a repeated identifier keeps its first place in the walk.
    if (placed.has(prompt.identifier)) {
      dropped.push({ field: `prompt_order.${prompt.identifier}`, reason: REPEATED_PROMPT_REASON });
      continue;
    }
    const id = promptSectionIdSchema.safeParse(prompt.identifier);
    if (!id.success) {
      return { unkeyed: prompt.identifier };
    }
    placed.add(prompt.identifier);
    sections.push(sectionFromPrompt(prompt, id.data, entry.enabled, dropped));
  }
  return sections;
}

/** The top-level ST fields with no neo home that carry a meaningful value (reported to the user): the listed ones
 *  with their reasons, then every other populated field the mapper does not read. `handled` names the fields the
 *  caller reads itself. */
function collectDroppableFields(rawObj: Record<string, unknown>, handled: readonly string[]): ImportFieldNote[] {
  const out: ImportFieldNote[] = [];
  for (const { field, reason } of DROPPABLE_FIELDS) {
    if (isMeaningful(rawObj[field])) {
      out.push({ field, reason });
    }
  }
  for (const [field, value] of Object.entries(rawObj)) {
    if (!(MAPPED_FIELDS.has(field) || DROPPABLE_FIELD_NAMES.has(field) || handled.includes(field)) && isPopulatedValue(value)) {
      out.push({ field, reason: UNUSED_FIELD_REASON });
    }
  }
  return out;
}

// ── The ST `power_user` GENERATION-adjacent knobs (owner ruling) ────────────────────────
// ST scatters what orb calls "generation settings" across TWO sections: the per-family preset (`oai_settings`
// / `OpenAI Settings/*.json`) AND the global `power_user` blob. orb homes generation config on the PRESET, so
// the `power_user` half folds in HERE — the one ST→PromptConfig mapper — rather than growing a second answer
// in the importer. They are GLOBAL in ST, so the caller only supplies them for the LIVE preset (see
// `domain/import/substrate/preset.ts`): stamping one box's live stop-strings onto every SAVED preset file
// would rewrite presets the author tuned for something else.
//
// Six seats, all exact: `custom_stopping_strings` → `params.stop`; the four ST post-processing switches →
// `postProcess` (orb's four flags ARE these four, by meaning); `reasoning.{auto_parse,prefix,suffix}` →
// `reasoningParse` (the `<think>` inline-reasoning fallback — the same three fields, same defaults).

/** ST stores `custom_stopping_strings` as a JSON-array STRING. ST's own reader `JSON.parse`s it and yields
 *  nothing on failure — mirrored exactly here (never a comma-split guess it does not make). */
function stStopStrings(powerUser: Record<string, unknown>): string[] | undefined {
  const raw = powerUser["custom_stopping_strings"];
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return;
  }
  // ST mirror — a custom_stopping_strings value that is not JSON yields nothing, as ST's own reader does; the caller
  // treats undefined as "no stop strings".
  const parsed = parseJsonText(raw);
  if (!Array.isArray(parsed)) {
    return;
  }
  const strings = parsed.filter((s): s is string => typeof s === "string" && s.length > 0);
  return strings.length > 0 ? strings : undefined;
}

/** The four ST post-processing switches, only when at least one is ON (an all-false blob would persist an
 *  explicit `postProcess` block that is byte-equivalent to absent). */
function stPostProcess(powerUser: Record<string, unknown>): PromptConfig["postProcess"] {
  const flag = (key: string): boolean => powerUser[key] === true;
  const collapseNewlines = flag("collapse_newlines");
  const dropIncompleteSentence = flag("trim_sentences");
  const trimTrailingWhitespace = flag("trim_spaces");
  const singleLine = flag("single_line");
  if (!(collapseNewlines || dropIncompleteSentence || trimTrailingWhitespace || singleLine)) {
    return;
  }
  return { collapseNewlines, dropIncompleteSentence, trimTrailingWhitespace, singleLine };
}

/** ST `power_user.reasoning` → orb `reasoningParse`. Only when ST had auto-parse ON: the tag pair alone is
 *  inert (orb's parse is gated on `autoParse`), so importing an OFF blob would be noise. */
function stReasoningParse(powerUser: Record<string, unknown>): PromptConfig["reasoningParse"] {
  const reasoning = powerUser["reasoning"];
  if (!isPlainObject(reasoning)) {
    return;
  }
  const r = reasoning;
  if (r["auto_parse"] !== true) {
    return;
  }
  const prefix = r["prefix"];
  const suffix = r["suffix"];
  return {
    autoParse: true,
    prefix: typeof prefix === "string" && prefix.length > 0 ? prefix : THINK_PREFIX_DEFAULT,
    suffix: typeof suffix === "string" && suffix.length > 0 ? suffix : THINK_SUFFIX_DEFAULT,
  };
}

// `power_user` keys that are GENERATION-adjacent (so they would belong on a preset) but have no orb seat at
// all. Reported on the LIVE preset's dropped list so the operator sees them exactly where they'd have landed.
const DROPPABLE_POWER_USER_FIELDS: readonly ImportFieldNote[] = [
  {
    field: "token_padding",
    reason: "SillyTavern pads its token count to allow for its own counting error. This app counts from what the provider reports, so it was not imported.",
  },
  { field: "tokenizer", reason: "SillyTavern uses it to choose which tokenizer counts tokens. This app counts through the provider, so it was not imported." },
  {
    field: "custom_stopping_strings_macro",
    reason: "SillyTavern expands macros inside stop strings. Here stop strings are literal text, so the macros were not imported. The strings themselves were.",
  },
  {
    field: "auto_continue",
    reason: "SillyTavern keeps continuing a reply until it reaches the length limit. This app has no such loop, so it was not imported.",
  },
  // BY DESIGN, not deferred (owner ruling, reaffirmed: "we are never running text-complete") —
  // these three are text-completion prompt-format state, and orb has no text-completion mode to spend them in.
  { field: "context", reason: "SillyTavern's context template for text completion. This app does not use text completion, so it was not imported." },
  { field: "instruct", reason: "SillyTavern's instruct template for text completion. This app does not use text completion, so it was not imported." },
  { field: "sysprompt", reason: "SillyTavern's system prompt template for text completion. This app does not use text completion, so it was not imported." },
];

/** A value worth reporting as dropped: a non-empty string, a `true`, a non-zero number, or a non-empty object or
 *  array (the three `power_user` template blobs are objects and are always present in a real profile, so an
 *  object counts only when it carries keys). */
function isPopulatedValue(value: unknown): boolean {
  if (value !== null && typeof value === "object") {
    return Object.keys(value).length > 0;
  }
  return isMeaningful(value);
}

/** The whole `power_user` fold, as ONE call: the three config slices plus the seat-less keys to report.
 *  Extracted so `tryImportStChatCompletionPreset` keeps its shape (and clears the cognitive-complexity gate)
 *  as this half grew. A non-object `powerUser` (the saved-preset-file path) folds nothing. */
function stPowerUserGenerationKnobs(powerUser: unknown): {
  readonly stop: string[] | undefined;
  readonly postProcess: PromptConfig["postProcess"];
  readonly reasoningParse: PromptConfig["reasoningParse"];
  readonly dropped: ImportFieldNote[];
} {
  const pu: Record<string, unknown> = isPlainObject(powerUser) ? powerUser : {};
  return {
    stop: stStopStrings(pu),
    postProcess: stPostProcess(pu),
    reasoningParse: stReasoningParse(pu),
    dropped: DROPPABLE_POWER_USER_FIELDS.filter(({ field }) => isPopulatedValue(pu[field])),
  };
}

/** The ST reader's TYPED outcome. The two refusals are DIFFERENT ANSWERS and a caller cannot tell
 *  them apart from a message: `recognised: false` means the reader never claimed the file (no `prompts`, no
 *  `prompt_order` — it may be some other tool's JSON entirely), while `recognised: true` means the reader
 *  DID claim it and then refused what it mapped to (the intact-parse belt). A door that renders both as
 *  "the reader stopped" tells the owner their SillyTavern preset was not a SillyTavern preset.
 *
 *  `recognised` is the discriminant on purpose: it is the question the caller is actually asking, and it
 *  reads correctly at the call site without the caller re-deriving it from `reason` bytes. An unclaimed file has no
 *  reason of its own: the door that refuses it says what it reads. */
/** What the caller adds to {@link tryImportStChatCompletionPreset}'s read of the preset. */
export interface StImportOptions {
  /** ST's global `settings.json.power_user` blob, supplied only for the live `oai_settings` preset: its
   *  generation-adjacent knobs fold onto the config and its seat-less ones join `dropped`. A saved preset file
   *  carries none of them. */
  readonly powerUser?: unknown;
  /** Top-level fields the caller reads itself, so they are not reported as unrecognised. */
  readonly handledFields?: readonly string[];
}

export type StImportOutcome =
  | { readonly ok: true; readonly result: StImportResult }
  | { readonly ok: false; readonly recognised: false }
  | { readonly ok: false; readonly recognised: true; readonly reason: string };

/** Render a `schema-rejected` outcome's issue for the ST import door: resolve a `sections.<n>…`
 *  path back to the ST prompt IDENTIFIER that section was built from — every section carries its source
 *  identifier verbatim as `id` (`sectionFromPrompt`) — so the refusal names the same prompt the owner
 *  authored in ST, not an opaque array index. Falls back to the bare dot-path outside `sections` (every
 *  bound this mapper has ever tripped lives inside a section, but the fallback keeps this total). */
function describeStRejectionIssue(issue: VersionedParseIssue, sections: PromptSection[]): string {
  const sectionMatch = /^sections\.(\d+)(?:\.(.+))?$/u.exec(issue.path);
  if (sectionMatch === null) {
    return ` at \`${issue.path}\`: ${issue.message}`;
  }
  const section = sections[Number(sectionMatch[1])];
  const field = sectionMatch[2];
  const where = field === undefined ? "" : ` \`${field}\``;
  const who = section === undefined ? `sections[${sectionMatch[1]}]` : `the ST prompt "${section.id}"`;
  return ` — ${who}${where}: ${issue.message}`;
}

/** The `recognised: true` refusal for a non-intact `parseOutcome` — split out of
 *  {@link tryImportStChatCompletionPreset} purely to keep that function's own branching under the
 *  complexity ceiling. */
function stSchemaRejection(
  outcome: Extract<ReturnType<typeof promptConfigConfig.parseOutcome>, { intact: false }>,
  sections: PromptSection[],
): StImportOutcome {
  const detail = outcome.issue !== undefined ? describeStRejectionIssue(outcome.issue, sections) : "";
  return {
    ok: false,
    recognised: true,
    reason: `This SillyTavern preset has a value this app cannot store${detail}, so nothing was imported. Importing it would have replaced it with the default preset without telling you.`,
  };
}

/** Import a SillyTavern Chat Completion preset (parsed JSON) into a validated PromptConfig, as a TYPED
 *  OUTCOME — the one home for both refusals and their diagnostic reasons.
 *
 *  Every populated top-level field the mapper neither maps nor lists joins `dropped` by name, except the
 *  `handledFields` the caller reads itself. */
export function tryImportStChatCompletionPreset(raw: unknown, options: StImportOptions = {}): StImportOutcome {
  const parsed = stPresetSchema.safeParse(raw);
  if (!(parsed.success && (parsed.data.prompts || parsed.data.prompt_order))) {
    return { ok: false, recognised: false };
  }
  const data = parsed.data;
  const rawObj: Record<string, unknown> = isPlainObject(raw) ? raw : {};

  const prompts = data.prompts ?? [];
  const byId = new Map<string, StPrompt>(prompts.map((p): [string, StPrompt] => [p.identifier, p]));
  const walk = buildWalk(pickOrder(data.prompt_order ?? []), prompts);

  const dropped: ImportFieldNote[] = [];
  const sections = buildSections(byId, walk, dropped);
  return Array.isArray(sections) ? stConfigOutcome(rawObj, sections, dropped, options) : unkeyedRefusal(sections.unkeyed);
}

// ── The SillyTavern chat-completion preset OUT ──────────────────────────────────────────────────────────
// The inverse of {@link tryImportStChatCompletionPreset}: a config back to the preset file SillyTavern's preset import
// takes (`public/scripts/openai.js` `onImportPresetClick`), shaped so the importer reads it back to the same config.
// Orb-only slots are left out, since the importer seats them again (`withOrbSlots`). A config field with no seat in a
// SillyTavern preset file is named, never dropped silently.

// The prompt_order owner SillyTavern writes for the global arrangement (`public/scripts/PromptManager.js`).
const ST_GLOBAL_ORDER_ID = 100_001;
const ST_INJECTION_RELATIVE = 0;
const ORB_ONLY_SLOT_SET: ReadonlySet<MarkerType> = new Set(ORB_ONLY_SLOTS);
const NAMES_BEHAVIOR_TO_ST: Readonly<Record<NamesBehavior, number>> = {
  none: ST_NAMES_NONE,
  default: ST_NAMES_DEFAULT,
  completion: ST_NAMES_COMPLETION,
  content: ST_NAMES_CONTENT,
};
// Each sampler or limit with the SillyTavern field the importer reads it from.
const KNOB_TO_ST: Readonly<Partial<Record<string, string>>> = Object.fromEntries(
  Object.entries({
    temperature: "temperature",
    topP: "top_p",
    topK: "top_k",
    frequencyPenalty: "frequency_penalty",
    presencePenalty: "presence_penalty",
    repetitionPenalty: "repetition_penalty",
    minP: "min_p",
    topA: "top_a",
    maxOutputTokens: "openai_max_tokens",
    maxContextTokens: "openai_max_context",
    seed: "seed",
  }),
);
const FORMAT_STRING_TO_ST = {
  continueNudge: "continue_nudge_prompt",
  impersonateNudge: "impersonation_prompt",
  newChatMarker: "new_chat_prompt",
} as const satisfies Readonly<Record<string, string>>;
const ST_GLOBAL_SETTING_REASON = "SillyTavern keeps this as a global setting, not in a preset file, so the preset does not carry it.";
const NO_ST_SEAT_REASON = "SillyTavern presets have no setting for this, so the preset does not carry it.";

function stPromptOf(section: PromptSection): Record<string, unknown> {
  const prompt: Record<string, unknown> = { identifier: section.id, name: section.name, role: section.role, ["system_prompt"]: section.type === "marker" };
  if (section.type === "marker") {
    prompt["marker"] = PLAIN_MARKER_SET.has(section.marker);
    if ("template" in section || "forbidCharacterOverride" in section) {
      prompt["content"] = "template" in section ? (section.template ?? "") : "";
      prompt["forbid_overrides"] = "forbidCharacterOverride" in section && section.forbidCharacterOverride === true;
    }
  } else {
    prompt["content"] = section.content;
  }
  const inject = "inject" in section ? section.inject : undefined;
  prompt["injection_position"] = inject === undefined ? ST_INJECTION_RELATIVE : ST_INJECTION_ABSOLUTE;
  prompt["injection_depth"] = inject?.depth ?? ST_DEFAULT_DEPTH;
  prompt["injection_order"] = inject?.order ?? ST_DEFAULT_ORDER;
  if (section.trigger !== undefined) {
    prompt["injection_trigger"] = [...section.trigger];
  }
  return prompt;
}

// The config's sampling intent on SillyTavern's fields, naming each one SillyTavern has no preset field for.
function stParamsOf(params: Readonly<Record<string, unknown>>, out: Record<string, unknown>, left: ImportFieldNote[]): void {
  for (const [key, value] of Object.entries(params)) {
    const field = KNOB_TO_ST[key];
    if (field !== undefined) {
      out[field] = value;
    } else if (key === "effort") {
      out["reasoning_effort"] = value;
    } else if (key === "thinkingDisplay") {
      out["show_thoughts"] = value === "summarized";
    } else if (key === "advanced" && typeof value === "object" && value !== null && "squashSystemMessages" in value && Object.keys(value).length === 1) {
      out["squash_system_messages"] = value.squashSystemMessages === true;
    } else {
      left.push({ field: `params.${key}`, reason: key === "stop" ? ST_GLOBAL_SETTING_REASON : NO_ST_SEAT_REASON });
    }
  }
}

/** A config as the SillyTavern chat-completion preset file that reads back to it, with every config field the file
 *  cannot carry. `regexScripts` are the preset's scripts on the card wire, carried under `extensions.regex_scripts`. */
export function exportStChatCompletionPreset(
  config: PromptConfig,
  regexScripts: readonly unknown[] = [],
): { readonly preset: Record<string, unknown>; readonly left: readonly ImportFieldNote[] } {
  const left: ImportFieldNote[] = [];
  const sections = config.sections.filter((section) => !(section.type === "marker" && ORB_ONLY_SLOT_SET.has(section.marker)));
  const preset: Record<string, unknown> = {
    prompts: sections.map(stPromptOf),
    ["prompt_order"]: [{ ["character_id"]: ST_GLOBAL_ORDER_ID, order: sections.map((section) => ({ identifier: section.id, enabled: section.enabled })) }],
  };
  stParamsOf(config.params, preset, left);
  if (config.namesBehavior !== undefined) {
    preset["names_behavior"] = NAMES_BEHAVIOR_TO_ST[config.namesBehavior];
  }
  if (config.continuePostfix !== undefined) {
    preset["continue_postfix"] = CONTINUE_POSTFIX_TO_ST[config.continuePostfix];
  }
  for (const [slot, text] of Object.entries(config.formatStrings ?? {})) {
    const field = readOwnKey(FORMAT_STRING_TO_ST, slot);
    if (field === undefined) {
      left.push({ field: `formatStrings.${slot}`, reason: NO_ST_SEAT_REASON });
    } else {
      preset[field] = text;
    }
  }
  for (const field of ["postProcess", "reasoningParse"] as const) {
    if (config[field] !== undefined) {
      left.push({ field, reason: ST_GLOBAL_SETTING_REASON });
    }
  }
  if (regexScripts.length > 0) {
    preset["extensions"] = { ["regex_scripts"]: [...regexScripts] };
  }
  return { preset, left };
}

function unkeyedRefusal(identifier: string): StImportOutcome {
  return {
    ok: false,
    recognised: true,
    reason: `This SillyTavern preset has a prompt with no usable identifier ("${identifier}"), so nothing was imported.`,
  };
}

/** The mapped config's validated outcome once every section is keyed. */
function stConfigOutcome(rawObj: Record<string, unknown>, authored: PromptSection[], dropped: ImportFieldNote[], options: StImportOptions): StImportOutcome {
  const { sections, added } = withOrbSlots(authored);
  // The read schema keeps a repeated key's first section, which here would silently drop a section the import built.
  const [repeated] = repeatedSectionIds(sections);
  if (repeated !== undefined) {
    return { ok: false, recognised: true, reason: `${repeatedSectionMessage(repeated)} Nothing was imported.` };
  }
  const seats = mapSeats(rawObj);
  // Each param was judged alone against its own schema, so the whole set is never parsed (and dropped) as one.
  const { params } = seats;
  dropped.push(...seats.dropped, ...collectDroppableFields(rawObj, options.handledFields ?? []));

  const { namesBehavior, continuePostfix } = seats;
  const formatStrings = Object.keys(seats.formatStrings).length > 0 ? seats.formatStrings : undefined;

  // The GLOBAL `power_user` half of ST's generation config (live preset only — see the section above).
  const { stop, postProcess, reasoningParse, dropped: powerUserDropped } = stPowerUserGenerationKnobs(options.powerUser);
  dropped.push(...powerUserDropped);

  // Construct + validate through the canonical walk — but read its PROVENANCE, not just its value.
  // An IMPORT is a FILE, not a stored blob: the lenient contract (`parsePromptConfig`, whose degrade is
  // right for a corrupt STORED blob) answers a single out-of-bounds foreign value by returning
  // DEFAULT_PROMPT_CONFIG with no signal — no throw, an empty `dropped`, `sectionCount` still
  // reporting the sections the importer BUILT. The per-value clamps above cover the known triggers;
  // refusing a non-intact parse closes the class for every foreign field that can still exceed a bound.
  const outcome = promptConfigConfig.parseOutcome({
    schemaVersion: PROMPT_CONFIG_SCHEMA_VERSION,
    sections,
    params: stop === undefined ? params : { ...params, stop },
    ...(namesBehavior !== undefined ? { namesBehavior } : {}),
    ...(continuePostfix !== undefined ? { continuePostfix } : {}),
    ...(formatStrings !== undefined ? { formatStrings } : {}),
    ...(postProcess === undefined ? {} : { postProcess }),
    ...(reasoningParse === undefined ? {} : { reasoningParse }),
  });
  if (!outcome.intact) {
    return stSchemaRejection(outcome, sections);
  }
  const config = outcome.value;

  // The count DESCRIBES THE RETURNED CONFIG, never the array that was built: when the two could disagree,
  // the disagreement would be invisible and a silent-default failure would look like a success.
  return { ok: true, result: { config, dropped, sectionCount: config.sections.length, addedSections: added } };
}

// ── orb native preset file (the lossless full-preset export) ───────────────────────────────────────
// `PRESET_SCHEMA_KIND` is the ONE accepted kind — orb-native backup only. There is no legacy-kind accept:
// the previous codebase never launched, so no foreign preset file exists to import.
export { PRESET_SCHEMA_KIND } from "../portability/envelope.ts";

/** The kind every owned preset is born with: a new or copied preset, a fork of the system default, and every
 *  import. `kind` is a free-text label the library row's subtitle prints, and nothing branches on it. */
export const OWNED_PRESET_KIND = "generation";

export interface PresetFile {
  schemaKind: typeof PRESET_SCHEMA_KIND;
  /** The PromptConfig schema version at export time — `parsePresetFile` uses it as the lift-walk
   *  start so older files are lifted forward before strict validation (falls back to the config blob's
   *  own `schemaVersion` when absent/garbage). */
  schemaVersion: number;
  name: string;
  config: PromptConfig;
  /** The preset's attached regex scripts in its run order, on the card wire in both spellings. A file written before
   *  the export carried them has none, and its import compares the preset by its config alone. */
  regexScripts?: readonly (RegexScriptCard & StRegexScriptFields)[];
}

/** Build the export payload for a preset: its name, its full config and, from an export, its attached scripts. */
export function buildPresetFile(name: string, config: PromptConfig, regexScripts?: readonly (RegexScriptCard & StRegexScriptFields)[]): PresetFile {
  return {
    schemaKind: PRESET_SCHEMA_KIND,
    schemaVersion: PROMPT_CONFIG_SCHEMA_VERSION,
    name,
    config,
    ...(regexScripts === undefined ? {} : { regexScripts }),
  };
}

/** `leftOut` names each field the file carried that the preset could not keep. */
export type ParsePresetResult = { ok: true; name: string; config: PromptConfig; leftOut: readonly ImportFieldNote[] } | { ok: false; error: string };

/** The content identity of a preset: its config under a stable key order. Two presets with equal keys are
 *  one preset for import dedup, whatever their names. A stored blob this build cannot read is compared as
 *  the bytes it holds, so it never equals a readable file's config. */
export function presetContentKey(config: unknown): string {
  return stableStringify(config);
}

/** Parse an `orb.preset` file. Validates the envelope, LIFTS an older config forward through the
 *  `CONFIG_LIFTS` chain (a v1/v2-era orb config imports — the config blob carries its own schemaVersion),
 *  then STRICTLY validates the lifted config via `promptConfigSchema` directly: a structurally-wrong config
 *  is REJECTED (not degraded to DEFAULT) so a broken file errors loudly instead of silently importing as an
 *  empty preset — the deliberate contrast with `parsePromptConfig`'s lenient degrade-to-default. */
// A file is an author's write, so a repeated section key is refused by name rather than read as its first.
const presetFileConfigSchema = promptConfigSchema.extend({ sections: writeSectionsSchema });

export function parsePresetFile(raw: unknown): ParsePresetResult {
  if (!isPlainObject(raw)) {
    return { ok: false, error: "Not a JSON object." };
  }
  const o = raw;
  if (o["schemaKind"] !== PRESET_SCHEMA_KIND) {
    return { ok: false, error: `Not a ${PRESET_SCHEMA_KIND} file.` };
  }
  const rawConfig = o["config"];
  if (!isPlainObject(rawConfig)) {
    return {
      ok: false,
      error: "The file's \"config\" isn't a valid prompt config: not an object.",
    };
  }
  // The envelope's `schemaVersion` is the export-time version and wins as the lift-walk start; a
  // missing/garbage envelope version falls back to the config blob's own probe (floored at v1).
  const envelopeVersion = o["schemaVersion"];
  const startVersion =
    typeof envelopeVersion === "number" && Number.isInteger(envelopeVersion) && envelopeVersion >= SCHEMA_VERSION_V1
      ? envelopeVersion
      : probeSchemaVersion(rawConfig["schemaVersion"]);
  const lifted = liftConfigForward(rawConfig, startVersion, CONFIG_LIFTS);
  const bounded = withoutOverBoundServerParams(lifted?.config);
  const result = presetFileConfigSchema.safeParse(bounded.config);
  if (!result.success) {
    // `z.prettifyError` (not `issues[0].message`): the flattened form prints "Too small: expected string to
    // have >=1 characters" with NO path, so an operator importing a 500-section preset is told a field was bad
    // without being told WHICH. prettify carries `→ at sections[0].id` for every issue (paths are relative to
    // the `config` blob — this parse runs on the lifted blob, not the envelope). The import dialog
    // renders this string in prose flow, so the line breaks collapse into one readable run.
    return {
      ok: false,
      error: `The file's "config" isn't a valid prompt config.\n${z.prettifyError(result.error)}`,
    };
  }
  const rawName = o["name"];
  const name = typeof rawName === "string" && rawName.trim().length > 0 ? rawName : "Imported preset";
  return { ok: true, name, config: result.data, leftOut: [...refusedClaudeEnvNotes(lifted?.config), ...bounded.notes] };
}

export type { CopyPresetToUser, ExportPresets, ImportPresets, PresetImportFile, PresetReadable } from "./owner-ops.ts";
export {
  PRESET_IMPORT_ACCEPTS,
  type PresetFilePreview,
  type PresetImportOutcome,
  presetFilePreviewSchema,
  presetImportOutcomeSchema,
  ST_PRESET_SCRIPT_LIST_FIELD,
} from "./portability.ts";

// Wire outputs validate already-produced configuration; storage parsing retains its lenient degradation.
export const userIntentViewSchema = userIntentSchema.extend({
  compaction: userIntentSchema.shape.compaction.unwrap().strict().optional(),
  advanced: userIntentSchema.shape.advanced.unwrap().strict().optional(),
}) satisfies z.ZodType<UserIntent>;
const promptSectionViewSchema = z.union([
  literalSection.strict().extend({ inject: injectSchema.strict().optional() }),
  plainMarkerSection.strict(),
  templatedMarkerSection.strict().extend({ inject: injectSchema.strict().optional() }),
]) satisfies z.ZodType<PromptSection>;
const choiceBlockViewSchema = choiceBlockSchema.strict().extend({
  options: z.array(choiceBlockOptionSchema.strict()).min(MIN_CHOICE_OPTIONS).max(MAX_CHOICE_OPTIONS),
}) satisfies z.ZodType<ChoiceBlockSpec>;
const userMacroInputViewSchema = userMacroInputSchema.strict().extend({
  options: z.array(userMacroInputOptionSchema.strict()).max(MAX_CHOICE_OPTIONS),
});
export const userMacroViewSchema = userMacroSchema.strict().safeExtend({
  args: z.array(userMacroArgSchema.strict()).max(MAX_USER_MACRO_ARGS),
  inputs: z.array(userMacroInputViewSchema).max(MAX_USER_MACRO_INPUTS),
}) satisfies z.ZodType<UserMacroSpec>;
const guidedActionViewSchema = guidedActionConfigSchema.strict();
const guidedActionsViewSchema = guidedActionsSchema.strict().extend({
  response: guidedActionViewSchema,
  swipe: guidedActionViewSchema,
  impersonate: guidedActionViewSchema,
  rewrite: guidedActionViewSchema,
  opening: guidedActionViewSchema,
  continue: guidedActionViewSchema,
  greeting_rewrite: guidedActionViewSchema,
  greeting_new: guidedActionViewSchema,
});
export const promptConfigViewSchema = promptConfigSchema.strict().extend({
  sections: z.array(promptSectionViewSchema).max(MAX_SECTIONS),
  params: userIntentViewSchema,
  prose: proseOverridesViewSchema,
  variables: z.array(choiceBlockViewSchema).max(MAX_VARIABLES),
  userMacros: z.array(userMacroViewSchema).max(MAX_USER_MACROS),
  formatStrings: formatStringsSchema.strict().optional(),
  guidedActions: guidedActionsViewSchema.optional(),
  postProcess: promptConfigSchema.shape.postProcess.unwrap().strict().optional(),
  reasoningParse: promptConfigSchema.shape.reasoningParse.unwrap().strict().optional(),
}) satisfies z.ZodType<PromptConfig>;

export interface PresetSummary {
  readonly id: PresetId;
  readonly name: string;
  readonly kind: string;
  /** Derived (`id === SYSTEM_DEFAULT_PRESET_ID`): the one shared system-default row. Editing it COWs into a
   *  fork. Any other ownerless row is NOT flagged here — it never surfaces in the readable list. */
  readonly isSystemDefault: boolean;
  /** Fork lineage (`presets.forked_from`, null = born here): the preset this row was copied from — the
   *  system default for a copy-on-write fork, the gifting host's preset for a handoff copy. The ID only
   *  (`ChatSummary.parentChatId`-style); the client resolves the NAME from the rows it already has and
   *  simply omits the lineage scent when the source is not among them. */
  readonly forkedFrom: PresetId | null;
  /**
   * WHY A DETAIL'S `config` MAY NOT BE THIS ROW'S — `null` ⇒ the stored blob was read faithfully;
   * a failure kind ⇒ `config` is a STAND-IN (the schema default, or for `version-from-future` the stored
   * blob minus every field this build cannot represent) and the editor is looking at something the row
   * does not contain.
   *
   * IT IS THE READ-TIME TWIN OF THE WRITE REFUSAL, and that is the whole point of putting it on the wire.
   * A config write derived from this read is refused with `stored_config_unreadable`
   * (`#primitives/stored-config`); without this field in the payload the editor shows a defaults-looking form,
   * accepts typing into it, and answers with a generic save failure — the refusal correct and invisible until
   * too late.
   * It is projected from the SAME `promptConfigConfig.parseOutcome(row.config, row.schemaVersion)` call the
   * guard makes (`packages/server/src/domain/preset/substrate/views.ts`), so the state the editor renders cannot disagree with the refusal
   * the write would produce.
   *
   * The KIND crosses, not just a boolean, because the two failures have OPPOSITE repairs: a
   * `version-from-future` blob is intact data this build is too old to read (reset-to-default would DESTROY
   * a newer build's preset), while the rest are genuine corruption whose only way out IS reset/import.
   * Naming the kind is leak-free — it is a verdict about the blob, never its contents (the same posture the
   * refusal message keeps). The summary carries it so the list row can mark the preset before it opens.
   */
  readonly configUnreadable: VersionedParseFailure | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface PresetDetail extends PresetSummary {
  readonly config: PromptConfig;
}

/**
 * WHERE THIS PRESET IS BOUND FROM OUTSIDE THE LIBRARY — the CONTEXT panel's backward-bindings block.
 *
 * The library is full of forward readouts ("what does this preset set"); nothing answered "what would break
 * if I changed it". The honest answer is short, and the SHAPE of it is the finding: a chat does NOT carry a
 * preset. A room generates under its HOST's active preset (`UserSettings.seeds.defaultPresetId`, resolved
 * per turn at `entry/compose/chat.ts::resolvePromptConfigFor`), so there is no per-chat preset column to
 * roster. Exactly TWO bindings exist on this tree:
 *   • `isUserDefault` — this preset IS the caller's active pick, i.e. every room they host runs it. One
 *     boolean, not a room list: enumerating "every chat you host" would restate the chats list, and it is
 *     the SETTING that is the binding.
 *   • `gmRooms` — `rpg_games.gmPresetId`, the GM-voice preset REDIRECT (rpg §4.11 #1), which IS per-room and
 *     overrides the default for that room's narrator turns. Membership-scoped like every room read (D18):
 *     resolved through the shared `resolveVisibleRooms`, so a game in a room the caller has left is absent.
 *
 * There is deliberately NO role/connection arm. A connection binds MODELS to roles; a preset is generation
 * config and is never referenced by a connection or a role (`domain/preset` owns params/sections only — the
 * domain map's "never the connection"). A block claiming that binding class would be inventing one.
 */
export interface PresetUsageView {
  readonly isUserDefault: boolean;
  readonly gmRooms: readonly VisibleRoomRef[];
}

// ── The EFFECTIVE profile (`resolveEffective`, redesign §4.3) ──────────────────────────────────────
// What the generation funnel ACTUALLY produces for this preset against the caller's own chat model — the
// editor's answer to "what will the next turn send?". Never a client mirror of the funnel.

// WHY a knob has the value it has — the funnel's four rungs, plus the engine floor that stands when the
//  funnel itself yields nothing. `clamped` wins over its own source: a value the user
//  asked for that the capability moved is a clamp, and the deck says so. `serverDefault` is the value a server
//  advertised for a knob the preset leaves unset (`GenerationCapability.samplingDefaults`): never sent, the
//  server runs it.
export const EFFECTIVE_PROVENANCES = ["explicit", "modelDefault", "clamped", "floor", "serverDefault"] as const;
export type EffectiveProvenance = (typeof EFFECTIVE_PROVENANCES)[number];

/** The SCALAR generation knobs the funnel resolves — the KnobRow surface, in deck order. Deliberately NOT
 *  every `params` field: `logitBias`/`stop` are collection editors (no datum row), and
 *  `maxContextTokens`/`compaction.*` never enter `resolveChat` at all, so projecting them would be
 *  inventing a resolution the turn pipeline does not perform. */
export const EFFECTIVE_KNOBS = [
  ...SAMPLING_RANGE_KNOBS,
  "seed",
  "effort",
  "thinkingBudgetTokens",
  "thinkingDisplay",
  "reasoningMode",
  "maxOutputTokens",
  "verbosity",
  "replyMedia",
] as const;
export type EffectiveKnob = (typeof EFFECTIVE_KNOBS)[number];

/** A resolved knob: the value the wire would carry + where it came from. */
export interface EffectiveKnobReading {
  readonly value: number | string;
  readonly provenance: EffectiveProvenance;
}

export interface EffectivePreset {
  readonly cache: CachePolicy;
  readonly cacheWarnings: readonly ResolvedWarning[];
  /** The model the funnel resolved AGAINST — the readout says "resolved for <model>", and it may not lie
   *  after a model swap (the §4.4 freshness contract's capability rung). */
  readonly model: ModelId;
  /** Only the knobs that actually resolve; an absent knob means the funnel produces NOTHING for it on this
   *  model (nothing to ghost — the honest empty, never a fabricated default). */
  readonly knobs: Partial<Record<EffectiveKnob, EffectiveKnobReading>>;
  /** Each axis and every model control on the connection, as the turn's own planners answer them. */
  readonly carriage: PresetCarriage;
  /** The route the readout previews: the one the route selector would send the preset's next turn on. */
  readonly route: RouteKey;
  /** The request's max output covers the model's thinking as well as its reply on the previewed route. */
  readonly outputCoversThinking: boolean;
}

export const presetSummarySchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.preset),
  name: z.string(),
  kind: z.string(),
  isSystemDefault: z.boolean(),
  forkedFrom: typeIdSchema(ID_PREFIX.preset).nullable(),
  configUnreadable: versionedParseFailureSchema.nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
}) satisfies z.ZodType<PresetSummary>;
export const presetDetailSchema: z.ZodType<PresetDetail> = presetSummarySchema.extend({
  config: promptConfigViewSchema,
});
export const presetUsageViewSchema = z.strictObject({
  isUserDefault: z.boolean(),
  gmRooms: z.array(visibleRoomRefSchema).readonly(),
}) satisfies z.ZodType<PresetUsageView>;
const effectiveKnobValueSchema = z.union([z.number(), z.string()]);
/** The reading's wire shape, beside the editor's projection AND the build step's record: one reader each, one schema. */
export const effectiveKnobReadingSchema = z.strictObject({
  value: effectiveKnobValueSchema,
  provenance: z.enum(EFFECTIVE_PROVENANCES),
}) satisfies z.ZodType<EffectiveKnobReading>;
export const effectivePresetSchema: z.ZodType<EffectivePreset> = z.strictObject({
  cache: cachePolicySchema,
  cacheWarnings: z.array(emittedWarningSchema).readonly(),
  model: brandedId("ModelId"),
  knobs: z.partialRecord(z.enum(EFFECTIVE_KNOBS), effectiveKnobReadingSchema),
  carriage: presetCarriageSchema,
  route: routeKeySchema,
  outputCoversThinking: z.boolean(),
});

export const presetIdInputSchema = z.strictObject({ id: typeIdSchema(ID_PREFIX.preset) });

export const resolveEffectivePresetInputSchema = z.strictObject({ id: typeIdSchema(ID_PREFIX.preset), target: capabilityTargetSchema.optional() });

/** A missing or foreign preset is optional; operational failures are not. */
export type LoadOptionalPreset = (userId: UserId, id: PresetId) => Promise<PresetDetail | null>;
