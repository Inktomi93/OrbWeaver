// The front door of `resolve/`: what the package shell and the role clients read to turn a stored connection into the
// one resolved route a task runs on. Everything else in the area is its own business.

export { checkAvailability, loadVerdict, unbuiltCause } from "./availability.ts";
export {
  behaveAs,
  behavedRow,
  catalogUrl,
  connectionRow,
  detectionUrl,
  hydrateDetect,
  modelServerUrl,
  ownServerFeaturesOffered,
  serverDetectUrl,
} from "./behave-as.ts";
export { effectiveKnobReadings } from "./effective-knobs.ts";
export { resolveEmbed } from "./embed.ts";
export { endpointMirrorTenant, modelInfoApiOf } from "./fact-readers.ts";
export { embeddingExecution, localLightTargetOf, requiresHubModelId, supportsManagedCompaction } from "./operation-capabilities.ts";
export { connectionTasks } from "./policy.ts";
export {
  discoveredKind,
  isResolveRefusal,
  modelRetirement,
  modelTasks,
  NoConnectionError,
  resolveTask,
  resolveTaskExplanation,
  resolveTaskWithBaseline,
} from "./resolve-task.ts";
export { NoServerUrlError } from "./route-address.ts";
export { resolveSideGenSampling } from "./side-gen.ts";
