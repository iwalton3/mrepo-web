/**
 * Selected rows (by index) after a list changed, so that they stay on the same items.
 *
 * Kept if every selected row still holds its item, shifted if one run of rows was added or
 * removed (removed rows drop out), otherwise cleared.
 *
 * @param {Set<number>} selected
 * @param {string[]} before - the items' ids before the change
 * @param {string[]} after - and after it
 * @returns {Set<number>}
 */
export function followSelection(selected, before, after) {
    const rows = [...selected];
    if (rows.every(i => before[i] === after[i])) return selected;

    const shorter = Math.min(before.length, after.length);
    const grown = after.length - before.length;
    let start = 0;
    while (start < shorter && before[start] === after[start]) start++;
    let tail = 0;
    while (tail < shorter - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
    if (grown === 0 || start + tail < shorter) return new Set();

    // The run is at `start`: added rows push the rest down, removed ones pull it up
    return new Set(rows
        .filter(i => i < start || i >= start - grown)
        .map(i => i < start ? i : i + grown));
}
