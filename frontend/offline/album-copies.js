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
    return `${parts.join('/')}/${name.replace(DISC, '')}`;
}

/**
 * The songs, in their order, without the further copies of an album: of an album that has a song in two
 * folders, only the fullest folder.
 * @param {Function} playable - (song) => whether it can play now; the fullest folder is the one with most of these
 */
export function oneCopy(songs, playable = () => true) {
    const albums = new Map();
    for (const song of songs) {
        if (!song.album) continue;
        const key = JSON.stringify([song.artist || '', song.album]);
        if (!albums.has(key)) albums.set(key, new Map());
        const folders = albums.get(key), folder = copyFolder(song);
        if (!folders.has(folder)) folders.set(folder, []);
        folders.get(folder).push(song);
    }
    const title = (song) => (song.title || fileOf(song).split('/').pop()).trim().toLowerCase();
    const count = (list) => new Set(list.map(title)).size;
    const dropped = new Set();
    for (const folders of albums.values()) {
        const lists = [...folders.values()];
        if (lists.reduce((n, list) => n + count(list), 0) === count(lists.flat())) continue;  // nothing is in two
        // Most titles; then nothing twice in it; then any, but always the same
        const [best] = [...folders].map(([folder, list]) => [folder, count(list.filter(playable)), count(list), list.length])
            .sort((a, b) => b[1] - a[1] || b[2] - a[2] || a[3] - b[3] || (a[0] < b[0] ? -1 : 1))[0];
        for (const [folder, list] of folders) if (folder !== best) list.forEach(s => dropped.add(s));
    }
    return songs.filter(s => !dropped.has(s));
}
