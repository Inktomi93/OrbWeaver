export async function load(): Promise<number> {
  const { moved } = await import("./engine.ts");
  return moved;
}
