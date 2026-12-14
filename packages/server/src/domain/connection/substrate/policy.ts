import type { ModelKind, Task } from "@orb/contracts/inference";

export const DIAGNOSTIC_TASK_BY_KIND = { generation: "chat", embedding: "embed", rerank: "rerank" } as const satisfies Record<ModelKind, Task>;
