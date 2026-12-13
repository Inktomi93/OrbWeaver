function wrap<T>(value: T): T;
function wrap(value: unknown): unknown;
function wrap(value: unknown): unknown {
  return value;
}

export function moved(): number {
  return wrap(1);
}

export function stays(): string {
  return "kept";
}
