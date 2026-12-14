// The OIDC login door's address, which the HTTP routes register and the boot writes into the owner claim file.

export const OIDC_LOGIN_ROUTE = "/api/auth/oidc/login";
/** The owner claim: the login URL in the owner claim file carries the boot claim code under this name. */
export const OWNER_CLAIM_PARAM = "ownerClaim";

const WEB_PROTOCOLS: readonly string[] = ["https:", "http:"];

/**
 * The configured public callback: the first http(s) `OIDC_REDIRECT_URIS` entry. Its origin is where an off-allowlist
 * login is sent and where the boot claim URL points.
 *
 * SECURITY: configuration alone. No request value (Host, X-Forwarded-Host, the URL) reaches it, so a login started
 * from any origin is sent only to an origin the operator wrote down. Do not derive it from the request.
 */
export function configuredCallback(allowlist: readonly string[]): string | undefined {
  return allowlist.find((uri) => URL.canParse(uri) && WEB_PROTOCOLS.includes(new URL(uri).protocol));
}

/** The owner claim URL the boot writes to the owner claim file: the OIDC login route carrying `code`, on the configured origin,
 *  or origin-relative when no http(s) callback URL is configured. */
export function ownerClaimLoginUrl(allowlist: readonly string[], code: string): string {
  const query = new URLSearchParams({ [OWNER_CLAIM_PARAM]: code });
  const callback = configuredCallback(allowlist);
  return callback === undefined ? `${OIDC_LOGIN_ROUTE}?${query}` : new URL(`${OIDC_LOGIN_ROUTE}?${query}`, callback).href;
}
