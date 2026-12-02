import { toSlug } from "../utils.ts";

/**
 * Stable, unique anchor ids for the product spec groups. Duplicate titles and
 * titles that slug to nothing, such as Khmer titles, get a numeric suffix so
 * the spec rail can target and highlight each section independently.
 */
export function specGroupAnchors(groups: { title: string }[]): string[] {
  const seen = new Map<string, number>();

  return groups.map((group) => {
    const base = toSlug(group.title) || "section";
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? `spec-${base}` : `spec-${base}-${count + 1}`;
  });
}
