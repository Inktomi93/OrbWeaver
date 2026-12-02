// The box's local generation engine as a stage connection: the one home for the endpoint a stack dials, its provider
// id, and the model the engine lists. `snap --stage-connection local` and the e2e global setup both resolve their
// connection through `resolveLocalEngineModel`, so the two cannot drift on which endpoint or which model.
import { CONNECTION_OP_CODES } from "@orb/contracts/inference";
import { effectiveHttpPort } from "@orb/kit/http-endpoint";
import { ENGINE_PORTS } from "../host/ports.ts";
import type { OrbApi } from "./stage-trpc.ts";
import { stageRefusalReason } from "./stage-trpc.ts";

/** The provider id the engine's connection row is authored under, and its model list is read under. */
export const LOCAL_ENGINE_PROVIDER = "vllm";

/** The generation engine every stack adopts. `/v1` is spelled out so the row is what a user would type. */
export const LOCAL_ENGINE_BASE_URL = `http://127.0.0.1:${String(ENGINE_PORTS.generate)}/v1`;

type ConnectionDeclaration = NonNullable<Parameters<OrbApi["connection"]["create"]["mutate"]>[0]["declared"]>;

/** A connection that says it makes tool calls the way a user would. The familiar's build loop is every step a tool
 *  call, and its hatch refuses a row that does not say so; an engine's `/models` list cannot state it, so the row
 *  does. The window is not declared here: a Custom connection's pass-through detection reads it from the model's own
 *  server, and a seed that already read one declares it through {@link localEngineDeclaration}. This is the ONE home
 *  — snap's stage seed and the e2e harness's tape connection both author their row from it. */
export const TOOLS_DECLARED_CAPABILITY: ConnectionDeclaration = {
  generation: { tools: { parallel: true } },
};

/** The row's declared capability: that shared statement plus the context window the engine's own model list stated.
 *  A seed that read a window declares it, so the row states the size the engine runs instead of leaving the hatch to
 *  judge the resolver's guess; an engine whose list states none leaves the row exactly as the shared statement. */
export function localEngineDeclaration(contextLength: number | null): ConnectionDeclaration {
  if (contextLength === null) {
    return TOOLS_DECLARED_CAPABILITY;
  }
  return {
    ...TOOLS_DECLARED_CAPABILITY,
    generation: { ...TOOLS_DECLARED_CAPABILITY.generation, context: { window: contextLength } },
  };
}

type ModelListing = Awaited<ReturnType<OrbApi["connection"]["draftCatalogModels"]["mutate"]>>;

export interface LocalEngineModelRequest {
  readonly baseUrl: string;
  /** Written, unchecked, when the engine lists nothing; null makes an unlisted engine an error. */
  readonly fallbackModel: string | null;
  /** On the private-endpoint refusal, add the engine's exact `host:port` to the stage's allowlist and ask again. */
  readonly admit: boolean;
}

export interface LocalEngineModel {
  readonly model: string;
  /** True when the engine's own model list named `model`, so the row may be saved as checked. */
  readonly listed: boolean;
  /** The context window the engine's list states for `model`; null when it states none (or the model is a fallback). */
  readonly contextLength: number | null;
}

/** Ask the engine which model it serves, through the stage's own `connection.draftCatalogModels`. That verb answers a
 *  failed dial with `listed: false` and a reason, so an engine that is down is a branch here, not an exception; a
 *  refusal of the endpoint itself is thrown. */
export async function resolveLocalEngineModel(api: OrbApi, request: LocalEngineModelRequest): Promise<LocalEngineModel> {
  const listing = await admittedListing(api, request);
  const first = listing.listed ? listing.models[0] : undefined;
  if (first !== undefined) {
    return { model: first.id, listed: true, contextLength: first.contextLength };
  }
  if (request.fallbackModel === null) {
    throw new Error(`the local engine at ${request.baseUrl} lists no model${listing.listed ? "" : `: ${listing.reason}`}`);
  }
  return { model: request.fallbackModel, listed: false, contextLength: null };
}

async function admittedListing(api: OrbApi, request: LocalEngineModelRequest): Promise<ModelListing> {
  const draft = { providerId: LOCAL_ENGINE_PROVIDER, baseUrl: request.baseUrl };
  if (!request.admit) {
    return await api.connection.draftCatalogModels.mutate(draft);
  }
  // only the private-address refusal is answered here; every other failure is rethrown to the caller. Ends if the refusal stops carrying its code.
  try {
    return await api.connection.draftCatalogModels.mutate(draft);
  } catch (error) {
    if (stageRefusalReason(error) !== CONNECTION_OP_CODES.baseUrlRefused) {
      throw error;
    }
  }
  const { resolved } = await api.settings.getAppSettingsWithOverrides.query();
  await api.settings.updateAppSettings.mutate({
    partial: { privateEndpointAllowlist: [...resolved.privateEndpointAllowlist, endpointAuthority(request.baseUrl)] },
  });
  return await api.connection.draftCatalogModels.mutate(draft);
}

// The `host:port` spelling the refusal names and the owner's Admit writes: that port only, not every port on the host.
function endpointAuthority(baseUrl: string): string {
  const url = new URL(baseUrl);
  return `${url.hostname}:${String(effectiveHttpPort(url.protocol, url.port))}`;
}
