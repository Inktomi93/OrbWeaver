// The diagnostic request shapes + the bound `ProviderDiagnostics` surface the credentials/connection
// domains call (probe · accountCredits · inspect · verifyAuth · listModels). Every request
// carries the `Resolved` connection it is about, so a diagnostic dispatches on the row's WIRE exactly as a
// task does; the two OpenRouter-only surfaces (credits, the enriched catalog) are the
// transport's plain fetches (§8.2), reached through the same door.

import type { CredentialHealth } from "@orb/contracts/credentials";
import type { Dialect, ModelListing, Task, Wire } from "@orb/contracts/inference";
import type { AccountCredits, EndpointInspection, VerifyAuthResult } from "@orb/contracts/providers";
import type { ProviderScrubSet } from "./errors.ts";
import type { ResolvedBase, ResolvedOn } from "./resolved.ts";

/** What every diagnostic round-trip takes: the probe, the credit read, the endpoint inspector (the ACTUAL shaped
 *  request, headers redacted, plus the raw response) and the agent-sdk sign-in verify (a tiny SDK turn under THIS
 *  user's agent-sdk row). */
export interface DiagnosticRequest<W extends Wire = Wire> {
  readonly connection: ResolvedOn<W>;
  readonly signal: AbortSignal;
}

/** A diagnostic request on any wire, as the diagnostics door takes it. */
export type DiagnosticRequestCommon = DiagnosticRequest;

/** What a model-list read needs from a connection: which wire and provider, whose credential, which server.
 *  Narrower than `Resolved` on purpose — a DRAFT (no row, no model, no capability yet) lists through the same
 *  backend method, so the request never carries fields a draft would have to invent. */
type CatalogTarget<W extends Wire> = Pick<ResolvedBase<Task>, "ownerId" | "providerId" | "provider" | "credential" | "transport"> & {
  readonly wire: W;
  readonly dialect: Dialect;
  /** A draft may name no server yet; the list read answers that itself. */
  readonly baseUrl: string | null;
};

/** The connection's model list by the provider's `catalog` strategy: `GET <baseUrl>/v1/models` (+ the
 *  OR-shaped enrichment where the dialect says so) or the daemon's `supportedModels()`. A failed or empty
 *  list is `{ listed: false, reason }` — the pane offers a typed id and says why. */
export interface ListModelsRequest<W extends Wire = Wire> {
  readonly connection: CatalogTarget<W>;
  readonly signal: AbortSignal;
}

/** One model-list dial. The key is a plain string: a saved connection's decrypted key, or a key typed into a
 *  draft that has nothing saved yet. `secrets` is what the dial's error text is scrubbed of. */
export interface ModelsDial {
  readonly baseUrl: string | null;
  readonly secret: string | null;
  readonly secrets: ProviderScrubSet;
  readonly label: string;
  readonly signal: AbortSignal;
  /** The row's own headers, sent on the list as on every chat request (an org key's `anthropic-workspace-id`). */
  readonly headers?: Readonly<Record<string, string>> | undefined;
  /** Where a listed row this reader cannot decode is reported; it never fails the list. */
  readonly warn?: ((message: string) => void) | undefined;
}

export interface ProviderDiagnostics {
  readonly probe: (req: DiagnosticRequestCommon) => Promise<CredentialHealth>;
  readonly accountCredits: (req: DiagnosticRequestCommon) => Promise<AccountCredits>;
  readonly inspect: (req: DiagnosticRequestCommon) => Promise<EndpointInspection>;
  readonly verifyAuth: (req: DiagnosticRequestCommon) => Promise<VerifyAuthResult>;
  readonly listModels: (req: ListModelsRequest) => Promise<ModelListing>;
}
