export function readMember(target: object, key: PropertyKey): unknown {
  return Reflect.get(target, key);
}
