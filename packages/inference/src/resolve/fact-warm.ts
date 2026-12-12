// The warms a row's facts read before any step reads them: the detect probe, the catalog this provider's `catalog`
// strategy owns, and the held read that loads every mirror from its persisted snapshot without a dial. The credential
// a warm opens is always the registered row's.

import type { ResolvedSecret } from "@orb/contracts/credentials";
import type { FactsReach, ProviderDef, UserConnection } from "@orb/contracts/inference";
import { catalogReaderOf } from "@orb/contracts/inference";
import { DomainNoCredentialError } from "@orb/kit/errors";
import { isFetchFailure } from "@orb/kit/fetch-failure";
import { NO_PROVIDER_SECRETS } from "#backends/http";
import { scrubbedReason } from "#backends/wire";
import { ProviderError } from "../contract/errors.ts";
import type { ResolverContext } from "../contract/task-resolution.ts";
import { behaveAs, detectionUrl, hydrateDetect } from "./behave-as.ts";
import { catalogMirrorOf, noteFactReader } from "./fact-readers.ts";
import { READER_FACTS } from "./reader-facts.ts";

// The reach a read makes once it dials: the per-model probes run only for a full warm.
type WarmReach = Exclude<FactsReach, "held">;

// How far a facts read reaches, and the caller's abort: it stops this caller's wait on a shared warm, and the last
// waiter's abort ends that warm.
interface FactsRead<R extends FactsReach = FactsReach> {
  readonly reach: R;
  readonly signal: AbortSignal;
}

async function warmFor(
  ctx: ResolverContext,
  { provider, connection, credential }: { readonly provider: ProviderDef; readonly connection: UserConnection; readonly credential: ResolvedSecret },
  reach: WarmReach,
  signal: AbortSignal,
): Promise<void> {
  if (provider.catalog === "builtin") {
    return;
  }
  const facts = READER_FACTS[catalogReaderOf(provider)];
  if (facts.daemonCatalog) {
    await ctx.warmAgentSdk({ ownerId: connection.ownerId, credential, provider }, signal);
    return;
  }
  if (facts.router !== undefined) {
    // A full warm also reads which upstreams serve the model, because the model-level row states their union.
    await ctx.warmOpenRouter(signal, reach === "full" ? connection.model : undefined);
    return;
  }
  await ctx.warmEndpoint(connection, provider, credential.secret, { modelProbes: reach === "full", signal });
}

// The warms that must land before any step reads provider facts: a detecting row's server probe, and the catalog of a
// reader whose list decides which tasks the row serves (`warmsBeforeFacts`). Both need the credential, which is always
// the registered row's: its AAD binds the registered provider id, whatever the server turned out to be. `reached` is
// false when the detect probe found nothing answering at the URL, or when a `held` read asked for no dial at all.
async function warmBeforeFacts(
  ctx: ResolverContext,
  provider: ProviderDef,
  connection: UserConnection,
  { reach, signal }: FactsRead,
): Promise<{ readonly behaved: ProviderDef; readonly earlyCredential: ResolvedSecret | null; readonly reached: boolean }> {
  const detectUrl = detectionUrl(provider, connection);
  if (reach === "held") {
    return { behaved: await heldFacts(ctx, provider, connection), earlyCredential: null, reached: false };
  }
  const listFirst = READER_FACTS[catalogReaderOf(provider)].warmsBeforeFacts;
  if (!(listFirst || detectUrl !== null)) {
    // Nothing to probe, but a server the user picked still lends its facts.
    return { behaved: behaveAs(ctx, provider, connection), earlyCredential: null, reached: true };
  }
  const earlyCredential = await ctx.deps.resolveCredential({ credentialId: connection.credentialId, ownerId: connection.ownerId, providerId: provider.id });
  const reached = detectUrl === null ? true : await ctx.warmDetect(connection, provider, { baseUrl: detectUrl, secret: earlyCredential.secret }, signal);
  const behaved = behaveAs(ctx, provider, connection);
  if (listFirst) {
    await warmFor(ctx, { provider: behaved, connection, credential: earlyCredential }, reach, signal);
  }
  return { behaved, earlyCredential, reached };
}

/** Every warm a row's facts read, before any of them is read: the kind a server's catalog states decides which tasks
 *  the row serves, so the catalog lands first. */
export async function warmFacts(
  ctx: ResolverContext,
  provider: ProviderDef,
  connection: UserConnection,
  read: FactsRead,
): Promise<{ readonly behaved: ProviderDef; readonly credential: ResolvedSecret }> {
  if (read.reach === "held") {
    return await warmedFacts(ctx, provider, connection, read);
  }
  // The sibling-route tier reads the router's persisted snapshot on every route, and a direct route never dials the
  // router, so a restarted process loads the snapshot here (a `held` read loads it in `heldFacts`).
  await ctx.openRouterCatalog.hydrate();
  return await ctx.oneFactsChange(async () => {
    // A fetch this warm joins reports to the warm that started it, which tells its readers when it ends, and that can be
    // before this warm does. The row reads what it held until the warm moves it, so it is a reader from the start.
    noteFactReader(ctx, provider, connection);
    const warmed = await warmedFacts(ctx, provider, connection, read);
    // After the warm and before its owners are told: a detect answer that names another server moves the row onto
    // another list, and the answers this warm brought tell this owner too.
    noteFactReader(ctx, provider, connection);
    return warmed;
  });
}

// The warms themselves, in the order a row's facts read them.
async function warmedFacts(
  ctx: ResolverContext,
  provider: ProviderDef,
  connection: UserConnection,
  read: FactsRead,
): Promise<{ readonly behaved: ProviderDef; readonly credential: ResolvedSecret }> {
  const { reach, signal } = read;
  const { behaved, earlyCredential, reached } = await warmBeforeFacts(ctx, provider, connection, read);
  const credential =
    earlyCredential ?? (await ctx.deps.resolveCredential({ credentialId: connection.credentialId, ownerId: connection.ownerId, providerId: provider.id }));
  // A server that answered no detect probe will not answer its model list either; dialing it again only waits out
  // the same dead host a second time.
  if (!READER_FACTS[catalogReaderOf(provider)].warmsBeforeFacts && reached && reach !== "held") {
    await warmFor(ctx, { provider: behaved, connection, credential }, reach, signal);
  }
  return { behaved, credential };
}

/** The row whose facts a `held` read reads, with every mirror it reads loaded from its persisted snapshot (the
 *  router's catalog among them, which the sibling-route tier reads): what a warm would read first, so a restarted
 *  process agrees with the write that warms. Nothing is dialed. */
export async function heldFacts(ctx: ResolverContext, provider: ProviderDef, connection: UserConnection): Promise<ProviderDef> {
  await hydrateDetect(ctx, provider, connection);
  const behaved = behaveAs(ctx, provider, connection);
  await catalogMirrorOf(ctx, behaved, connection)?.hydrate();
  await ctx.openRouterCatalog.hydrate();
  noteFactReader(ctx, provider, connection);
  return behaved;
}

/** A kind read gathers evidence, and a provider's refusal, a revoked or absent key and a server that does not answer
 *  leave the facts the mirrors already hold in place. The task that needs the key refuses with its own
 *  reason. A fault of this server (a stored key that will not decrypt, a bug) is thrown, so a write that reads the kind
 *  refuses with it instead of acting on facts it never refreshed. */
export async function warmedOrCached(
  ctx: ResolverContext,
  provider: ProviderDef,
  connection: UserConnection,
  read: FactsRead<WarmReach>,
): Promise<ProviderDef> {
  // A failed warm leaves the kind read on the cached facts; `resolveTaskFold` runs the same warm uncaught and throws it.
  // Only the faults a warm's own reach makes are contained: a provider's refusal, a revoked key and a transport failure.
  // Anything else is a fault in this code, and is thrown.
  try {
    return (await warmFacts(ctx, provider, connection, read)).behaved;
  } catch (error) {
    if (!(error instanceof ProviderError || error instanceof DomainNoCredentialError || isFetchFailure(error))) {
      throw error;
    }
    ctx.deps.log.warn(
      { providerId: provider.id, error: scrubbedReason(error, NO_PROVIDER_SECRETS) },
      "inference: a facts warm failed; the kind read stays on the facts held",
    );
    return behaveAs(ctx, provider, connection);
  }
}
