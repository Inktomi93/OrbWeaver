// Ünïcode before the first edit, so offsets are bytes.
declare const report: { readonly accounting: Readonly<Record<string, number>>; readonly maybe?: { readonly n: number } };
declare const call: (() => number) | undefined;

export function read(): number {
  const planned = report.accounting?.["contrast"] ?? 0;
  const member = report?.accounting;
  const kept = report.maybe?.n;
  const called = call?.();
  const text = "report.accounting?.[x]";
  return planned + (kept ?? 0) + (called ?? 0) + text.length + Object.keys(member).length;
}

export const outside = report.accounting /* the rule named this */?.["glow"];
