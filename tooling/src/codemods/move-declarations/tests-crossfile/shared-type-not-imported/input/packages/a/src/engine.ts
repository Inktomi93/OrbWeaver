interface Box<T> {
  readonly value: T;
}

function wrap<T>(value: T): Box<T>;
function wrap(value: unknown): Box<unknown>;
function wrap(value: unknown): Box<unknown> {
  return { value };
}

export function moved(): number {
  return wrap(1).value;
}

export function stays(): Box<string> {
  return wrap("a");
}
