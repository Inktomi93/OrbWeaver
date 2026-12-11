/** Run `run(index)` once for every index in `[0, count)`, at most `concurrency` at a time. A failure rejects the whole run. */
export async function forEachConcurrent(count: number, concurrency: number, run: (index: number) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < count) {
      const index = next;
      next += 1;
      await run(index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, count) }, () => worker()));
}
