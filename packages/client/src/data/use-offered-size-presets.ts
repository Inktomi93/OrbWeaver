// `useOfferedSizePresets` — the image size presets the viewer's own generateImage model offers. The larger tiers are
// offered only when the bound model's capability lists them (`sizePresetsOffered`, the same rule the server refuses by).
// A room member's picture runs on the host's connection, whose capability a member cannot read, so a member is offered
// the plain presets only.

import type { SizePresetName } from "@orb/contracts/imagery";
import { sizePresetsOffered } from "@orb/contracts/imagery";
import { useQuery } from "@tanstack/react-query";
import { connectionBindingsOptions, useTRPC } from "./trpc.ts";

export function useOfferedSizePresets({ ownConnection }: { readonly ownConnection: boolean }): readonly SizePresetName[] {
  const trpc = useTRPC();
  const { data: bindings } = useQuery(connectionBindingsOptions(trpc));
  const capability = bindings?.find((view) => view.task === "generateImage")?.resolved?.capability;
  return sizePresetsOffered(ownConnection && capability?.kind === "generation" ? capability.generation.image?.sizes : undefined);
}
