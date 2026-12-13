import { castId } from "@orb/kit/ids";

// A line added above the planned call after the plan was keyed.
const kept = castId<UserId>(raw);
const dropped = castId<UserId>(proven);
