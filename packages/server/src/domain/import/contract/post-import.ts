import type { UserId } from "@orb/kit/ids";
import type { StartWorkloadOp } from "#src/ports/workloads.ts";
export interface ImportPostprocessDeps {
  readonly start: StartWorkloadOp;
}
export interface ImportLibraryEmitterDeps {
  readonly charactersChanged: (args: { readonly ownerId: UserId }) => void;
  readonly chatsChanged: (args: { readonly ownerId: UserId }) => void;
}
