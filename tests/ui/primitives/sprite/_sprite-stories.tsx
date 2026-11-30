import { CtIsolation } from "@orb/testkit/browser";
import { Button } from "@orb/ui/button";
import { Sprite } from "@orb/ui/sprite";
import type { ReactElement } from "react";
import { useState } from "react";
import type { SpriteStoryPose } from "./sprite-story-pack.ts";
import { SPRITE_STORY_PACK } from "./sprite-story-pack.ts";

/** The shipped placeholder sheet in one pose, with a button that switches it to a second pose. */
export function SpriteStory({ label, pose, next }: { readonly label: string; readonly pose: SpriteStoryPose; readonly next: SpriteStoryPose }): ReactElement {
  const [shown, setShown] = useState(pose);
  return (
    <CtIsolation subject="Sprite" isolates="A sprite steps its own frames from its pack; it needs no application services.">
      <Sprite pack={SPRITE_STORY_PACK} pose={shown} label={label} size="lg" />
      <Button onClick={(): void => setShown(next)}>{next}</Button>
    </CtIsolation>
  );
}
