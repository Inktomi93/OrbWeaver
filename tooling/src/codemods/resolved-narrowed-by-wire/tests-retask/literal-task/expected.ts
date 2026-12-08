import { makeResolved, resolvedFor } from "@orb/testkit/node/helpers";

const a = resolvedFor(resolved, "chat");
const b = resolvedFor(fresh.resolved, "summarize");
const c = resolvedFor(resolved, task);
const d = resolvedFor(resolved, resolved.task);
