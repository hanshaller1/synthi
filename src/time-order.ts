/** Time-ordered event lists that grow while a song is planned (control
 * timelines, effect activity). An offline export inserts tens of thousands
 * of events without pruning, so they must not be re-sorted per insert. */

/** Inserts `item` after every entry at or before its time: the same place a
 * push followed by a stable sort by `at` gives it. `list` is in time order.
 * A time that does not compare (NaN) stays last, as after that sort. */
export function insertByTime<T extends { at: number }>(list: T[], item: T) {
  let low = 0, high = list.length;
  if (item.at === item.at) {
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (list[mid].at <= item.at) low = mid + 1; else high = mid;
    }
  } else low = high;
  if (low === list.length) list.push(item); else list.splice(low, 0, item);
}
