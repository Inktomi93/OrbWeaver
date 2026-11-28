// domain/share/contract/params — the verbs' params. Every transport verb takes its caller, and the owner gate is the
// whole authorization. The verbs write only through injected ops, each owned by another domain or by infra.

import type { IpCertificateSetting, Principal } from "@orb/contracts/identity";

export interface ShareParams {
  readonly principal: Principal;
}

/** The owner password the sign-in switch stores before it turns sign-in on. */
export interface EnableSignInParams extends ShareParams {
  readonly password: string;
}

/** The owner's IP certificate choice as the Share card sends it; the verb canonicalizes the address. */
export interface EnableIpCertificateParams extends ShareParams {
  readonly setting: IpCertificateSetting;
}
