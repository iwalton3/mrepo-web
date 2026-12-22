/**
 * Cover tile styling. The library carries no album art, so a tile's colour and record position
 * are derived from the album (or artist, or title): the same album always looks the same,
 * which makes runs of one album visible in a long queue.
 *
 *   <span class="cover" style="${coverStyle(song)}"></span>     (look: theme.css)
 */
export function coverStyle(song) {
    const key = song ? (song.album || song.artist || song.name || song.title || '') : '';
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) {
        h = Math.imul(h ^ key.charCodeAt(i), 16777619);
    }
    h >>>= 0;
    return `--cover-h: ${h % 360}; --cover-x: ${20 + (h >>> 9) % 61}%; --cover-y: ${25 + (h >>> 17) % 56}%`;
}
