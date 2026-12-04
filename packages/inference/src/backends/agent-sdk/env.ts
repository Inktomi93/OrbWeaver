// THE CREDENTIAL FIREWALL — the per-turn subprocess-env builder for the `agent-sdk` wire (§8.4, D372). The child
// carries exactly its connection's credential, chosen by the row's `auth` and never by the secret's shape: a pasted
// `claude setup-token` rides `CLAUDE_CODE_OAUTH_TOKEN`, an Anthropic API key rides `ANTHROPIC_API_KEY`, and the other
// name and every other auth/identity knob are pinned `undefined`, so no host key, login, profile or OAuth resolution
// can fire. A subscription child never sees a key and a key child never sees a token. The runtime's writable state
// lives in a directory the caller owns per credential scope (`CLAUDE_CONFIG_DIR`, never a process-wide dir and never
// `~/.claude`). Ordering is the security: host baseline → runtime knobs → escape hatch (ALLOWLISTED to the Claude
// runtime knob namespace, then RESERVED filtered) → the auth pins LAST so nothing above can override.

import process from "node:process";
import type { AgentSdkAuth } from "@orb/contracts/inference";
import { isAgentSdkAuth } from "@orb/contracts/inference";
import type { ClaudeIsolationPinKey } from "@orb/contracts/preset";
import {
  ANTHROPIC_API_KEY_ENV,
  ANTHROPIC_AUTH_TOKEN_ENV,
  ANTHROPIC_BASE_URL_ENV,
  ANTHROPIC_CONFIG_DIR_ENV,
  ANTHROPIC_IDENTITY_TOKEN_ENV,
  ANTHROPIC_IDENTITY_TOKEN_FILE_ENV,
  ANTHROPIC_SERVICE_ACCOUNT_ID_ENV,
  CLAUDE_CONFIG_DIR_ENV,
  CLAUDE_OAUTH_TOKEN_ENV,
  isAllowedClaudeRuntimeEnvKey,
  RESERVED_CLAUDE_ENV_KEYS,
} from "@orb/contracts/preset";
import { envNameKey } from "@orb/kit/env-file";
import type { UserCredentialId } from "@orb/kit/ids";
import type { ClaudeRuntimeScope, SpawnIdentity } from "#contract";
import { ProviderError } from "#contract";
import type { ClaudeChildCredential, ClaudeRuntimeOverrides, ClaudeSdkEnvArgs } from "#src/contract/agent-sdk-backend.ts";

// The host conveniences the bundled runtime actually needs. This allowlist is the whole host baseline: an app secret,
// the Claude/Anthropic namespace, NODE_OPTIONS, loader preloads and language search paths all stay out because they
// are not listed. Never add a credential here. Runtime-owned values are added explicitly after the baseline.
const SUPPORTED_HOST_ENV_KEYS = [
  "HOME",
  "PATH",
  "USER",
  "LOGNAME",
  "SHELL",
  "TMPDIR",
  "TMP",
  "TEMP",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TZ",
  "TERM",
  "COLORTERM",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "no_proxy",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
  // Windows: a child without the system root cannot open a socket, and its home and program lookup read these.
  "SystemRoot",
  "SystemDrive",
  "windir",
  "ComSpec",
  "PATHEXT",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "USERNAME",
  "APPDATA",
  "LOCALAPPDATA",
  "ProgramData",
  "ProgramFiles",
] as const;

const WINDOWS_PLATFORM = "win32";

// Windows names a variable in any letter case (`Path`, `SYSTEMROOT`) and a snapshot of the process environment keeps the
// host's spelling, so there the lookup ignores case. Elsewhere `http_proxy` and `HTTP_PROXY` are two variables and the
// lookup is exact.
function hostEnvForClaudeChild(source: Readonly<Record<string, string>>): Record<string, string | undefined> {
  const folded = process.platform === WINDOWS_PLATFORM ? new Map(Object.entries(source).map(([key, value]) => [envNameKey(key), value] as const)) : undefined;
  const out: Record<string, string | undefined> = {};
  for (const key of SUPPORTED_HOST_ENV_KEYS) {
    out[key] = source[key] ?? folded?.get(envNameKey(key));
  }
  return out;
}

// Deploy-only isolation pins, read by the BUNDLED runtime binary — keyed by the contracts tuple so a pin here
// and a preset-unsettable name there cannot drift.
const ISOLATION_PINS: Readonly<Record<ClaudeIsolationPinKey, string>> = {
  CLAUDE_CODE_DISABLE_1M_CONTEXT: "1",
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  CLAUDE_CODE_SIMPLE_SYSTEM_PROMPT: "1",
  CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: "1",
  CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
  CLAUDE_CODE_DISABLE_CRON: "1",
  CLAUDE_CODE_DISABLE_FILE_CHECKPOINTING: "1",
  CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: "1",
  CLAUDE_CODE_DISABLE_ATTACHMENTS: "1",
  CLAUDE_CODE_DISABLE_ADVISOR_TOOL: "1",
  CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY: "1",
  CLAUDE_CODE_DISABLE_AGENT_VIEW: "1",
  // PREFIX-CACHE HYGIENE: the per-request attribution header churns the system prompt and defeats caching.
  CLAUDE_CODE_ATTRIBUTION_HEADER: "0",
};

// Keys a preset's escape hatch can never set or unset (the contracts vocabulary, one home).
const RESERVED_KEYS: readonly string[] = RESERVED_CLAUDE_ENV_KEYS;

const DISABLE_CLAUDE_MDS = "true";
/** The two runtime knobs whose COMBINATION the bundled runtime refuses. */
const ENV_DISABLE_AUTO_COMPACT = "DISABLE_AUTO_COMPACT";
const ENV_MAX_CONTEXT_TOKENS = "CLAUDE_CODE_MAX_CONTEXT_TOKENS";

// Every knob set EXPLICITLY (value or undefined), never inherited from the host shell.
function claudeRuntimeEnv(overrides: ClaudeRuntimeOverrides): Record<string, string | undefined> {
  return {
    CLAUDE_CODE_DISABLE_THINKING: overrides.disableThinking === false ? undefined : "1",
    [ENV_MAX_CONTEXT_TOKENS]: overrides.maxContextTokens !== undefined ? String(overrides.maxContextTokens) : undefined,
    CLAUDE_EFFORT: undefined,
    CLAUDE_CODE_MAX_OUTPUT_TOKENS: overrides.maxOutputTokens !== undefined ? String(overrides.maxOutputTokens) : undefined,
    [ENV_DISABLE_AUTO_COMPACT]: overrides.disableAutoCompact === true ? "1" : undefined,
    CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: overrides.autoCompactPct !== undefined ? String(overrides.autoCompactPct) : undefined,
    ...ISOLATION_PINS,
  };
}

// The hatch is RESERVED-filtered (silently — a stale pin in a preset is not a defect) then ALLOWLISTED
// (loudly — an out-of-namespace variable would choose the child's binary or credential file).
function claudeUserEnv(userOverrides: Record<string, string | null> | undefined): Record<string, string | undefined> {
  if (userOverrides === undefined) {
    return {};
  }
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(userOverrides)) {
    if (RESERVED_KEYS.includes(key)) {
      continue;
    }
    if (!isAllowedClaudeRuntimeEnvKey(key)) {
      throw new ProviderError({
        kind: "invalid",
        retryable: false,
        message: `agent-sdk env: unsafe runtime environment key "${key}" is forbidden (only Claude runtime knobs may be set from a preset)`,
      });
    }
    out[key] = value ?? undefined;
  }
  return out;
}

/** The runtime-knob layer — the ONE place both the host's knobs and the hatch are visible, so the refused
 *  COMBINATION (a context cap with auto-compaction off) is judged on the merged VALUES. */
function claudeRuntimeLayer(overrides: ClaudeRuntimeOverrides): Record<string, string | undefined> {
  const merged = { ...claudeRuntimeEnv(overrides), ...claudeUserEnv(overrides.userEnv) };
  if (merged[ENV_DISABLE_AUTO_COMPACT] !== undefined && merged[ENV_MAX_CONTEXT_TOKENS] !== undefined) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message:
        `agent-sdk env: ${ENV_DISABLE_AUTO_COMPACT} and ${ENV_MAX_CONTEXT_TOKENS} cannot both be set — the runtime honours a ` +
        "context cap BY compacting, so with auto-compaction off it fails the turn instead. Set one: keep the cap and leave " +
        "compaction on (preset compaction mode `auto`), or disable compaction and drop the cap.",
    });
  }
  return merged;
}

// Each sign-in's one credential variable, and the other sign-in's pinned unset: a host or a preset can set neither.
const AUTH_PINS: Readonly<Record<AgentSdkAuth, (secret: string) => Record<string, string | undefined>>> = {
  oauthToken: (token) => ({ [ANTHROPIC_API_KEY_ENV]: undefined, [CLAUDE_OAUTH_TOKEN_ENV]: token }),
  apiKey: (key) => ({ [CLAUDE_OAUTH_TOKEN_ENV]: undefined, [ANTHROPIC_API_KEY_ENV]: key }),
};

// Where each sign-in's runtime state lives: the owner's one subscription directory, or the API key's own, because the
// runtime writes the key's organization caches there and two keys may belong to two organizations (D372).
const RUNTIME_SCOPES: Readonly<Record<AgentSdkAuth, (credentialId: UserCredentialId) => ClaudeRuntimeScope>> = {
  oauthToken: () => ({ tool: "claude" }),
  apiKey: (credentialId) => ({ tool: "claude-api", credentialId }),
};

// What a sign-in with no saved secret tells its owner to supply.
const MISSING_SECRET: Readonly<Record<AgentSdkAuth, string>> = {
  oauthToken: "agent-sdk: the connection carries no subscription token (paste one from `claude setup-token`)",
  apiKey: "agent-sdk: the connection carries no Anthropic API key",
};

/**
 * The connection's credential as the child carries it, and the directory scope its runtime state lives in.
 * @throws {@link ProviderError} `invalid` for a row whose sign-in is neither the token nor a key (a plugin or admin row
 *  can name any), and `auth_failed` when no secret is saved.
 */
export function claudeChildCredential(identity: SpawnIdentity): { readonly credential: ClaudeChildCredential; readonly scope: ClaudeRuntimeScope } {
  const { auth } = identity.provider;
  if (!isAgentSdkAuth(auth)) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: `agent-sdk: a row signing in with "${auth}" cannot authorize the Claude runtime; it takes a subscription token or an Anthropic API key`,
    });
  }
  const { credential } = identity;
  if (credential.secret === null || credential.secret.length === 0) {
    throw new ProviderError({ kind: "auth_failed", retryable: false, message: MISSING_SECRET[auth] });
  }
  return { credential: { auth, secret: credential.secret }, scope: RUNTIME_SCOPES[auth](credential.credentialId) };
}

/** The spawn env: the allowlisted host baseline, the credential scope's config dir, the runtime knobs + hatch, and the
 *  auth pins written LAST. */
export function buildClaudeSdkEnv(args: ClaudeSdkEnvArgs): Record<string, string | undefined> {
  return {
    ...hostEnvForClaudeChild(args.hostEnv),
    [CLAUDE_CONFIG_DIR_ENV]: args.configDir,
    [ANTHROPIC_CONFIG_DIR_ENV]: args.configDir,
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: DISABLE_CLAUDE_MDS,
    ...claudeRuntimeLayer(args.overrides ?? {}),
    [ANTHROPIC_BASE_URL_ENV]: undefined,
    [ANTHROPIC_AUTH_TOKEN_ENV]: undefined,
    [ANTHROPIC_IDENTITY_TOKEN_ENV]: undefined,
    [ANTHROPIC_IDENTITY_TOKEN_FILE_ENV]: undefined,
    [ANTHROPIC_SERVICE_ACCOUNT_ID_ENV]: undefined,
    ...AUTH_PINS[args.credential.auth](args.credential.secret),
  };
}

export type { ClaudeSdkEnvArgs } from "#src/contract/agent-sdk-backend.ts";
