// The runtime directory a key's children wrote, and the daemon catalog listed under the same scope, are released once no
// other key the owner holds runs in it (D372). The
// owner's subscription keys share one directory, so it goes with the last of them; an API key's directory is its own,
// so it goes with that key. The scope comes from each key's own sign-in, never from its wire, because both sign-ins share
// the agent-sdk wire.

import type { ProviderId } from "@orb/contracts/inference";
import type { ClaudeRuntimeScope } from "@orb/inference";
import type { UserCredentialId, UserId } from "@orb/kit/ids";
import type { CredentialContext } from "../contract/service.ts";
import { listOwnedCredentials } from "./queries.ts";

function sameScope(scope: ClaudeRuntimeScope, other: ClaudeRuntimeScope): boolean {
  switch (scope.tool) {
    case "claude":
      return other.tool === "claude";
    case "claude-api":
      return other.tool === "claude-api" && other.credentialId === scope.credentialId;
    default: {
      const exhaustive: never = scope;
      throw new Error(`runtime scope: unknown scope ${JSON.stringify(exhaustive)}`);
    }
  }
}

/** Release the directory `released`'s children ran in, unless another of the owner's keys still runs in it. `replace`
 *  calls it too, because the new secret may sign in to another account or organization. */
export async function releaseUnsharedRuntimeScope(
  ctx: CredentialContext,
  ownerId: UserId,
  released: { readonly id: UserCredentialId; readonly provider: ProviderId },
): Promise<void> {
  const scope = await ctx.runtimeScopeOf(released.provider, ownerId, released.id);
  if (scope === undefined) {
    return;
  }
  const others = (await listOwnedCredentials(ctx.db, ownerId)).filter((row) => row.id !== released.id);
  const otherScopes = await Promise.all(others.map((row) => ctx.runtimeScopeOf(row.provider, ownerId, row.id)));
  if (!otherScopes.some((other) => other !== undefined && sameScope(scope, other))) {
    await ctx.releaseRuntimeScope(ownerId, scope);
  }
}
