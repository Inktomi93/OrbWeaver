import type { GenerationCapability, ToolChoiceForm } from "@orb/contracts/inference";
import { TOOL_CHOICE_FORMS } from "@orb/contracts/inference";

/** The `capability.tools` cell that states each form refused (`false`). Total over {@link TOOL_CHOICE_FORMS}, so a form
 *  added to the tuple fails `tsc` here until it names its cell. */
export const TOOL_CHOICE_CELLS = { required: "requiredChoice", named: "namedChoice", none: "noneChoice" } as const satisfies {
  readonly [Form in ToolChoiceForm]: keyof NonNullable<GenerationCapability["tools"]>;
};

/** The tools cells that state each form `refuses` answers true for refused (`false`). One walk of the forms for every reader
 *  that turns a refusal test into capability cells. */
export function refusedToolCells(refuses: (form: ToolChoiceForm) => boolean): Partial<Record<(typeof TOOL_CHOICE_CELLS)[ToolChoiceForm], false>> {
  return Object.fromEntries(TOOL_CHOICE_FORMS.filter(refuses).map((form) => [TOOL_CHOICE_CELLS[form], false]));
}
