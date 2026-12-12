import type { ToggleGroupProps as BaseToggleGroupProps } from "@base-ui/react/toggle-group";
import { ToggleGroup as BaseToggleGroup } from "@base-ui/react/toggle-group";
import type { ReactElement } from "react";
import type { AriaNameSource } from "#lib";
import { toggleGroupVariants } from "./variants.ts";

const TOGGLE_GROUP_SEMANTICS = ["toggle", "radio"] as const;
type ToggleGroupSemantics = (typeof TOGGLE_GROUP_SEMANTICS)[number];

// `orientation` is narrowed OUT: Base UI accepts "vertical" but the variants ship no vertical CSS branch.
interface ToggleGroupPropsBase extends Omit<BaseToggleGroupProps<string>, "orientation" | "className"> {
  /**
   * `radio` makes the group the owning `role="radiogroup"` for cells rendered with
   * `<Toggle semantics="radio">` — a ONE-OF-N segmented strip rather than N independent pressed buttons
   * (side-eye ARIA rec 7). The default `toggle` arm is Base UI's own `role="group"`, unchanged.
   */
  semantics?: ToggleGroupSemantics;
  /** Span the container in equal cells rather than hugging the options (a two-way mode switch in a narrow pane). */
  fill?: boolean;
}

export type ToggleGroupProps = ToggleGroupPropsBase & AriaNameSource;

export function ToggleGroup({
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledby,
  semantics = "toggle",
  fill = false,
  ...rest
}: ToggleGroupProps): ReactElement {
  return (
    <BaseToggleGroup
      data-slot="toggle-group"
      className={toggleGroupVariants({ fill })}
      {...(ariaLabel !== undefined ? { "aria-label": ariaLabel } : {})}
      {...(ariaLabelledby !== undefined ? { "aria-labelledby": ariaLabelledby } : {})}
      {...(semantics === "radio" ? { role: "radiogroup" } : {})}
      {...rest}
    />
  );
}
