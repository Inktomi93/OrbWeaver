import type { AgentSdkAuth } from "@orb/contracts/inference";
import { AGENT_SDK_KEY_SOURCES } from "@orb/contracts/providers";

/** Whether a reported `apiKeySource` is the one a row with this `auth` should report. The wire carries an open string, so a
 *  source the SDK adds reads as unexpected. */
export function isExpectedKeySource(auth: AgentSdkAuth, source: string | undefined): boolean {
  const expected: readonly string[] = AGENT_SDK_KEY_SOURCES[auth];
  return source !== undefined && expected.includes(source);
}
