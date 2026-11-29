import type { NotificationEvent } from "@orb/contracts/notifications";
import { useQuery } from "@tanstack/react-query";
import { useTRPC } from "#data";

/** A stored row's payload with the plugin's name filled in. The server writes the name into a `plugin-disabled` payload, so
 *  that is the source; a row stored before it did has none, and only then is the name read from the owner's plugin list. */
export function useNamedPayload(payload: NotificationEvent): NotificationEvent {
  const trpc = useTRPC();
  const unnamed = payload.type === "plugin-disabled" && payload.pluginName === undefined;
  const { data: plugins } = useQuery({ ...trpc.plugin.list.queryOptions(), enabled: unnamed });
  if (payload.type !== "plugin-disabled" || !unnamed) {
    return payload;
  }
  const name = plugins?.find((plugin) => plugin.id === payload.pluginId)?.name;
  return name === undefined ? payload : { ...payload, pluginName: name };
}
