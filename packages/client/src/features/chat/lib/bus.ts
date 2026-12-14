import type { ProviderFailureReason } from "@orb/contracts/chat";
import { UNCOMPOSABLE_FAILURE_REASON } from "@orb/contracts/chat";

/** The provider failures the connection's owner fixes under Connections: a rejected key, the account's balance, a
 *  model the provider does not serve, or a turn no route of the connection composes. A failed reply offers that door for
 *  these alone. Each member must name one of those failure kinds. */
export const CONNECTION_FIXABLE_FAILURE_REASONS = [
  "provider_auth_failed",
  "provider_billing",
  "provider_model_unavailable",
  UNCOMPOSABLE_FAILURE_REASON,
] as const satisfies readonly ProviderFailureReason[];
