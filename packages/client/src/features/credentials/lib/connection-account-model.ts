// The Diagnostics tier's ACCOUNT checks (inference program §5.3a): which rows the credit balance and the
// sign-in check apply to, and the words each result is shown in. Both predicates read the provider row the
// way the server's diagnostic dispatch does, so the pane never offers a check whose only answer is a refusal.

import type { AgentSdkAuth, DeclaredCapability, ProviderDef, ServerDiagnostics } from "@orb/contracts/inference";
import { diagnosticsOf, isAgentSdkAuth, serverFeaturesOf } from "@orb/contracts/inference";
import type { AccountCredits, VerifyAuthResult } from "@orb/contracts/providers";
import { FIRST_PARTY_API_PROVIDER } from "@orb/contracts/providers";
import { formatUsd } from "@orb/kit/strings";
import { isExpectedKeySource } from "./providers.ts";

/** The diagnostics protocol a connection's statement names, over its detected server's: the order the resolver folds
 *  the server block in, so the pane and the server's dispatch read one protocol. `undefined`: neither states one. */
export function statedDiagnostics(
  connection: { readonly declared: DeclaredCapability | null },
  detected: Pick<ProviderDef, "features"> | undefined,
): ServerDiagnostics | undefined {
  return connection.declared?.server?.diagnostics ?? detected?.features?.diagnostics;
}

/** The balance is the row's stated credit read (`features.creditsPath` and `creditsReply`), which only the OpenAI-shaped diagnostics read;
 *  a row that states none refuses it there. */
export function servesAccountCredits(provider: ProviderDef, stated: ServerDiagnostics | undefined): boolean {
  return (
    diagnosticsOf(provider, stated) === "openai" &&
    serverFeaturesOf(provider).creditsPath !== undefined &&
    serverFeaturesOf(provider).creditsReply !== undefined
  );
}

/** The sign-in a row's check confirms, or null for a row with none: the check is a one-word turn only the agent-sdk
 *  diagnostics speak (`verifyAuth`), and that backend refuses every other sign-in before it spawns (D372). */
export function signInAuthOf(provider: ProviderDef, stated: ServerDiagnostics | undefined): AgentSdkAuth | null {
  return diagnosticsOf(provider, stated) === "agent-sdk" && isAgentSdkAuth(provider.auth) ? provider.auth : null;
}

/** `$4.20 left · $5.80 used of $10.00` — what is left leads, because that is the number a user acts on. */
export function creditsLine(credits: AccountCredits): string {
  return `${formatUsd(credits.total - credits.used)} left · ${formatUsd(credits.used)} used of ${formatUsd(credits.total)}`;
}

export interface SignInVerdict {
  readonly ok: boolean;
  readonly title: string;
  /** The account behind the sign-in, or the reply that did not match; `null` when there is neither. */
  readonly detail: string | null;
}

interface SignInWords {
  /** What the check sends the request on, for the Diagnostics block's explanation. */
  readonly gloss: string;
  /** The credential the runtime should have used, as the stray line names it. */
  readonly expected: string;
  readonly healthy: string;
  readonly stray: string;
}

/** The words each sign-in's check is shown in. */
export const SIGN_IN_WORDS: Readonly<Record<AgentSdkAuth, SignInWords>> = {
  oauthToken: {
    gloss:
      "Sends a one-word request on this subscription to confirm the sign-in works. It counts a little against your plan's usage limits, like any request here.",
    expected: "the subscription login",
    healthy: "Signed in to the Claude subscription.",
    stray: "The Claude sign-in answered, but not through the subscription.",
  },
  apiKey: {
    gloss: "Sends a one-word request with this API key to confirm it works. Anthropic bills it like any request here.",
    expected: "this connection's API key",
    healthy: "Signed in to Claude with this API key.",
    stray: "The Claude sign-in answered, but not with this connection's API key.",
  },
};

/** One reading of a sign-in check, shared by the save-time notice and the editor's Diagnostics block. */
export function signInVerdict(auth: AgentSdkAuth, result: VerifyAuthResult): SignInVerdict {
  if (!result.ok) {
    return {
      ok: false,
      title: "The Claude sign-in check didn't pass.",
      detail: result.reply === "" ? null : `It answered "${result.reply}" instead of the expected reply.`,
    };
  }
  const words = SIGN_IN_WORDS[auth];
  const account = result.account;
  const parts = [account?.email, account?.organization, account?.subscriptionType].filter((part): part is string => part !== undefined && part !== "");
  const identity = parts.length === 0 ? null : parts.join(" · ");
  // A reply on the wrong backend or under another credential still passes the one-word turn, so it must not read as healthy.
  const strays: string[] = [];
  if (account?.apiProvider !== undefined && account.apiProvider !== FIRST_PARTY_API_PROVIDER) {
    strays.push(`It reached the "${account.apiProvider}" backend instead of Anthropic's own API.`);
  }
  if (!isExpectedKeySource(auth, result.apiKeySource)) {
    strays.push(
      result.apiKeySource === undefined
        ? `The runtime reported no credential source instead of ${words.expected}.`
        : `The runtime used the credential source "${result.apiKeySource}" instead of ${words.expected}.`,
    );
  }
  if (strays.length > 0) {
    return { ok: false, title: words.stray, detail: [...strays, ...(identity === null ? [] : [identity])].join(" ") };
  }
  return { ok: true, title: words.healthy, detail: identity };
}
