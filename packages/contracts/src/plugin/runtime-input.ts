import type { InvocationChat } from "./bridge.ts";
import type { PluginCapability } from "./manifest.ts";

/** Already-authorized instance data; the app-owned bridge and cold-wake reader are separate operations. A resident
 *  instance always runs under the host's own resident limits: no caller may widen its CPU, heap or settlement wall. */
export interface PluginInstanceCreateData {
  readonly mainJs: string;
  readonly grants: readonly PluginCapability[];
  readonly chat: InvocationChat | null;
  readonly netHosts?: readonly string[];
  readonly label?: string;
}
