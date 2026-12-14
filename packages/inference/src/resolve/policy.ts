import type { ModelKind, ProviderDef, Task } from "@orb/contracts/inference";
import { providerTasks, tasksOfKind } from "@orb/contracts/inference";

/** What ONE connection may serve: its provider's tasks ∩ the tasks of its model's kind. */
export function connectionTasks(provider: ProviderDef, kind: ModelKind): readonly Task[] {
  const ofKind = tasksOfKind(kind);
  return providerTasks(provider).filter((task) => ofKind.includes(task));
}
