import type { Principal } from "@orb/contracts/identity";
import type { MaterializeBackgroundResult } from "@orb/contracts/theme";

/** Fetch → magic-belt → CAS-store a user-pasted external URL under the caller's ownership. Resolves a typed
 *  result (never throws for an expected refusal — the belts' failures are data, not exceptions, so the domain
 *  branches without importing infra error classes). `Signal` is the caller's cancel, a type parameter because this
 *  package cannot name `AbortSignal`; the server binds it. */
export type MaterializeBackgroundOp<Signal> = (principal: Principal, url: string, signal: Signal) => Promise<MaterializeBackgroundResult>;
