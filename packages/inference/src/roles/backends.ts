// Backends register once; an absent agent runtime can register later without replacing any other backend.

import type { Wire } from "@orb/contracts/inference";
import { WIRES } from "@orb/contracts/inference";
import { createAgentSdkBackend } from "../backends/agent-sdk/index.ts";
import { createAnthropicBackend } from "../backends/anthropic-messages/index.ts";
import { createGoogleBackend } from "../backends/google/index.ts";
import { createLocalLightBackend } from "../backends/local-light/index.ts";
import { createOpenAiCompatBackend } from "../backends/openai-compat/index.ts";
// The catalog's front door: an area is entered through its index, and these fetchers are what this builder injects.
import { curatedPricing, curatedRows } from "../capability/sources/curated/loader.ts";
import { fetchAnthropicModels, fetchGoogleModels, listAnthropicModels, listGoogleModels } from "../catalog/index.ts";
import type { AgentSdkBackend } from "../contract/agent-sdk-backend.ts";
import type { AgentSdkLifetime } from "../contract/agent-sdk-execution.ts";
import type { BackendRegistry, ProviderBackend, WireCaptureScope } from "../contract/backend.ts";
import type { LocalLightBackend } from "../contract/local-light.ts";
import type { OpenAiCompatBackend } from "../contract/openai-backend.ts";
import type { BackendDef } from "../contract/registry.ts";
import type { InferenceDeps } from "../contract/runtime.ts";
import { runSideGen } from "./index.ts";

const ALWAYS = (): null => null;

class RefreshingBackendRegistry extends Map<Wire, ProviderBackend> {
  private readonly refresh: () => void;
  constructor(refresh: () => void) {
    super();
    this.refresh = refresh;
  }
  override get(wire: Wire): ProviderBackend | undefined {
    this.refresh();
    return super.get(wire);
  }
  override has(wire: Wire): boolean {
    this.refresh();
    return super.has(wire);
  }
}

//  Unreachable from `server` BY DESIGN — the package's exports map carries only the root (`.`), so there is
//  no `registry` subpath at all: that is what seals wire→backend dispatch inside this package at RESOLVE
//  time (a server import fails `tsc` TS2307 and dependency-cruiser both). The `#*` star mapping onto each
//  directory index lives in the `imports` map, which only this package's own files can reach.
const BACKEND_DEFS: Record<Wire, BackendDef> = {
  "google-generative-ai": { needs: ALWAYS },
  "openai-compat": { needs: ALWAYS },
  "anthropic-messages": { needs: ALWAYS },
  "agent-sdk": {
    needs: (deps) => (deps.env.claudeExecutable === undefined ? "env.claudeExecutable (the bundled `claude` runtime)" : null),
  },
  "local-light": { needs: ALWAYS },
};

/** The constructed backends: the registry the executor dispatches on, plus the per-wire handles the runtime
 *  composes beside it (the endpoint reachability prober, the daemon catalog warm, the in-process tier's
 *  prefetch). A handle is `undefined` exactly when its wire was not built. */
export interface BuiltBackends extends AgentSdkLifetime {
  readonly registry: BackendRegistry;
  readonly openAiCompat: OpenAiCompatBackend;
  readonly agentSdk: AgentSdkBackend | undefined;
  readonly localLight: LocalLightBackend;
  /** Why a wire was skipped, by wire — the picker's `runtime-missing` reason and the boot log line. */
  readonly skipped: ReadonlyMap<Wire, string>;
}

export function buildBackends(deps: InferenceDeps, captureWireScope: WireCaptureScope | undefined): BuiltBackends {
  const skipped = new Map<Wire, string>();
  for (const wire of WIRES) {
    const missing = BACKEND_DEFS[wire].needs(deps);
    if (missing !== null) {
      skipped.set(wire, missing);
      deps.log.info({ wire, missing }, "inference: wire not built — its need is absent on this install");
    }
  }
  const shared = {
    runSideGen,
    fetchGoogleModels,
    listGoogleModels,
    now: deps.now,
    random: deps.random,
    ids: deps.ids,
    scheduleTimeout: deps.scheduleTimeout,
    log: deps.log,
    addSpanEvent: deps.addSpanEvent,
    fetch: deps.sdkFetch,
    captureWire: deps.captureWire,
    captureWireScope,
    captureWireReply: deps.captureWireReply,
    imageToPng: deps.imageToPng,
  };
  const openAiCompat = createOpenAiCompatBackend({ ...shared, app: deps.app, snapshotStore: deps.snapshotStore });
  const anthropic = createAnthropicBackend({
    ...shared,
    fetchAnthropicModels,
    listAnthropicModels,
    routePricing: (query) => curatedPricing(curatedRows(query)),
  });
  const localLight = createLocalLightBackend({
    log: deps.log,
    superviseDetached: deps.superviseDetached,
    config: deps.localLight,
    scheduleTimeout: deps.scheduleTimeout,
    childEnv: deps.env.childProcessEnv,
  });
  const createAgent = (): AgentSdkBackend =>
    createAgentSdkBackend({
      now: deps.now,
      log: deps.log,
      env: deps.env,
      userRuntimeDir: deps.userRuntimeDir,
      agentSdk: deps.agentSdk,
      scheduleTimeout: deps.scheduleTimeoutUnref,
      scheduleIdleTimeout: deps.scheduleTimeout,
      captureWire: deps.captureWire,
      captureWireScope,
      imageToPng: deps.imageToPng,
      runSideGen,
    });
  let cancelled = false;
  let agentSdk = skipped.has("agent-sdk") ? undefined : createAgent();
  const refreshAgent = (): void => {
    if (!cancelled && agentSdk === undefined && BACKEND_DEFS["agent-sdk"].needs(deps) === null) {
      agentSdk = createAgent();
      registry.set("agent-sdk", agentSdk.backend);
      skipped.delete("agent-sdk");
    }
  };
  const built: Readonly<Record<Wire, ProviderBackend | undefined>> = {
    "openai-compat": openAiCompat.backend,
    "anthropic-messages": anthropic,
    "google-generative-ai": createGoogleBackend(shared),
    "agent-sdk": agentSdk?.backend,
    "local-light": localLight.backend,
  };
  const registry = new RefreshingBackendRegistry(refreshAgent);
  for (const wire of WIRES) {
    const backend = built[wire];
    if (backend !== undefined) {
      registry.set(wire, backend);
    }
  }
  const cancel = (): void => {
    cancelled = true;
    agentSdk?.cancel();
  };
  return {
    cancel,
    settle: async (): Promise<void> => {
      cancel();
      await agentSdk?.settle();
    },
    registry,
    openAiCompat,
    get agentSdk(): AgentSdkBackend | undefined {
      refreshAgent();
      return agentSdk;
    },
    localLight,
    get skipped(): ReadonlyMap<Wire, string> {
      refreshAgent();
      return skipped;
    },
  };
}
