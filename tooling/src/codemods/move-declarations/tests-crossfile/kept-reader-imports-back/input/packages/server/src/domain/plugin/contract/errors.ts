export const PLUGIN_REFUSAL_CODE = "plugin-refused";

export class PluginRefusedError extends Error {
  readonly code = PLUGIN_REFUSAL_CODE;
}
