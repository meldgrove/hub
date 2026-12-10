/** Shortens text to `max` characters, ending with "…" when cut. */
export function clipText(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`;
}
