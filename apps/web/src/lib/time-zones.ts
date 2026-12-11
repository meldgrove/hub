/** Every time zone the browser knows, with the person's own one even if it does not. */
export function timeZones(current: string | null): string[] {
  let zones: string[];
  try {
    zones = Intl.supportedValuesOf("timeZone");
  } catch {
    zones = [];
  }
  // Intl lists UTC under no name of its own in some browsers.
  const all = new Set([...zones, "UTC"]);
  if (current) all.add(current);
  return [...all].sort((a, b) => a.localeCompare(b));
}
