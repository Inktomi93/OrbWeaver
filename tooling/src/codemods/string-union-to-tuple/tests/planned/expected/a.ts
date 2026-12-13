const KEPT_ENDS = ["leading", "primary", "trailing"] as const;
export type Keeps = (typeof KEPT_ENDS)[number];
const HTTP_METHODS = ["get", "post", "put"] as const;
export type HTTPMethod = (typeof HTTP_METHODS)[number];
const STATUSES = ["ok", "late", "lost"] as const;
export type Status = (typeof STATUSES)[number];

type Pair = "x" | "y";

export const pair: Pair = "x";
