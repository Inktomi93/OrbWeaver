export interface Box<T> {
  readonly value: T;
}

export function wrap<T>(value: T): Box<T>;
export function wrap(value: unknown): Box<unknown>;
export function wrap(value: unknown): Box<unknown> {
  return { value };
}

export function stays(): Box<string> {
  return wrap("a");
}
