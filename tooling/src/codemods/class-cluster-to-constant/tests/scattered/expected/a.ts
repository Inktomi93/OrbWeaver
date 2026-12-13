import { tv, CAPTION, FIELD_ROW, FIELD_STACK } from "#lib";

export const a = tv({
  slots: {
    // A column that centers its items: the stack's display and direction come first, so the stack claims them.
    column: `${FIELD_STACK} items-center`,
    // A row whose own classes sit between the cluster's.
    row: `${FIELD_ROW} shrink-0`,
    // Two clusters scattered through one text.
    labelled: `${FIELD_ROW} shrink-0 ${CAPTION} font-medium`,
    // The last token leaves with the space before it.
    trailing: `relative ${FIELD_ROW} p-field`,
    multiline: `
      ${FIELD_ROW} shrink-0
      p-field
    `,
  },
});
