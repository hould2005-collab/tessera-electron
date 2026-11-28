/** Quotes text for POSIX sh: every value from the user or a host goes through this. */
export function shq(s: string): string {
  return `'${s.replaceAll("'", `'\\''`)}'`;
}
