export interface CardHeadingProps {
  readonly level: 2 | 3;
  /** Names the card for a screen reader. */
  readonly "aria-label"?: string;
  readonly "aria-labelledby"?: string;
}

interface CardHeadingPropsDraft {
  readonly "aria-label"?: string;
}
