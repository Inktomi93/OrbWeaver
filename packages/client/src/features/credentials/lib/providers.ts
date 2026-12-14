import type { AgentSdkAuth, ProviderId, ProviderRoute } from "@orb/contracts/inference";
import { BUILTIN_EXAMPLE_BASE_URLS, inspectsOnRoute, presentUrls } from "@orb/contracts/inference";
import { AGENT_SDK_KEY_SOURCES } from "@orb/contracts/providers";

/** Whether a reported `apiKeySource` is the one a row with this `auth` should report. The wire carries an open string, so a
 *  source the SDK adds reads as unexpected. */
export function isExpectedKeySource(auth: AgentSdkAuth, source: string | undefined): boolean {
  const expected: readonly string[] = AGENT_SDK_KEY_SOURCES[auth];
  return source !== undefined && expected.includes(source);
}

const EXAMPLE_BASE_BY_ID = presentUrls(BUILTIN_EXAMPLE_BASE_URLS);

/** The placeholder Server URL for a built-in endpoint row; `undefined` for any other row. */
export function exampleBaseUrl(providerId: ProviderId): string | undefined {
  return EXAMPLE_BASE_BY_ID.get(providerId);
}

/** Whether some route answers on a wire that implements inspect ({@link inspectsOnRoute}): the editor offers a test
 *  request only to a connection one of whose routes can carry it. */
export function inspectsOnRoutes(routes: readonly Pick<ProviderRoute, "wire" | "apis">[]): boolean {
  return routes.some((route) => (route.apis.length === 0 ? inspectsOnRoute(route.wire, null) : route.apis.some((api) => inspectsOnRoute(route.wire, api))));
}
