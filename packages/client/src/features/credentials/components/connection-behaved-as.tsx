// The editor's line that names the server a connection reads its facts from, and whether the user picked it or detection
// guessed it, so a guess never reads as the user's own statement.

import type { BehavedAs } from "@orb/contracts/inference";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { BEHAVED_AS_LABELS } from "../lib/credentials-names.ts";

export function ConnectionBehavedAs({ behavedAs, label }: { readonly behavedAs: BehavedAs | undefined; readonly label: string }): ReactElement | null {
  if (behavedAs === undefined) {
    return null;
  }
  return (
    <Text data-slot="connection-editor-detected" voice="gloss">
      {BEHAVED_AS_LABELS[behavedAs.source]}: {label}
    </Text>
  );
}
