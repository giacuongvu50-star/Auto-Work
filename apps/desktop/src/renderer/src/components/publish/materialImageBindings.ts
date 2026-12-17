import { formatZhihuBody, materialSlots } from "@gravity/core";

/** Keep images attached to surviving slots, not to offsets in the surrounding prose. */
export function remapMaterialImages<T>(before: string, after: string, images: readonly T[]): (T | undefined)[] {
  const previous = materialSlots(formatZhihuBody(before)).map(slot => slot.label);
  const next = materialSlots(formatZhihuBody(after)).map(slot => slot.label);
  if (JSON.stringify(previous) === JSON.stringify(next)) return next.map((_, index) => images[index]);
  // Repeated labels become ambiguous if the slot sequence changes: never move an image
  // to a different occurrence just because another slot was inserted or removed.
  return next.map(label => previous.filter(value => value === label).length === 1
    && next.filter(value => value === label).length === 1 ? images[previous.indexOf(label)] : undefined);
}
