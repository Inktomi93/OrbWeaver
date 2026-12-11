import { CtIsolation } from "@orb/testkit/browser";
import { Container } from "@orb/ui/layout";
import { Slider } from "@orb/ui/slider";
import type { ReactElement } from "react";
import { CROWDED_MARKS, SCALE_MARKS, SCALE_NAME } from "./marks-cases.ts";

/** The scale's thumb at the middle stop, with its value named in the stops' own word. */
export function SliderMarksStory(): ReactElement {
  return (
    <CtIsolation subject="Slider" isolates="Named stops sit under their values, the end stops inside the rail">
      <Slider defaultValue={0} label={SCALE_NAME} marks={SCALE_MARKS} max={100} min={-100} thumbValueText="No effect" />
    </CtIsolation>
  );
}

/** Four stops on a rail of the given width. */
export function CrowdedMarksStory({ width }: { readonly width: number }): ReactElement {
  return (
    <CtIsolation subject="Slider" isolates="An inner stop whose word would touch a neighbour's hides; the end stops always show">
      <Container style={{ inlineSize: width }}>
        <Slider defaultValue={0} label={SCALE_NAME} marks={CROWDED_MARKS} max={100} min={-100} thumbValueText="No effect" />
      </Container>
    </CtIsolation>
  );
}
