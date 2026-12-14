import type { Principal } from "@orb/contracts/identity";
import type { LoadUserSettings } from "@orb/contracts/settings";
import type { InferenceRuntime, ProviderExecutor, RoleClientsWithSignal } from "@orb/inference";
import type { AdmittedFunder } from "@orb/kit/ids";
import type { ResolveUtilityPresetParams } from "#src/ports/preset.needs.ts";
import type { ImageryContext } from "./service.ts";

export interface ImageProviderDeps {
  readonly resolve: InferenceRuntime["resolve"];
  /** The funder's row-derived Principal, which the connection resolve reads its bindings under. */
  readonly principalOf: (funder: AdmittedFunder) => Promise<Principal>;
  readonly generateImage: ProviderExecutor["generateImage"];
}
export type ImageProviderOps = Pick<ImageryContext, "resolveGenerateImage" | "generateImage">;

export interface ImageryInstructionDeps {
  readonly loadUserSettings: LoadUserSettings;
}
export type ImageryInstructionOps = Pick<ImageryContext, "resolvePromptTemplate" | "resolveCaptionInstruction" | "resolveNegativeBase">;

export interface CaptionImageDeps {
  readonly roleClientsFor: (funder: AdmittedFunder) => Promise<Pick<RoleClientsWithSignal, "summarize">>;
  readonly resolveUtilityPresetParams: ResolveUtilityPresetParams;
}
