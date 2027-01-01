/** The ids without repeats, in the order first seen, and without the nulls. */
export function distinctIds(ids: readonly (string | null)[]): string[] {
  return [...new Set(ids.filter((id): id is string => id !== null))];
}
