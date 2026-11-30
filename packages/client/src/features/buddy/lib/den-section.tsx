// The Den rail section (client-architecture-lockdown.md §6a): the buddy's own room, open to its user only. It owns neither
// side pane, so the content holds the whole Den. Before the hatch the rail entry stays and the content is only the hatch
// offer (D362); a section has no visibility predicate, so an instance with the buddy switched off shows the same offer and
// the hatch refusal says why. The rail entry wears what the buddy is doing (`useDenRailStatus`).
//
// `makeDenSection(approval)` is the factory posture `makeCharactersSection` set: the door hands in the plugin feature's
// approval screen, so the Workshop renders the one approval the Settings list renders and this feature imports no other.

import { Bug } from "@orb/ui/icons";
import type { SectionDefinition } from "#state";
import { NO_SELECTION_TITLE } from "#state";
import { useDenRailStatus } from "../hooks/use-den-rail-status.ts";
import type { DenApprovalSlot } from "../surfaces/den-surface.tsx";
import { DenSurface } from "../surfaces/den-surface.tsx";
import { DEN_PLACEHOLDER_DESCRIPTION, DEN_PLACEHOLDER_TITLE, DEN_SECTION_LABEL } from "./buddy-copy.ts";

export function makeDenSection(approval: DenApprovalSlot): SectionDefinition {
  return {
    id: "den",
    rail: { label: DEN_SECTION_LABEL, icon: Bug, group: "authoring", mobile: "sheet", useStatus: useDenRailStatus },
    useSelectionTitle: NO_SELECTION_TITLE,
    panelDefaults: { list: "collapsed", context: "collapsed" },
    placeholder: { title: DEN_PLACEHOLDER_TITLE, description: DEN_PLACEHOLDER_DESCRIPTION },
    content: () => <DenSurface approval={approval} />,
    context: { kind: "none" },
  };
}
