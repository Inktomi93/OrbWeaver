// The spec door: Node-side helpers a component spec drives the page with; nothing here loads client modules.

export { touchGesture } from "@orb/tooling/floor/browser/touch-gesture";
export { LAYOUT_SUBPIXEL_PX } from "../iso/layout.ts";
export type { SurfacePaneRequest } from "../node/surface-audit.ts";
export { accessibilityEvidence, accessibilityScan } from "./accessibility-scan.ts";
export { formatFindings, unnamedLandmarkElementFindings } from "./accessible-names.ts";
export { actionGroupGeometry } from "./action-group-geometry.ts";
export { pageCanHover, readRefusalLine } from "./avatar-drive.ts";
export type { LayoutBox } from "./box-of.ts";
export { boxOf } from "./box-of.ts";
export { expectCacheProse } from "./cache-prose.ts";
export { frameTextInsetPx, hostLengthPx } from "./card-frame-inset.ts";
export { computedStyle, fontSizeAgainstStep } from "./computed-style.ts";
export { REREAD_FINDING, STRANDED_FOCUS_FINDING } from "./delete-aftermath.ts";
export { densityFindings, formatDensityFindings } from "./density-census.ts";
export type { DisclosureWalkHooks } from "./disclosure-walk.ts";
export { usesProgrammaticScroll, walkDisclosures } from "./disclosure-walk.ts";
export { enlargedTextFindings, enlargedTextGeometry } from "./enlarged-text-geometry.ts";
export { formatFormIdentityFindings } from "./form-identity.ts";
export { lineStarts, SOFT_HYPHEN } from "./line-breaks.ts";
export { emulateMedia, releaseEmulatedMedia } from "./media-emulation.ts";
export { landedMutedContrast, paintedArt } from "./over-art-contrast.ts";
export { diagnosticTarget } from "./performance-entry.ts";
export { pixelContrast, pixelFilledTextContrast, pixelMarkContrast, pixelSpread, pixelSurface } from "./pixel-contrast.ts";
export type { PlatformTextSize } from "./platform-text-size.ts";
export { expectShellRegime, PLATFORM_TEXT_SCALES, setPlatformTextSize, shellRegimeAt } from "./platform-text-size.ts";
export { READ_RETRIES_MS } from "./read-retries.ts";
export { beginReading, scrollIntoReadingMessage, tokenColor } from "./reading-position.ts";
export { ringCuts } from "./ring-cuts.ts";
export { enlargeUntilVisible, setRootFontScale } from "./root-property.ts";
export { assertSurfaceReady, auditSurface } from "./settle-surface.ts";
export {
  controlledPanel,
  dispatchCommandKey,
  dragFileOver,
  dropOn,
  expectPinnedFailure,
  persistedOverrides,
  pixel,
  resolvedLength,
  seedActiveChat,
  seedShellState,
  settledBox,
  settledReadingRow,
  shellTracks,
} from "./shell-drive.ts";
export { nearestScroller, sidewaysReach } from "./sideways-reach.ts";
export type { SurfaceActionWindow } from "./surface-action.ts";
export { surfaceAction } from "./surface-action.ts";
export type { SurfaceActionGroup } from "./surface-checkpoint.ts";
export { surfaceCheckpoint } from "./surface-checkpoint.ts";
export { readSurfaceCohortRenders, readSurfaceDesignAudit } from "./surface-design-audit.ts";
export { publishSurfaceInventory } from "./surface-inventory.ts";
export { markExpectedSurfaceHttpFailure, observeSurfaceSession } from "./surface-session.ts";
export { surfaceTopology } from "./surface-topology.ts";
export { titleFit, titleReach } from "./title-fit.ts";
export { watchToastMounts } from "./toast-mounts.ts";
export { toggleStripLayout } from "./toggle-strip.ts";
export { hitExtent, pressableWhole, touchFloorPx, touchTargetFindings } from "./touch-floor.ts";
export type {
  ActorRefInput,
  DistributiveOmit,
  GroupConfigInput,
  NewConnection,
  PresetParams,
  ProcedureAt,
  RpgConfigPatch,
  TrackerDefInput,
  TrpcInput,
  TrpcPath,
} from "./trpc-wire.ts";
export { formatTypeRampFindings } from "./type-ramp.ts";
export type { WebVitalsEmission } from "./web-vitals.ts";
export { drainWebVitals, installWebVitals, readWebVitals, webVitalsInitScript } from "./web-vitals.ts";
