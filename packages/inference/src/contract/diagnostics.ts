// The diagnostic request shapes and the bound `ProviderDiagnostics` surface the credentials and connection domains call.
// Every request carries the `Resolved` connection it is about, so a diagnostic dispatches on the row's wire exactly as a
// task does. The two OpenRouter-only surfaces (credits, the enriched catalog) are the transport's plain fetches, reached
// through the same door.

import type { Dialect, Task, Wire } from "@orb/contracts/inference";
import type { AccountCredits } from "@orb/contracts/providers";
import type { Clock } from "@orb/kit/time";
import type { CatalogDial } from "./catalog-dial.ts";
import type { ProviderScrubSet } from "./errors.ts";
import type { ResolvedBase, ResolvedOn } from "./resolved.ts";
import type { ScrubbedHealth, ScrubbedInspection, ScrubbedListing, ScrubbedText, ScrubbedVerifyAuth } from "./scrubbed.ts";

/** What every diagnostic round-trip takes: the probe, the credit read, the endpoint inspector (the ACTUAL shaped
 *  request, headers redacted, plus the raw response) and the agent-sdk sign-in verify (a tiny SDK turn under THIS
 *  user's agent-sdk row). */
export interface DiagnosticRequest<W extends Wire = Wire> {
  readonly connection: ResolvedOn<W>;
  readonly signal: AbortSignal;
}

/** A diagnostic request on any wire, as the diagnostics door takes it. */
export type DiagnosticRequestCommon = DiagnosticRequest;

// What a model-list read needs from a connection: which wire and provider, whose credential, which server.
// Narrower than `Resolved` on purpose — a DRAFT (no row, no model, no capability yet) lists through the same
// backend method, so the request never carries fields a draft would have to invent.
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
/** Where a list's report lines go, and the literals they are scrubbed of: a line names the server's own rows and
 *  reasons, which an echoing server can fill with the request's key. */
export interface ListReportSink {
  readonly secrets: ProviderScrubSet;
  /** Where a row or a native read this reader cannot use is reported; it never fails the list. */
  readonly warn?: ((message: ScrubbedText) => void) | undefined;
}

export interface ModelsDial extends ListReportSink {
  readonly baseUrl: string | null;
  /** The clock a rate limit's `retry-after` reset is read against. */
  readonly now: Clock;
  readonly secret: string | null;
  readonly label: ScrubbedText;
  readonly dial: CatalogDial;
  /** The row's own headers, sent on the list as on every chat request (an org key's `anthropic-workspace-id`). */
  readonly headers?: Readonly<Record<string, string>> | undefined;
}

export interface ProviderDiagnostics {
  readonly probe: (req: DiagnosticRequestCommon) => Promise<ScrubbedHealth>;
  readonly accountCredits: (req: DiagnosticRequestCommon) => Promise<AccountCredits>;
  readonly inspect: (req: DiagnosticRequestCommon) => Promise<ScrubbedInspection>;
  readonly verifyAuth: (req: DiagnosticRequestCommon) => Promise<ScrubbedVerifyAuth>;
  readonly listModels: (req: ListModelsRequest) => Promise<ScrubbedListing>;
}
