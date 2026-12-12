// Backends register once; an absent agent runtime can register later without replacing any other backend.

import type { Wire } from "@orb/contracts/inference";
import { WIRE, WIRES } from "@orb/contracts/inference";
import type { AgentSdkBackend } from "#backends/agent-sdk";
import type { LocalLightBackend } from "#backends/local-light";
import type { OpenAiCompatBackend } from "#backends/openai-compat";
import { curatedPricing, curatedRows } from "#capability";
import { createAgentSdkBackend } from "../backends/agent-sdk/index.ts";
import { createAnthropicBackend } from "../backends/anthropic-messages/index.ts";
import { createGoogleBackend } from "../backends/google/index.ts";
import { createLocalLightBackend } from "../backends/local-light/index.ts";
import { createOpenAiCompatBackend } from "../backends/openai-compat/index.ts";
import { fetchAnthropicModels, fetchGoogleModels, listAnthropicModels, listGoogleModels } from "../catalog/index.ts";
import type { Backend, BackendRegistry, WireCaptureScope } from "../contract/backend.ts";
import type { AgentSdkLifetime } from "../contract/backend-lifetimes.ts";
import type { BackendDef } from "../contract/registry.ts";
import type { InferenceDeps } from "../contract/runtime.ts";
import { ownText } from "../contract/scrubbed.ts";
import type { RunSideGen } from "../contract/side-gen.ts";
import { runSideGen } from "./side-gen.ts";

const ALWAYS = (): null => null;

// Unreachable from `server` by design: the package's exports map carries only the root (`.`), so no `registry` subpath
// exists, which keeps wire-to-backend dispatch inside this package. The `#*` star mapping onto each directory index
// lives in the `imports` map, which only this package's own files can reach.
const BACKEND_DEFS: Record<Wire, BackendDef> = {
  "google-generative-ai": { needs: ALWAYS },
  "openai-compat": { needs: ALWAYS },
  "anthropic-messages": { needs: ALWAYS },
  "agent-sdk": {
    needs: (deps) => (deps.env.claudeExecutable === undefined ? ownText`env.claudeExecutable (the bundled \`claude\` runtime)` : null),
  },
  "local-light": { needs: ALWAYS },
};

/** The constructed backends: the registry the executor dispatches on, plus the per-wire handles the runtime
 *  composes beside it (the endpoint reachability prober, the daemon catalog warm, the in-process tier's
 *  prefetch). A handle is `undefined` exactly when its wire was not built, which only `agentSdk` can be. */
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
  const sideGen: RunSideGen = (req, wire) => runSideGen(req, { ...wire, log: deps.log, now: deps.now });
  const shared = {
    runSideGen: sideGen,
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
      ids: deps.ids,
      log: deps.log,
      env: deps.env,
      userRuntimeDir: deps.userRuntimeDir,
      agentSdkCwd: deps.agentSdkCwd,
      agentSdkPlugin: deps.agentSdkPlugin,
      agentSdk: deps.agentSdk,
      scheduleTimeout: deps.scheduleTimeoutUnref,
      scheduleIdleTimeout: deps.scheduleTimeout,
      captureWire: deps.captureWire,
      captureWireScope,
      imageToPng: deps.imageToPng,
      addSpanEvent: deps.addSpanEvent,
      runSideGen: sideGen,
    });
  let cancelled = false;
  let agentSdk = skipped.has(WIRE.agentSdk) ? undefined : createAgent();
  const refreshAgent = (): void => {
    if (!cancelled && agentSdk === undefined && BACKEND_DEFS[WIRE.agentSdk].needs(deps) === null) {
      agentSdk = createAgent();
      skipped.delete(WIRE.agentSdk);
    }
  };
  // The agent runtime can appear after boot, so its entry re-checks its need on every read.
  const registry: BackendRegistry = {
    "openai-compat": openAiCompat.backend,
    "anthropic-messages": anthropic,
    "google-generative-ai": createGoogleBackend(shared),
    get "agent-sdk"(): Backend<"agent-sdk"> | undefined {
      refreshAgent();
      return agentSdk?.backend;
    },
    "local-light": localLight.backend,
  };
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
