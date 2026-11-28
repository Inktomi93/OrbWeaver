// The component name in kebab case. It loads no compiler, so the TypeScript 7.1 graph reads it without the TypeScript 6
// compiler the class rules run on (D357).

/** The name a component takes in an owner label. */
export const kebab = (name: string): string => name.replaceAll(/([a-z0-9])([A-Z])/gu, "$1-$2").toLowerCase();
