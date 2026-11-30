// The hatch form holds the Den's gate while it finishes. The hatch makes `buddy.status` read hatched, which would swap the
// form for the hatched Den before the form has saved what the user chose the buddy may do. The gate provides this hold; the
// form takes it before it hatches and gives it back once the grants are saved or the user skips them.

import { createContext, useContext } from "react";

export interface HatchHold {
  readonly take: () => void;
  readonly give: () => void;
}

export const HatchHoldContext = createContext<HatchHold | null>(null);

export function useHatchHold(): HatchHold {
  const hold = useContext(HatchHoldContext);
  if (hold === null) {
    throw new Error("The hatch form mounts under the Den's gate, which provides its hold.");
  }
  return hold;
}
