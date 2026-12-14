import type { ProviderDef } from "@orb/contracts/inference";
import { CONNECTION_LABEL_SEPARATOR, providerConnectionName } from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import { nextFreeLabel } from "@orb/kit/strings";

/** The label a new connection is filed under: the typed one, else `<provider label> · <model>`, suffixed ` (2)`,
 *  ` (3)`… until it collides with none of the owner's `taken` labels. */
export function mintConnectionLabel(
  provider: Pick<ProviderDef, "id" | "label" | "baseUrl">,
  model: ModelId,
  taken: readonly string[],
  explicit: string | undefined,
): string {
  const typed = explicit?.trim() ?? "";
  return nextFreeLabel(typed === "" ? `${providerConnectionName(provider)}${CONNECTION_LABEL_SEPARATOR}${model}` : typed, taken);
}
