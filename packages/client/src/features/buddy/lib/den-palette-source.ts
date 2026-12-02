// The Den's command-palette source (4428): ONE row, the door to the list where what waits for the user sits on top.
// It is an ACTION, never a console command and never a slash token — a command entry is something to run, a live count
// belongs on the bell and the rail, and the two mixed read as a broken badge. No count rides this row. Gated on a
// hatched familiar: with no Den there is no list to open.

import { PawPrint } from "@orb/ui/icons";
import { useSettingsViewerView } from "#data";
import type { CommandPaletteSource, PaletteCommandRow } from "#lib";
import { openDenInbox } from "#state";
import { DEN_PALETTE_INBOX_DESCRIBE, DEN_PALETTE_INBOX_LABEL, DEN_SECTION_LABEL } from "./buddy-copy.ts";

const INBOX_ROW: PaletteCommandRow = {
  id: "buddy:open-inbox",
  label: DEN_PALETTE_INBOX_LABEL,
  describe: DEN_PALETTE_INBOX_DESCRIBE,
  keywords: ["den", "familiar", "buddy", "approval", "waiting", "drafts", "proposals"],
  run: openDenInbox,
};

function useDenPaletteRows(): readonly PaletteCommandRow[] {
  return useSettingsViewerView().buddyHatched ? [INBOX_ROW] : [];
}

export const denPaletteSource: CommandPaletteSource = {
  id: "buddy-den",
  heading: DEN_SECTION_LABEL,
  icon: PawPrint,
  useRows: useDenPaletteRows,
};
