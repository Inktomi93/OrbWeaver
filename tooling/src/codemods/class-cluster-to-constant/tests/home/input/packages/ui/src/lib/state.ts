// The cluster this file declares keeps its own spelling.
export const STACK = "flex flex-col gap-field";
// A larger constant that spells the smaller one by hand reads it instead, with no import of its own file.
export const PANEL = "relative flex flex-col gap-field p-field";
// A run above the constant that holds it stays: the constant is not yet initialized here.
export const EARLY = "inline-flex gap-row flex-wrap";
export const WRAP_ROW = "gap-row flex-wrap" as const;
