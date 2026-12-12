import type { EmbedTargetRefusal } from "@orb/contracts/inference";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { EMBED_REFUSAL_SLOTS } from "#lib";

/** An embedder change the server refused, said where the change was made: by its preview before a confirm, or by its
 *  write. Every surface renders a refusal through this one line, so it reads the same wherever it stands. It is a failed
 *  save, so it is set as one, at the field-error size and tone of the editor's failure line, above the gloss around it. */
export function EmbedRefusalAlert({ refusal, children }: { readonly refusal: EmbedTargetRefusal; readonly children: string }): ReactElement {
  return (
    <Text cap="prose" data-refusal={EMBED_REFUSAL_SLOTS[refusal.kind]} role="alert" tone="destructive" voice="label">
      {children}
    </Text>
  );
}
