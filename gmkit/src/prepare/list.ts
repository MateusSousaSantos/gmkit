/** Copies of a list with one item changed or taken out. */
export const replace = <T,>(list: T[], i: number, change: (item: T) => T) => list.map((item, j) => (j === i ? change(item) : item));
export const without = <T,>(list: T[], i: number) => list.filter((_, j) => j !== i);
