import { tv } from "#lib";

export const a = tv({
  slots: {
    // A column that centers its items: the stack's display and direction come first, so the stack claims them.
    column: "flex flex-col items-center gap-field",
    // A row whose own classes sit between the cluster's.
    row: "flex shrink-0 items-center gap-field",
    // Two clusters scattered through one text.
    labelled: "flex shrink-0 items-center gap-field text-label leading-label font-medium text-muted-foreground",
    // The last token leaves with the space before it.
    trailing: "relative flex items-center p-field gap-field",
    multiline: `
      flex shrink-0 items-center
      p-field gap-field
    `,
  },
});
