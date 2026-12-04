import type { BuddyStepRef } from "@orb/contracts/inference";
import type { ChatId } from "@orb/kit/ids";
import type { InferenceDeps } from "../deps.ts";
import type { ProviderBackend } from "./backend.ts";
import type { Resolved } from "./resolved.ts";
import type { RunSideGen } from "./side-generation.ts";

export interface GoogleBackendDeps {
  /** The side-gen loop, injected at the composition root; this wire composes its parts. */
  readonly runSideGen: RunSideGen;
  readonly now: InferenceDeps["now"];
  readonly random: InferenceDeps["random"];
  readonly scheduleTimeout: InferenceDeps["scheduleTimeout"];
  readonly log: InferenceDeps["log"];
  readonly addSpanEvent?: InferenceDeps["addSpanEvent"];
  readonly fetch: typeof fetch;
  readonly captureWire?: InferenceDeps["captureWire"];
  readonly captureWireReply?: InferenceDeps["captureWireReply"];
  readonly imageToPng?: InferenceDeps["imageToPng"];
}

export interface GoogleCall {
  readonly connection: Resolved;
  readonly deps: GoogleBackendDeps;
  readonly label: string;
  readonly api: string;
  readonly chatId?: ChatId | undefined;
  /** The buddy build step this call serves; every send copies it onto the capture entry. */
  readonly buddyStep?: BuddyStepRef | undefined;
}

export type GoogleBackend = {
  readonly [K in "wire" | "runChatTurn" | "summarize" | "structured" | "embed" | "imageEmbed" | "generateImage" | "probe" | "listModels"]: NonNullable<
    ProviderBackend[K]
  >;
};
