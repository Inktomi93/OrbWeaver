// An operator key by name: the process env wins over the main checkout's `.env`, which is read in process. It also
// strips the provider keys from a launched stack's env. Nothing here prints a value.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";
import { parseEnv } from "node:util";
import { envNameKey, secretFileEnvName } from "@orb/kit/env-file";
import { execGit } from "../git/git.ts";
import { processEnvValue } from "./process-env.ts";

/** The env file an operator keeps keys in, at the main checkout's root. */
export const MAIN_ENV_FILE = ".env";

/** The env name(s) an operator keeps a builtin hosted provider's key under, in the order a reader tries them. A
 *  provider with `auth: apiKey` and no entry here is not reachable from an operator key at all. */
export const PROVIDER_KEY_NAMES_BY_PROVIDER = {
  openrouter: ["OPENROUTER_API_KEY", "OPENROUTER_PROBE_KEY"],
  anthropic: ["ANTHROPIC_API_KEY", "ANTHROPIC_PROBE_KEY"],
  google: ["GEMINI_PROBE_KEY"],
  openai: ["OPENAI_API_KEY", "OPENAI_PROBE_KEY"],
  deepseek: ["DEEPSEEK_API_KEY", "DEEPSEEK_PROBE_KEY"],
  literouter: ["LITEROUTER_API_KEY", "LITEROUTER_PROBE_KEY"],
  nanogpt: ["NANOGPT_API_KEY", "NANOGPT_PROBE_KEY"],
} as const;

/** The provider keys an operator exports or keeps in the main checkout's `.env`, by name — one flat list derived
 *  from the per-provider table, so a name is never written twice. */
export const PROVIDER_KEY_NAMES: readonly ProviderKeyName[] = Object.values(PROVIDER_KEY_NAMES_BY_PROVIDER).flat();
export type ProviderKeyName = (typeof PROVIDER_KEY_NAMES_BY_PROVIDER)[keyof typeof PROVIDER_KEY_NAMES_BY_PROVIDER][number];

/** The env names a reader tries for a provider, in order; empty for one no operator key reaches. */
export function operatorKeyNamesForProvider(providerId: string): readonly ProviderKeyName[] {
  return Object.hasOwn(PROVIDER_KEY_NAMES_BY_PROVIDER, providerId)
    ? PROVIDER_KEY_NAMES_BY_PROVIDER[providerId as keyof typeof PROVIDER_KEY_NAMES_BY_PROVIDER]
    : [];
}

/** The provider a key name seals, or null for a name no provider lists. */
export function providerIdForKeyName(name: string): string | null {
  for (const [providerId, names] of Object.entries(PROVIDER_KEY_NAMES_BY_PROVIDER)) {
    if ((names as readonly string[]).includes(name)) {
      return providerId;
    }
  }
  return null;
}

// The server's env parse reads a key in any letter case and from its `<NAME>_FILE` path, so each is a spelling of the key.
const PROVIDER_KEY_SPELLINGS: ReadonlySet<string> = new Set(PROVIDER_KEY_NAMES.flatMap((name) => [envNameKey(name), envNameKey(secretFileEnvName(name))]));

/**
 * `env` without any spelling of a provider key.
 * @remarks A launched server seals `OPENROUTER_API_KEY` as its owner's credential at boot, so a stack that never asked
 * for a key (a snap stage, the fixture) takes its env through this. A key such a stack needs arrives through its own
 * product verb instead.
 */
export function withoutProviderKeys(env: Readonly<Record<string, string | undefined>>): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !PROVIDER_KEY_SPELLINGS.has(envNameKey(name))));
}

/** A parsed env file; a key the file does not set reads undefined. */
export type EnvFile = Readonly<Record<string, string | undefined>>;

// A linked worktree has no `.env` of its own; every worktree shares the git common dir, whose parent is the main checkout.
function mainCheckoutRoot(): string {
  return dirname(execGit(process.cwd(), ["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim());
}

/** The main checkout's `.env`, parsed. Empty when the file is absent. */
export function readMainEnv(): EnvFile {
  const path = join(mainCheckoutRoot(), MAIN_ENV_FILE);
  return existsSync(path) ? parseEnv(readFileSync(path, "utf8")) : {};
}

/** One operator key: the process env wins over `mainEnv`; an empty value counts as absent. */
export function operatorKey(name: string, mainEnv: EnvFile): string | null {
  const value = processEnvValue(name) ?? mainEnv[name];
  return value === undefined || value === "" ? null : value;
}
