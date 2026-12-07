// What every live suite shares: the operator's key for a provider, read through the one reader that never prints a value,
// the verdict a 401 or 403 gives on it, and the resolver that dials the real network.
import { lookup } from "node:dns/promises";
import { ProviderError } from "@orb/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import type { ProviderKeyName } from "@orb/tooling/floor/process/operator-keys";
import { operatorKey, operatorKeyNamesForProvider, readMainEnv } from "@orb/tooling/floor/process/operator-keys";

/** The operator's key under the first of `names` that holds one, or null. The process env wins over the main checkout's
 *  env file, so a suite runs from a worktree whose own env file does not exist. */
export function keyFromNames(names: readonly ProviderKeyName[]): string | null {
  const env = readMainEnv();
  return names.map((name) => operatorKey(name, env)).find((key) => key !== null) ?? null;
}

/** The key names a provider's operator key lives under, `probeFirst` putting the vendor-check key ahead of the product key. */
export function keyNamesOf(providerId: string, probeFirst = false): readonly ProviderKeyName[] {
  const names = operatorKeyNamesForProvider(providerId);
  return probeFirst ? names.toReversed() : names;
}

/** Why a suite skips with no key: it names the env names it looked for. */
export function noKeyReason(label: string, names: readonly ProviderKeyName[]): string {
  return `no ${label} key: ${names.join(" and ")} are set in neither the environment nor the main checkout's env file`;
}

/** Why the vendor's answer makes the key unusable, or undefined when the failure is a verdict on the turn. */
export function keyUnusableReason(error: unknown, label = "the"): string | undefined {
  const status = error instanceof ProviderError ? error.apiErrorStatus : undefined;
  return status === HTTP_STATUS.unauthorized || status === HTTP_STATUS.forbidden ? `${label} key unusable: the service answered ${status}` : undefined;
}

/** The resolver a live root dials the real network through. */
export async function resolveHost(hostname: string): Promise<string[]> {
  return (await lookup(hostname, { all: true })).map((entry) => entry.address);
}
