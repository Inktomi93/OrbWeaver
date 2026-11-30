// The cocoon in the Den's web corner. Sealed, it breathes and wiggles once when nudged; hatching, it plays the hatch one
// time and says so; after that it is the husk, held on the hatch row's last frame. Reduced motion holds the sealed
// still, and a hatch goes straight to the husk.

import { usePrefersReducedMotion } from "@orb/ui/lib";
import { PictureButton } from "@orb/ui/picture-button";
import { Sprite } from "@orb/ui/sprite";
import type { ReactElement } from "react";
import { useEffect, useEffectEvent, useState } from "react";
import { DEN_COCOON_NUDGE_NAME } from "../lib/buddy-copy.ts";
import type { DenCocoonStage } from "../lib/den-cocoon.ts";
import { COCOON_HUSK_FRAME, COCOON_PACK, cocoonPlayMs } from "../lib/den-cocoon.ts";

function SealedCocoon(): ReactElement {
  const [wiggling, setWiggling] = useState(false);
  useEffect(() => {
    if (!wiggling) {
      return;
    }
    const timer = setTimeout(() => setWiggling(false), cocoonPlayMs("wiggle"));
    return (): void => clearTimeout(timer);
  }, [wiggling]);
  return (
    <PictureButton aria-label={DEN_COCOON_NUDGE_NAME} onClick={(): void => setWiggling(true)}>
      <Sprite pack={COCOON_PACK} pose={wiggling ? "wiggle" : "idle"} label={null} size="pixel" />
    </PictureButton>
  );
}

function HatchingCocoon({ onPlayed }: { readonly onPlayed: () => void }): ReactElement {
  const reduced = usePrefersReducedMotion();
  // The hatch plays once per mount, whatever the caller's callback identity does meanwhile.
  const played = useEffectEvent(onPlayed);
  useEffect(() => {
    if (reduced) {
      played();
      return;
    }
    const timer = setTimeout(() => played(), cocoonPlayMs("hatch"));
    return (): void => clearTimeout(timer);
  }, [reduced]);
  return <Sprite pack={COCOON_PACK} pose="hatch" label={null} size="pixel" {...(reduced ? { frame: COCOON_HUSK_FRAME } : {})} />;
}

/** The cocoon at its stage; `onPlayed` hears a hatch reach the husk. */
export function DenCocoon({ stage, onPlayed }: { readonly stage: DenCocoonStage; readonly onPlayed?: () => void }): ReactElement {
  if (stage === "sealed") {
    return <SealedCocoon />;
  }
  if (stage === "hatching") {
    return <HatchingCocoon onPlayed={onPlayed ?? ((): void => undefined)} />;
  }
  return <Sprite pack={COCOON_PACK} pose="hatch" label={null} size="pixel" frame={COCOON_HUSK_FRAME} />;
}
