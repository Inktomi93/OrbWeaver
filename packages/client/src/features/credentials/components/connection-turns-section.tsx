// The turn rules a connection states: how its server takes the message list. A rule nobody declared holds the floor's
// guess, and a shipped row for the model only pre-fills the editor of its rule (`turnsFactRows`), so a proxy that
// handles a vendor model's turns differently is never held to the vendor's own. Only the user's save states one.

import type { ReactElement } from "react";
import type { FactRow } from "#lib";
import type { FactRowListProps } from "./connection-fact-rows.tsx";
import { AssumedRowsGloss, FactBlock, FactRowList } from "./connection-fact-rows.tsx";

const TURN_RULES_LABEL = "How the server takes your messages";
const TURN_RULES_GLOSS =
  "What this server accepts in the message list. Anything you leave alone is treated cautiously. A line a shipped row suggests for this model opens its editor with that value, and it counts only once you save it.";

export function ConnectionTurnsSection({ rows, ...list }: { readonly rows: readonly FactRow[] } & Omit<FactRowListProps, "rows">): ReactElement | null {
  if (rows.length === 0) {
    return null;
  }
  return (
    <FactBlock gloss={TURN_RULES_GLOSS} label={TURN_RULES_LABEL}>
      <AssumedRowsGloss rows={rows} />
      <FactRowList {...list} rows={rows} />
    </FactBlock>
  );
}
