// A session's two views, Console and Changes, switched the way Corpus switches its modes: a radio toggle group, never a
// tab strip of the Den's own.

import { Toggle } from "@orb/ui/toggle";
import { ToggleGroup } from "@orb/ui/toggle-group";
import type { ReactElement } from "react";
import type { DenSessionView } from "#state";
import { isDenSessionView, showDenSessionView, useDenSessionView } from "#state";
import { DEN_VIEW_WORDS, DEN_VIEWS_NAME } from "../lib/buddy-copy.ts";

const VIEWS: readonly DenSessionView[] = ["console", "changes"];

export function DenViewSwitch(): ReactElement {
  const view = useDenSessionView();
  return (
    <ToggleGroup
      aria-label={DEN_VIEWS_NAME}
      data-slot="den-view-switch"
      onValueChange={(picked): void => {
        const next = picked[0];
        if (isDenSessionView(next) && next !== view) {
          showDenSessionView(next);
        }
      }}
      semantics="radio"
      value={[view]}
    >
      {VIEWS.map((option) => (
        <Toggle checked={option === view} key={option} semantics="radio" value={option}>
          {DEN_VIEW_WORDS[option]}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}
