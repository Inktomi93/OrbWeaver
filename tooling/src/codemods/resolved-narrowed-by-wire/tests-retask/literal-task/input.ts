import { makeResolved } from "@orb/testkit/node/helpers";

const a = { ...resolved, task: "chat" };
const b = { ...fresh.resolved, task: "summarize" as const };
const c = { ...resolved, task };
const d = { ...resolved, task: resolved.task };
