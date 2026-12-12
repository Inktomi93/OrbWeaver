// The words a caller reads when a task reaches a wire no backend serves on this host. Zero imports, so a suite reads the
// same copy the dispatcher throws.

export function unwiredWireMessage<const W extends string, const T extends string>(wire: W, task: T): `the "${W}" wire is not wired for the "${T}" task` {
  return `the "${wire}" wire is not wired for the "${task}" task`;
}
