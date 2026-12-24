/**
 * Which songs to add when an album is there more than once: the page's half, for the offline and the
 * temporary queue. The server's is one_copy() in backend/music_search.py, and tests/harness/album-copies.json
 * holds the cases for both.
 */

// "CD1", "Disc 2", "01 disc", and the end of "Album (Disc 1)"
const DISC = /(?<![\p{L}\p{N}])(?:(?:cd|dis[ck])[\s_.-]*\d+|\d+[\s_.-]*(?:cd|dis[ck]))(?![\p{L}\p{N}])/iu;

const fileOf = (song) => song.file || song.filepath || '';

/** The folder a song's copy of its album is in. The discs of one set count as one folder. */
function copyFolder(song) {
    const parts = fileOf(song).split('/').slice(0, -1);
    const name = parts.pop() ?? '';
    // "CD1 - Day" is a disc whatever it is called; "Album (Disc 1)" is a disc of "Album ()"
    return parts.join('/') + (name.search(DISC) === 0 ? '' : `/${name.replace(DISC, '')}`);
}

/** What makes two songs one title: no case, accents or punctuation; the file's name for a song without a title */
function titleOf(song) {
    const name = song.title || fileOf(song).split('/').pop();
    return name.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '').toUpperCase().toLowerCase() || name.trim().toLowerCase();
}

/** Whether half of `titles` or more are in `there` */
const halfIn = (titles, there) => [...titles].filter(t => there.has(t)).length * 2 >= titles.size;

/**
 * The songs, in their order, without the further copies of an album. A folder with half of the fullest folder's
 * titles or more is a second copy, and then only the fullest stays. Without one every folder does, except those
 * of which half or more is there already.
 * @param {Function} playable - (song) => whether it can play now; the fullest folder is the one with most of these
 */
export function oneCopy(songs, playable) {
    const albums = new Map();
    for (const song of songs) {
        if (!song.album) continue;
        const key = JSON.stringify([song.artist || '', song.album]);
        if (!albums.has(key)) albums.set(key, new Map());
        const folders = albums.get(key), folder = copyFolder(song);
        if (!folders.has(folder)) folders.set(folder, []);
        folders.get(folder).push(song);
    }
    const dropped = new Set();
    for (const folders of albums.values()) {
        // Most titles; then nothing twice in it; then any, but always the same
        const [best, ...others] = [...folders].map(([folder, list]) => ({ folder, list, titles: new Set(list.map(titleOf)),
            here: new Set(list.filter(playable).map(titleOf)).size }))
            .sort((a, b) => b.here - a.here || b.titles.size - a.titles.size || a.list.length - b.list.length || (a.folder < b.folder ? -1 : 1));
        const second = others.some(f => halfIn(best.titles, f.titles));
        const there = new Set(best.titles);
        for (const { list, titles } of others) {
            if (second || halfIn(titles, there)) list.forEach(s => dropped.add(s));
            else titles.forEach(t => there.add(t));
        }
    }
    return songs.filter(s => !dropped.has(s));
}
