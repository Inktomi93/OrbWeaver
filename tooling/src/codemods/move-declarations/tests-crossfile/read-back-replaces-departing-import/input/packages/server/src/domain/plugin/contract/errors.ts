import { BASE } from "@orb/contracts/plugin";

export const PLUGIN_REFUSAL_CODE = `plugin-${BASE}`;

export class PluginRefusedError extends Error {
  readonly code = PLUGIN_REFUSAL_CODE;
}
