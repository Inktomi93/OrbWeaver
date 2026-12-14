import type { PluginCardDataHit, PluginCardDataLookup, PluginCardDataRead, PluginCardDataTarget, PluginCardDataWrite } from "@orb/contracts/character";
import type { RequestTurnOp } from "@orb/contracts/chat";
import type { GeneratePicture } from "@orb/contracts/imagery";
import type { PluginManifest } from "@orb/contracts/plugin";
import type { Db } from "@orb/db";
import type { Clock } from "@orb/kit/time";
import type { ResolveHostPrincipalOp, StoreAsset } from "#src/ports/assets.ts";
import type { ExecutePluginSuggestion } from "#src/ports/automation.needs.ts";
import type { CreateDocumentFromText } from "#src/ports/databank.ts";
import type { PluginHostOps } from "./ops.ts";
import type { PluginContext } from "./service.ts";

export interface PluginRuntimeDeps {
  readonly db: Db;
  readonly now: Clock;
  readonly requestTurn: RequestTurnOp;
  readonly imagery: { readonly generatePicture: GeneratePicture<AbortSignal> };
  readonly databankCreateFromText: CreateDocumentFromText<AbortSignal>;
  readonly assets: { readonly store: StoreAsset };
  readonly resolveOwnerPrincipal: ResolveHostPrincipalOp;
  readonly readCardData: (target: PluginCardDataTarget) => Promise<PluginCardDataRead>;
  readonly writeCardData: (target: PluginCardDataTarget, data: Record<string, unknown>) => Promise<PluginCardDataWrite>;
  readonly findCardData: (lookup: PluginCardDataLookup) => Promise<PluginCardDataHit[]>;
  readonly readShowcaseManifest: (slug: string) => Promise<Pick<PluginManifest, "version"> | null>;
}
export interface PluginRuntimeOps {
  readonly requestTurn: PluginHostOps["chat"]["requestTurn"];
  readonly generatePicture: PluginHostOps["imagery"]["generatePicture"];
  readonly cardState: Pick<PluginHostOps["character"], "findCardData" | "getCardData" | "setCardData">;
  readonly ingestDatabank: PluginHostOps["databank"]["ingest"];
  readonly storeFetched: PluginHostOps["assets"]["storeFetched"];
  readonly showcaseVersion: PluginContext["showcase"]["version"];
}
export interface PluginSuggestionExecutor {
  readonly run: ExecutePluginSuggestion;
  readonly bind: (run: ExecutePluginSuggestion) => void;
}
