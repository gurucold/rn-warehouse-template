/**
 * The `track_weight` flag of a server answer (WH-605) as a key of its own, present only when the server sent a boolean:
 * a missing flag (older server, old phone copy) is left out, and the weight shows as before.
 *
 * @param key - The key to give the flag, e.g. `track_weight`
 * @param source - The object that holds the flag, or that holds it under `path` (an answer whose shape is not typed)
 * @param path - Keys to walk from `source` to the flag, the last being the flag's own key
 */
export const trackWeightField = <K extends string>(key: K, source: unknown, ...path: string[]): Partial<Record<K, boolean>> => {
  let found: unknown = source;
  for (const step of path) {
    if (typeof found !== 'object' || found === null) return {};
    found = (found as Record<string, unknown>)[step];
  }
  return typeof found === 'boolean' ? ({ [key]: found } as Partial<Record<K, boolean>>) : {};
};
