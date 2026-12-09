// A comment naming speakerNames stays: `rename-in-comments` owns comments.
export function speakerNamesOf(names: readonly string[]): readonly string[] {
  return names;
}

export const longer = { speakerNamesLong: 1, mySpeakerNames: 2 };
export const prose = "the speakerNames of the room";
export const interpolated = `the ${"speaker"}Names`;
export const unrelated = { names: [] };
