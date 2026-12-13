import type { AgentSdkAuth, ProviderDef, ProviderDefInput } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, DIALECT, PLUGIN_PROVIDER_ID_PREFIX, providerDefSchema, providerWire, WIRE } from "@orb/contracts/inference";

/** The authored flat spelling of a row: the arm of {@link ProviderDefInput} that names one wire. */
export type ProviderDefFlatInput = Extract<ProviderDefInput, { readonly wire: unknown }>;

/** The provider id a plugin's manifest may claim: `plugin:<plugin>/<local>`. */
export const pluginProviderId = (plugin: string, local: string): string => `${PLUGIN_PROVIDER_ID_PREFIX}${plugin}/${local}`;

/** The FLAT authored document the admin create door takes: an endpoint row over the OpenAI-compatible wire, with
 *  `over` replacing any field (the same document {@link makeProviderRow} parses into its one route). */
export function makeProviderRowInput(id: string, over: Partial<ProviderDefFlatInput> = {}): ProviderDefFlatInput {
  return {
    id,
    label: id,
    wire: WIRE.openaiCompat,
    dialect: DIALECT.openaiCompatible,
    auth: "endpoint",
    apis: ["chat-completions"],
    catalog: "url",
    metered: false,
    ...over,
  };
}

/** A provider row parsed through the production schema: an endpoint row over the OpenAI-compatible wire, with `over`
 *  replacing any field. A row the schema refuses throws here, so a case that needs a refused row spells it raw. */
export function makeProviderRow(id: string, over: Partial<ProviderDefInput> = {}): ProviderDef {
  return providerDefSchema.parse(makeProviderRowInput(id, over));
}

/** The built-in agent-sdk row whose sign-in is `auth`, read from the shipped registry so a case never spells its id. */
export function builtinAgentSdkRow(auth: AgentSdkAuth): ProviderDef {
  const row = BUILTIN_PROVIDERS.find((provider) => providerWire(provider) === WIRE.agentSdk && provider.auth === auth);
  if (row === undefined) {
    throw new Error(`no built-in agent-sdk row signs in with ${auth}`);
  }
  return row;
}

/** {@link makeProviderRow} under a plugin's namespace, labelled by its local name. */
export function makePluginProviderRow(plugin: string, local: string, over: Partial<ProviderDefInput> = {}): ProviderDef {
  return makeProviderRow(pluginProviderId(plugin, local), { label: local, ...over });
}
