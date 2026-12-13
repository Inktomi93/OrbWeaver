export function getLog(): string { return "log"; }
export const securityEvent = (): string => getLog();
export function nested(): string {
  const getLog = (): string => "nested";
  return getLog();
}
