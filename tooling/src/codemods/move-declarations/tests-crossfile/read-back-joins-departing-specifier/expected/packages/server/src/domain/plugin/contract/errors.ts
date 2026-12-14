import { OTHER, PLUGIN_REFUSAL_CODE } from "@orb/contracts/plugin";

export class PluginRefusedError extends Error {
  readonly code = PLUGIN_REFUSAL_CODE;
  readonly other = OTHER;
}
