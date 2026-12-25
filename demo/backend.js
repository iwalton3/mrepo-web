/**
 * The server's API for the static demo: what backend/ does with Flask and SQLite, done with arrays in the visitor's
 * browser. One visitor, who is signed in from the start, and a library of some hundred songs that never changes.
 *
 *   const backend = DemoBackend.create({ library, store });
 *   await backend.call('songs_list', [], { limit: 50 })  // the result, or throws with the server's error name and message
 *   await backend.saved()                                // once the visitor's changes are in the store
 *
 * A method answers what its namesake in backend/api/ answers, field by field, oddities included. The answers of the
 * real server are recorded in tests/harness/demo-api-cases.json and compared by tests/demo-backend.test.js; after a
 * change of the server's API, record them again (tests/harness/record-demo-api.js). What differs on purpose is
 * marked "Unlike the server".
 *
 * A classic script without dependencies, for importScripts() in the service worker.
 */
(() => {
'use strict';

const USER = { id: '1', name: 'guest', capabilities: ['user'] };
const STATE_VERSION = 1;
const SAVE_DELAY = 100, SAVE_RETRY = 3000;  // ms

const SONG_FIELDS = ['uuid', 'type', 'category', 'genre', 'artist', 'album', 'title', 'file', 'album_artist', 'track_number',
    'disc_number', 'year', 'duration_seconds', 'seekable', 'replay_gain_track', 'replay_gain_album', 'key', 'bpm'];

// ---- What Python and SQLite do ------------------------------------------------------------------------------------

/** An error that the server has too; any other is a fault of this file */
function fail(name, message = '') {
    throw Object.assign(new Error(message), { name, expected: true });
}
const valueError = (message) => fail('ValueError', message);

/** Python's int() */
function int(value) {
    if (typeof value === 'number' || typeof value === 'boolean') return Math.trunc(value);
    if (typeof value !== 'string') fail('InvalidParameters', "int() argument must be a string, a bytes-like object or a real number, not 'NoneType'");
    if (!/^\s*[+-]?\d+\s*$/.test(value)) valueError(`invalid literal for int() with base 10: '${value}'`);
    return Number(value);
}

/** Texts by code point, where < goes by UTF-16 unit and puts an emoji before a full-width letter */
function compareText(a, b) {
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    const unit = (text) => {
        const code = i < text.length ? text.charCodeAt(i) : -1;
        return code >= 0xE000 ? code - 0x800 : code >= 0xD800 ? code + 0x2000 : code;
    };
    return unit(a) - unit(b);
}

/** SQL's order: nothing, then numbers or texts */
function compare(a, b) {
    if (a === null || b === null) return (a !== null) - (b !== null);
    return typeof a === 'string' ? compareText(a, String(b)) : a - b;
}

const compareRows = (columns, direction = 1) => (a, b) => {
    for (const c of columns) {
        const order = compare(a[c], b[c]) * direction;
        if (order) return order;
    }
    return 0;
};
/** ORDER BY; rows that are equal stay as they come */
const ordered = (rows, columns, direction) => [...rows].sort(compareRows(columns, direction));

const asciiLower = (text) => text.replace(/[A-Z]+/g, (t) => t.toLowerCase());
const byNameNoCase = (a, b) => compareText(asciiLower(a.name), asciiLower(b.name));

/** SQLite's LIKE: % and _ are wildcards, and only A to Z match without regard to case */
function like(pattern) {
    const source = asciiLower(pattern).replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replace(/%+/g, '[^]*').replace(/_/g, '[^]');
    const regex = new RegExp(`^${source}$`, 'u');
    return (text) => regex.test(asciiLower(text));
}

const casefold = (text) => text.toUpperCase().toLowerCase();
const dirname = (path) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const basename = (path) => path.slice(path.lastIndexOf('/') + 1);
const withoutSlash = (path) => path.replace(/\/+$/, '');
const sum = (numbers) => numbers.reduce((a, b) => a + b, 0);
const clamp = (value, low, high) => Math.max(low, Math.min(value, high));
const clone = (value) => JSON.parse(JSON.stringify(value));

function shuffled(items) {
    const list = [...items];
    for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
}
const sample = (items, count) => shuffled(items).slice(0, count);

const ID_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const randomId = () => Array.from({ length: 22 }, () => ID_LETTERS[Math.floor(Math.random() * 64)]).join('');

/** The title, or the file's name without its ending */
const shownTitle = (song) => song.title || basename(song.file).replace(/^(.*[^.].*)\.[^.]*$/s, '$1');

const SHARED_SECONDS = 6 * 3600;  // as in signing.py
/**
 * What the server signs with its secret key. There is nothing to protect here: every visitor has all the songs. It only has
 * to be the same in every browser, so that a link to a song that one visitor copies works for another.
 */
function signature(text) {
    let sig = '', h = 0x811c9dc5;
    while (sig.length < 24) {
        for (const c of `${sig}\0${text}`) h = Math.imul(h ^ c.codePointAt(0), 0x01000193) >>> 0;
        sig += ID_LETTERS[(h ^ (h >>> 15)) & 63];
    }
    return sig;
}
const signSong = (uuid) => signature(`song link\0${uuid}`);

/** One page of rows that are all there; a cursor is an offset written as text */
function page(rows, cursor, limit, total = rows.length) {
    const offset = cursor ? int(cursor) : 0, hasMore = rows.length > offset + limit;
    return { items: rows.slice(offset, offset + limit), nextCursor: hasMore ? String(offset + limit) : null, hasMore, totalCount: total };
}

// ---- Browse's filters ---------------------------------------------------------------------------------------------

const UNKNOWN_NAMES = { artist: '[Unknown Artist]', album: '[Unknown Album]' };
const ALL_NAMES = { category: '[All Categories]', genre: '[All Genres]', artist: '[All Artists]', album: '[All Albums]' };
const isUnknown = (value) => value === null || value === '';

/** Whether a song is among those that a set of Browse filters stands for */
function filterTest(filters) {
    const tests = Object.keys(ALL_NAMES).filter((f) => filters[f] && filters[f] !== ALL_NAMES[f]).map((f) =>
        filters[f] === UNKNOWN_NAMES[f] ? (song) => isUnknown(song[f]) : (song) => song[f] === filters[f]);
    return (song) => tests.every((test) => test(song));
}

/** The names in a column with their number of songs, in order */
function countNames(songs, column) {
    const counts = new Map();
    for (const song of songs) if (!isUnknown(song[column])) counts.set(song[column], (counts.get(song[column]) ?? 0) + 1);
    return ordered([...counts].map(([name, song_count]) => ({ name, song_count })), ['name']);
}
const mostSongsFirst = (rows) => [...rows].sort((a, b) => b.song_count - a.song_count);

/** A page of the rows whose name contains `text`; without the special entries ([All Artists] ...) */
const pageOfNames = (rows, text, cursor, limit) =>
    page(rows.filter((r) => casefold(r.name ?? '').includes(casefold(text.trim()))), cursor, limit);

// ---- The search query language: backend/music_search.py -----------------------------------------------------------

const QUERY_FIELDS = new Map(Object.entries({
    category: 'c category', genre: 'g genre', artist: 'a artist', album: 'l al album', title: 'n title', tag: 't tag',
    playlist: 'in playlist', file: 'p path file', filename: 'f filename', uuid: 'u uuid', year: 'year', bpm: 'bpm',
    duration_seconds: 'duration dur', album_artist: 'aa albumartist album_artist', track_number: 'track track_number',
    disc_number: 'disc disc_number'
}).flatMap(([column, names]) => names.split(' ').map((name) => [name, column])));

const NUMERIC_FIELDS = new Set(['year', 'bpm', 'duration_seconds', 'track_number', 'disc_number']);
const REAL_FIELDS = new Set(['bpm', 'duration_seconds']);

const COMPARISONS = new Map(Object.entries({
    eq: (order) => order === 0, ne: (order) => order !== 0, gt: (order) => order > 0,
    lt: (order) => order < 0, gte: (order) => order >= 0, lte: (order) => order <= 0
}));

const GAP = /(?:\s+(?:-+(?=\s|$))?)*/y;  // between two tokens; a hyphen on its own too
const KEYWORD = /(?:AND|OR|NOT)(?=[\s(])/y;
const MINUS = /(?<=\s)-(?=[^\s-])/y;
const AI_TEXT = /[aA][iI]:(?:"(?:[^"\\]|\\.)*"|.+?)(?=\s+(?:AND|OR|NOT)[\s(]|[+)]|\s-[^\s-]|$)/y;
const FIELD = /([a-zA-Z_]+):(?:([a-zA-Z]+):)?("(?:[^"\\]|\\.)*"|[^\s()]+)/y;
const QUOTED = /"((?:\\[^]|[^"])*)"?/y;
const WORD = /[^\s()]+/y;

const matchAt = (regex, text, pos) => {
    regex.lastIndex = pos;
    return regex.exec(text);
};

/** The end of the parentheses that open at `pos`. One in quotes does not count. */
function closingParen(text, pos) {
    let depth = 0;
    for (; pos < text.length; pos++) {
        if (text[pos] === '"') pos += matchAt(QUOTED, text, pos)[0].length - 1;
        else if (text[pos] === '(') depth++;
        else if (text[pos] === ')' && --depth === 0) break;
    }
    return pos;
}

function tokenAt(text, pos) {
    let m;
    if ('()'.includes(text[pos])) return { type: text[pos], end: pos + 1 };
    if ((m = matchAt(KEYWORD, text, pos))) return { type: m[0], value: m[0], end: pos + m[0].length };
    if (text[pos] === '+') return { type: 'AND', end: pos + 1 };
    if (matchAt(MINUS, text, pos)) return { type: 'NOT', end: pos + 1 };
    if (/^ai\(/i.test(text.slice(pos, pos + 3))) {
        const end = closingParen(text, pos + 2);
        return { type: 'AI', query: text.slice(pos + 3, end), end: Math.min(end + 1, text.length) };
    }
    if ((m = matchAt(AI_TEXT, text, pos))) return { type: 'AI', query: '', end: pos + m[0].length };
    if ((m = matchAt(FIELD, text, pos))) {
        const [all, field, op = 'mt', raw] = m;
        const value = raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1).replaceAll('\\"', '"') : raw;
        return { type: 'FIELD', node: ['field', field.toLowerCase(), op.toLowerCase(), value], end: pos + all.length };
    }
    if ((m = matchAt(QUOTED, text, pos))) return { type: 'VALUE', value: m[1].replace(/\\([^])/g, '$1'), end: pos + m[0].length };
    m = matchAt(WORD, text, pos);
    return { type: 'VALUE', value: m[0], end: pos + m[0].length };
}

function tokensOfQuery(text) {
    const tokens = [];
    for (let pos = 0; (pos += matchAt(GAP, text, pos)[0].length) < text.length; pos = tokens.at(-1).end) tokens.push(tokenAt(text, pos));
    return tokens;
}

/** A query as ['and' | 'or', left, right], ['not', node], ['field', name, op, value], ['text', value] or ['ai'].
 *  Throws where it can not be read. */
function parseQuery(query) {
    const tokens = tokensOfQuery(query.trim());
    if (!tokens.length) return ['text', ''];
    let at = 0;
    const next = () => tokens[at]?.type;
    const startsTerm = () => ['NOT', '(', 'FIELD', 'VALUE', 'AI'].includes(next());

    function either() {
        let left = both();
        while (next() === 'OR') { at++; left = ['or', left, both()]; }
        return left;
    }
    function both() {
        let left = term();
        while (next() === 'AND' || startsTerm()) {
            if (next() === 'AND') at++;
            if (!startsTerm()) break;
            left = ['and', left, term()];
        }
        return left;
    }
    function term() {
        if (next() !== 'NOT') return atom();
        at++;
        return ['not', atom()];
    }
    function atom() {
        const token = tokens[at++];
        if (token?.type === '(') {
            const inside = either();
            if (tokens[at++]?.type !== ')') throw new Error('A parenthesis is not closed');
            return inside;
        }
        if (token?.type === 'AI') { parseQuery(token.query); return ['ai']; }
        if (token?.type === 'FIELD') return token.node;
        // "AND ONE": a keyword that joins nothing is a word
        if (token?.type === 'VALUE' || ['AND', 'OR'].includes(token?.value)) return ['text', token.value];
        throw new Error('Something is missing');
    }
    return either();
}

function numberOf(written) {
    const text = written.normalize('NFKC');  // Python reads full-width digits
    if (!/^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*$/i.test(text)) throw new Error(`No number: ${text}`);
    return Number(text);
}

/** A value as SQLite writes it: a REAL column has 120.0 */
const textOf = (field, value) =>
    REAL_FIELDS.has(field) && Number.isInteger(value) ? value.toFixed(1) : typeof value === 'number' ? String(Number(value.toPrecision(15))) : value;

/** `mine` knows the visitor's part: the songs with a tag, and those in playlists whose name fits */
function fieldTest(name, op, value, mine) {
    const field = QUERY_FIELDS.get(name), contains = op === 'mt' || op === 'nm';
    if (!field || !(contains || COMPARISONS.has(op))) throw new Error(`Unknown: ${name}:${op}`);

    if (field === 'tag') {
        const uuids = mine.tagged(value);
        return (song) => uuids.has(song.uuid);
    }
    if (field === 'playlist') {
        const uuids = mine.inPlaylists(contains ? like(`%${value}%`) : (n) => asciiLower(n) === asciiLower(value));
        return (song) => uuids.has(song.uuid);
    }
    if (value === UNKNOWN_NAMES[field] && (op === 'eq' || op === 'ne')) return (song) => isUnknown(song[field]) === (op === 'eq');

    // Not the file's name but, as on the server, the path without as many characters as it has slashes
    const read = field === 'filename' ? (song) => [...song.file].slice(song.file.split('/').length - 1).join('') : (song) => song[field];
    if (contains) {
        const fits = like(`%${value}%`);
        return (song) => read(song) !== null && fits(textOf(field, read(song))) === (op === 'mt');
    }
    const noCase = !NUMERIC_FIELDS.has(field) && (field === 'filename' || op === 'eq' || op === 'ne');
    const fold = noCase ? asciiLower : (v) => v;
    const wanted = NUMERIC_FIELDS.has(field) ? numberOf(value) : fold(value);
    return (song) => read(song) !== null && COMPARISONS.get(op)(compare(fold(read(song)), wanted));
}

const TEXT_FIELDS = ['title', 'artist', 'album', 'category', 'genre'];

/** The test for a song that a parsed query stands for. AI parts let every song through, as on a server without AI. */
function compileQuery([kind, ...parts], mine) {
    if (kind === 'field') return fieldTest(...parts, mine);
    if (kind === 'ai' || (kind === 'text' && !parts[0])) return () => true;
    if (kind === 'text') {
        const fits = like(`%${parts[0]}%`);
        return (song) => TEXT_FIELDS.some((f) => song[f] !== null && fits(song[f]));
    }
    const [left, right] = parts.map((part) => compileQuery(part, mine));
    if (kind === 'not') return (song) => !left(song);
    return kind === 'and' ? (song) => left(song) && right(song) : (song) => left(song) || right(song);
}

// ---- Words: the full-text index, and copies of one album ----------------------------------------------------------

/** No case, no accents */
const fold = (text) => casefold((text ?? '').normalize('NFKD').replace(/\p{M}/gu, ''));
const wordsOf = (text) => (text ?? '').match(/[\p{L}\p{N}]+/gu) ?? [];
/** As FTS5 has them: Latin accents go, a Japanese voicing mark stays */
const indexWords = (text) => wordsOf((text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase());

const INDEX_COLUMNS = ['uuid', 'title', 'artist', 'album', 'album_artist', 'genre', 'category', 'file'];

/** What the server has SQLite's FTS5 for */
function fullTextIndex(songs) {
    const rows = songs.map((song) => {
        const words = Object.fromEntries(INDEX_COLUMNS.map((c) => [c, indexWords(song[c])]));
        return { song, words, length: sum(INDEX_COLUMNS.map((c) => words[c].length)) };
    });
    const averageLength = sum(rows.map((r) => r.length)) / rows.length;

    /**
     * The songs with every one of `words` in one of the columns that have a weight, as { song, rank }, best rank
     * first: FTS5's bm25(). The words are beginnings of words, or only the last one is.
     */
    return function search(words, weights, onlyLastIsBeginning = false) {
        const columns = Object.entries(weights);
        const terms = words.map((word, i) => {
            const [wanted = ''] = indexWords(word);
            return onlyLastIsBeginning && i < words.length - 1 ? (w) => w === wanted : (w) => w.startsWith(wanted);
        });
        const hits = rows.map((row) => terms.map((fits) => sum(columns.map(([c, weight]) => weight * row.words[c].filter(fits).length))));
        const rarity = terms.map((_, t) => {
            const n = hits.filter((h) => h[t] > 0).length, idf = Math.log((rows.length - n + 0.5) / (n + 0.5));
            return idf > 0 ? idf : 1e-6;
        });
        const score = (h, length) => sum(h.map((n, t) => rarity[t] * (n * 2.2 / (n + 1.2 * (0.25 + 0.75 * length / averageLength)))));
        return rows.flatMap((row, i) => hits[i].every((n) => n > 0) ? [{ song: row.song, rank: -score(hits[i], row.length) }] : [])
            .sort((a, b) => a.rank - b.rank);
    };
}

// "CD1", "Disc 2", "01 disc", and the end of "Album (Disc 1)"
const DISC = /(?<![\p{L}\p{N}])(?:(?:cd|dis[ck])[\s_.-]*\d+|\d+[\s_.-]*(?:cd|dis[ck]))(?![\p{L}\p{N}])/iu;

/** The folder a song's copy of its album is in. The discs of one set count as one folder. */
function copyFolder(file) {
    const folder = dirname(file), name = basename(folder), parent = dirname(folder);
    return name.search(DISC) === 0 ? parent : `${parent}/${name.replace(DISC, '')}`;
}

/** Of the songs of one album: those to add, and how many copies of it there are (album_copies() in music_search.py) */
function albumCopies(songs) {
    const folders = new Map();
    for (const song of songs) {
        const folder = copyFolder(song.file), name = song.title || basename(song.file);
        if (!folders.has(folder)) folders.set(folder, []);
        folders.get(folder).push(wordsOf(fold(name)).join('') || casefold(name.trim()));
    }
    const distinct = (folder) => new Set(folders.get(folder));
    const ranked = [...folders.keys()].sort((a, b) =>
        distinct(b).size - distinct(a).size || folders.get(a).length - folders.get(b).length || compareText(a, b));
    const best = distinct(ranked[0]), halfIn = (titles, there) => [...titles].filter((t) => there.has(t)).length * 2 >= titles.size;
    const copies = ranked.filter((f) => halfIn(best, distinct(f))).length;
    const kept = new Set([ranked[0]]), there = new Set(best);
    if (copies === 1) {
        for (const folder of ranked.slice(1)) {
            if (halfIn(distinct(folder), there)) continue;
            kept.add(folder);
            distinct(folder).forEach((title) => there.add(title));
        }
    }
    return { kept: songs.filter((s) => kept.has(copyFolder(s.file))), copies };
}

/** Songs sorted by artist and album, without the further copies of an album */
function oneCopy(songs) {
    const albums = new Map();
    for (const song of songs) {
        const key = JSON.stringify([song.artist, song.album]);
        if (!albums.has(key)) albums.set(key, []);
        albums.get(key).push(song);
    }
    return [...albums.values()].flatMap((album) => album[0].album ? albumCopies(album).kept : album);
}

// ---- The instant search: backend/instant_search.py ----------------------------------------------------------------

function instantSearch(songs, search, text, limit) {
    const words = wordsOf(text), folded = wordsOf(fold(text)), phrase = folded.join(' ');

    /** 0 is the best: how the words stand in `name`; 9: not all of them are in it */
    function closeness(name) {
        const have = wordsOf(fold(name)), joined = have.join(' ');
        if (joined === phrase) return 0;
        if (joined.startsWith(phrase + ' ')) return 2;
        if (joined.startsWith(phrase)) return 3;
        if ([...have].sort().join(' ') === [...folded].sort().join(' ')) return 1;
        if (folded.every((w) => have.includes(w))) return 4;
        return folded.every((w) => have.some((h) => h.startsWith(w))) ? 5 : 9;
    }
    const matching = (...columns) => search(words, Object.fromEntries(columns.map((c) => [c, 1]))).map((r) => r.song);
    const closest = (rows, order) => rows.sort((a, b) => a.close - b.close || order(a, b)).slice(0, limit + 1).map(({ close, ...row }) => row);

    const artists = () => closest(countNames(matching('artist'), 'artist').map((r) => ({ ...r, close: closeness(r.name) })),
        (a, b) => b.song_count - a.song_count);

    function albums() {
        const found = new Map();
        for (const { album, artist } of matching('album', 'artist', 'album_artist').filter((s) => !isUnknown(s.album))) {
            const key = JSON.stringify([album, artist]);
            // The albums of an artist with that very name count as much as an album with it. 6: some words in each
            if (!found.has(key)) found.set(key, { name: album, artist, n: 0, close: Math.min(closeness(album), closeness(artist), 6) });
            found.get(key).n++;
        }
        const order = (a, b) => b.n - a.n || compareText(a.name, b.name) || compareText(a.artist ?? '', b.artist ?? '');
        return closest([...found.values()], order).map(({ name, artist }) => {
            const { kept, copies } = albumCopies(songs.filter((s) => s.album === name && s.artist === artist));
            return { name, artist, song_count: kept.length, copies };
        });
    }


    function titles() {
        const ranked = search(words, { title: 10, artist: 5, album: 3 }).map((r) => r.song);
        // Without a title the file's name counts as one; the index has it only with its whole path
        const untitled = matching('file', 'artist', 'album').filter((s) => !s.title
            && closeness([shownTitle(s), s.artist ?? '', s.album ?? ''].join(' ')) !== 9)
            .map((song) => ({ song, close: closeness(shownTitle(song)), length: [...shownTitle(song)].length }))
            .sort((a, b) => a.close - b.close || a.length - b.length || songs.indexOf(a.song) - songs.indexOf(b.song)).map((r) => r.song);

        const found = new Map(), places = new Map();
        for (const song of new Set([...ranked, ...untitled])) {
            const { uuid, title, artist, album, category, genre, file, duration_seconds, seekable } = song;
            let key = uuid;
            if (artist || album) {
                // Two songs of one folder are no copies: the second "Untitled" here is a copy of the second one there
                key = JSON.stringify([fold(shownTitle(song)), fold(artist), fold(album)]);
                const place = JSON.stringify([key, copyFolder(file)]);
                if (!places.has(place)) places.set(place, []);
                const files = places.get(place);
                if (!files.includes(file)) files.push(file);
                key += files.indexOf(file);
            }
            if (found.has(key)) found.get(key).copies++;
            else found.set(key, { uuid, title, artist, album, category, genre, file, duration_seconds, seekable, copies: 1, close: closeness(shownTitle(song)) });
        }
        return closest([...found.values()], () => 0);
    }

    function folders() {
        const above = (path) => withoutSlash(dirname(path)), close = new Map(), counts = new Map();
        function folderCloseness(path) {
            const own = closeness(basename(path));
            if (own !== 9) return own;
            // Some words may be in the folders above, but the folder itself has to have one
            const inside = wordsOf(fold(basename(path)));
            return folded.some((w) => inside.some((h) => h.startsWith(w))) && closeness(path) !== 9 ? 8 : 9;
        }
        for (const song of matching('file')) {
            for (let path = above(song.file); path; path = dirname(path)) {
                if (!close.has(path)) close.set(path, folderCloseness(path));
                if (close.get(path) !== 9) counts.set(path, (counts.get(path) ?? 0) + 1);
            }
        }
        const insideABetterOne = (path) => {
            for (let up = dirname(path); up; up = dirname(up)) if (close.get(up) <= close.get(path)) return true;
            return false;
        };
        const best = [...counts.keys()].filter((p) => !insideABetterOne(p)).map((path) => ({ path, name: basename(path), close: close.get(path) }));
        return closest(best, (a, b) => counts.get(b.path) - counts.get(a.path) || compareText(a.path, b.path))
            .map((folder) => ({ ...folder, song_count: songs.filter((s) => s.file.startsWith(folder.path + '/')).length }));
    }

    const result = {};
    for (const [name, find] of Object.entries({ artists, albums, songs: titles, folders })) {
        const found = words.length ? find() : [];
        result[name] = found.slice(0, limit);
        result[`${name}HasMore`] = found.length > limit;
    }
    return result;
}

// ---- What the visitor changes -------------------------------------------------------------------------------------

const DEFAULT_PLAYBACK = { queue_index: 0, sca_enabled: 0, play_mode: 'sequential', volume: 1, active_device_id: null, active_device_seq: 0 };
const DEFAULT_PREFERENCES = {
    volume: 1, shuffle: false, repeat_mode: 'none', radio_eopp: true, dark_mode: false, replay_gain_mode: 'off', replay_gain_preamp: 0,
    replay_gain_fallback: -6, radio_algorithm: 'sca', ai_search_max: 2000, ai_search_diversity: 0.3, ai_radio_queue_diversity: 0.3
};

const emptyState = () => ({
    version: STATE_VERSION,
    lastId: { playlists: 0, history: 0, tags: 0 },
    queue: [],               // uuids
    playback: null,          // DEFAULT_PLAYBACK from the first change on, as the server's table has no row before
    deviceSeqs: {},
    playlists: [],           // { id, name, ..., songs: [{ uuid, position }] }, the songs in order of their positions
    history: [],
    preferences: null,
    aiRadio: null,
    eqPresets: [],           // `bands` as JSON
    tags: [],
    songTags: [],            // { tag, uuid }
    pool: [], seeds: [], rolling: false,  // the radio: songs to choose from, and in rolling seed mode what they began with
    radioSessions: [],
    pendingOps: [],
    committed: {}            // op ids and sessions that were made, with their results
});

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The state from what was saved: by another version perhaps, or with other songs. What does not fit is left out. */
function restoreState(saved, isSong) {
    const state = emptyState();
    if (!isObject(saved)) return state;

    const rows = (name, types) => (Array.isArray(saved[name]) ? saved[name] : [])
        .filter((row) => isObject(row) && Object.entries(types).every(([key, type]) => typeof row[key] === type));
    const uuids = (list) => (Array.isArray(list) ? list : []).filter(isSong);
    /** `defaults` with the values of `given` that are of the same type */
    const fitted = (defaults, given) => isObject(given) ? Object.fromEntries(Object.entries(defaults).map(([key, usual]) => {
        const value = given[key], fits = usual === null || typeof value === typeof usual || (typeof usual === 'boolean' && typeof value === 'number');
        return [key, value !== undefined && fits ? value : usual];
    })) : null;

    state.queue = uuids(saved.queue);
    state.playback = fitted(DEFAULT_PLAYBACK, saved.playback);
    if (state.playback && Array.isArray(saved.queue)) state.playback.queue_index = uuids(saved.queue.slice(0, state.playback.queue_index)).length;
    for (const [device, seq] of Object.entries(saved.deviceSeqs ?? {})) if (typeof seq === 'number') state.deviceSeqs[device] = seq;
    state.playlists = rows('playlists', { id: 'number', name: 'string' }).map((p) => ({
        description: null, is_public: 0, share_token: null, created_at: null, updated_at: null, ...p,
        songs: (Array.isArray(p.songs) ? p.songs : []).filter((s) => isObject(s) && isSong(s.uuid) && Number.isInteger(s.position))
    }));
    state.history = rows('history', { id: 'number', song_uuid: 'string', played_at: 'string' }).filter((h) => isSong(h.song_uuid))
        .map((h) => ({ play_duration_seconds: 0, skipped: 0, source: null, ...h }));
    state.preferences = fitted(DEFAULT_PREFERENCES, saved.preferences);
    state.aiRadio = typeof saved.aiRadio === 'number' ? saved.aiRadio : null;
    state.eqPresets = rows('eqPresets', { uuid: 'string', name: 'string', bands: 'string' });
    state.tags = rows('tags', { id: 'number', name: 'string' }).map((t) => ({ color: null, ...t }));
    state.songTags = rows('songTags', { tag: 'number', uuid: 'string' }).filter((t) => isSong(t.uuid) && state.tags.some((tag) => tag.id === t.tag));
    state.pool = uuids(saved.pool);
    state.seeds = uuids(saved.seeds);
    state.rolling = saved.rolling === true;
    state.radioSessions = rows('radioSessions', { id: 'string', seed: 'string' }).filter((s) => isSong(s.seed)).map((s) => ({ ...s, queue: uuids(s.queue) }));
    state.pendingOps = rows('pendingOps', { session_id: 'string', seq: 'number', op_type: 'string', payload: 'string', created_at: 'string' });
    for (const [id, made] of Object.entries(saved.committed ?? {})) if (isObject(made?.result)) state.committed[id] = made;
    for (const name of Object.keys(state.lastId)) state.lastId[name] = Math.max(0, Number(saved.lastId?.[name]) || 0, ...state[name].map((row) => row.id));
    return state;
}

const SORT_COLUMNS = {
    title: ['title'], artist: ['artist', 'album', 'disc_number', 'track_number'], album: ['album', 'disc_number', 'track_number'],
    year: ['year'], duration: ['duration_seconds']
};

const NOT_ALLOWED = new Set(['users_list', 'users_create', 'users_update', 'users_delete', 'rebuild_search_index', 'admin_start_scan',
    'admin_scan_status', 'admin_cancel_scan', 'admin_relocate_paths', 'admin_find_missing', 'admin_remove_missing', 'admin_get_stats',
    'admin_get_config', 'admin_ai_status', 'admin_ai_start_analysis', 'admin_ai_cancel_analysis', 'admin_ai_clear_embeddings']);

/** The parameters of a call, or the error that Python has for a call with others */
function bind(method, required, defaults, given) {
    const names = Object.keys(given).filter((name) => given[name] !== undefined);
    const unknown = names.find((name) => !required.includes(name) && !Object.hasOwn(defaults, name));
    if (unknown) fail('InvalidParameters', `${method}() got an unexpected keyword argument '${unknown}'`);
    const missing = required.filter((name) => !names.includes(name)).map((name) => `'${name}'`);
    if (missing.length) {
        const list = missing.length < 3 ? missing.join(' and ') : `${missing.slice(0, -1).join(', ')}, and ${missing.at(-1)}`;
        fail('InvalidParameters', `${method}() missing ${missing.length} required positional argument${missing.length > 1 ? 's' : ''}: ${list}`);
    }
    return { ...defaults, ...Object.fromEntries(names.map((name) => [name, given[name]])) };
}

// ---- The API ------------------------------------------------------------------------------------------------------

/**
 * @param {Object[]} library - rows of the songs table
 * @param {{load: function(): Promise<Object|null>, save: function(Object): Promise<void>}} store - for the visitor's changes
 * @param {function(): number} [now] - the time in ms, for the tests
 */
function create({ library, store, now = Date.now }) {
    const songs = library.map((row) => Object.fromEntries(SONG_FIELDS.map((f) => [f, row[f] ?? null])));
    for (const song of songs) song.seekable = Number(song.seekable ?? 1);
    const byUuid = new Map(songs.map((song) => [song.uuid, song])), songsByUuid = ordered(songs, ['uuid']);
    const isSong = (uuid) => byUuid.has(uuid);
    const search = fullTextIndex(songs);
    let state = emptyState();

    /** The songs of a list of uuids, each once and by uuid, as SQL's IN gives them */
    const songsIn = (uuids) => { const wanted = new Set(uuids); return songsByUuid.filter((song) => wanted.has(song.uuid)); };

    const inFolder = (path) => { const start = withoutSlash(path) + '/'; return ordered(songs.filter((s) => s.file.startsWith(start)), ['file']); };

    // Two ways to write a time: SQLite's CURRENT_TIMESTAMP, and Python's
    const timeText = (ms) => new Date(ms).toISOString().replace('T', ' ');
    const stamp = () => timeText(now()).slice(0, 19), preciseStamp = () => timeText(now()).replace('Z', '000');

    const newId = (table) => ++state.lastId[table];

    // ---- Search

    const mine = {
        tagged: (name) => new Set(state.songTags.filter((t) => state.tags.some((tag) => tag.id === t.tag && tag.name === name)).map((t) => t.uuid)),
        inPlaylists: (fits) => new Set(state.playlists.filter((p) => fits(p.name)).flatMap((p) => p.songs.map((s) => s.uuid)))
    };

    /** The songs for a query, by uuid. A text that can not be read as a query finds its words; without a word, nothing. */
    function songsFor(query) {
        let test;
        try {
            test = compileQuery(parseQuery(query), mine);
        } catch {
            const words = wordsOf(query), found = new Set(words.length ? allWords(words).map((r) => r.song) : []);
            test = (song) => found.has(song);
        }
        return songsByUuid.filter(test);
    }
    const allWords = (words) => search(words, { uuid: 10, title: 5, artist: 3, album: 1, album_artist: 1, genre: 1, category: 1, file: 1 }, true);

    // ---- Queue. A position is a row number, from 0

    /** The playback state, to be changed. Every change of the queue makes it, as _close_gaps() does on the server. */
    const playback = () => state.playback ??= { ...DEFAULT_PLAYBACK };

    function playbackAnswer() {
        const { queue_index, active_device_id, active_device_seq, play_mode, sca_enabled, volume } = state.playback ?? DEFAULT_PLAYBACK;
        return {
            queueIndex: clamp(queue_index, 0, Math.max(0, state.queue.length - 1)), activeDeviceId: active_device_id,
            activeDeviceSeq: active_device_seq, playMode: play_mode, scaEnabled: !!sca_enabled, volume
        };
    }

    /** What every change of the queue answers: the order, the playback state, and in full only the songs it brought in */
    const changed = (broughtIn = []) => ({ order: [...state.queue], rows: songsIn(broughtIn), queueLength: state.queue.length, ...playbackAnswer() });

    function addToQueue(wanted, position = null, replace = false) {
        if (replace && position !== null) valueError('replace takes no position');
        const uuids = (wanted ?? []).filter(isSong);
        if (uuids.length) {
            if (replace) { state.queue = []; playback().queue_index = 0; }
            const at = position === null ? state.queue.length : clamp(int(position), 0, state.queue.length);
            // The song that is playing stays the current one
            if (at < state.queue.length && playback().queue_index >= at) playback().queue_index += uuids.length;
            playback();
            state.queue.splice(at, 0, ...uuids);
        }
        return { added: uuids.length, queueLength: state.queue.length };
    }
    function addAnswer(uuids, position, replace) {
        const { added } = addToQueue(uuids, position, replace);
        return { ...changed(uuids ?? []), added };
    }

    /**
     * The rows that a client means with { position, uuid }, in the queue as it is now: that row if it still has the
     * song, else the nearest one that has it, else none. Without a uuid the row itself, if it is there.
     */
    function findRows(items) {
        const found = [], taken = new Set();
        for (const { position = null, uuid = null } of items) {
            const free = (row) => row in state.queue && !taken.has(row);
            let row;
            if (uuid === null || (state.queue[position] === uuid && free(position))) row = position;
            else {
                const distance = (r) => Math.abs(r - (position ?? 0));
                row = state.queue.flatMap((u, r) => u === uuid && free(r) ? [r] : []).reduce((a, b) => a === null || distance(b) < distance(a) ? b : a, null);
            }
            if (row === null || !free(row)) continue;
            taken.add(row);
            found.push(row);
        }
        return { found, skipped: items.length - found.length };
    }

    function removeFromQueue(positions, items) {
        const { found, skipped } = findRows(items?.length ? items : (positions ?? []).map((position) => ({ position })));
        const player = playback(), removed = new Set(found);
        if (removed.size) {
            state.queue = state.queue.filter((_, row) => !removed.has(row));
            const index = player.queue_index - found.filter((row) => row < player.queue_index).length;
            player.queue_index = Math.max(0, Math.min(index, state.queue.length - 1));
        }
        return { removed: removed.size, skippedItems: skipped, queueLength: state.queue.length };
    }

    function clearQueue() {
        const cleared = state.queue.length;
        state.queue = [];
        playback().queue_index = 0;
        return { cleared };
    }

    /** Puts the queue in the order of `rows`, the row numbers so far. The current song stays the current one. */
    function arrangeQueue(rows) {
        state.queue = rows.map((row) => state.queue[row]);
        const index = rows.indexOf(playback().queue_index);
        if (index >= 0) playback().queue_index = index;
    }
    function moveRows(rows) {
        arrangeQueue(rows);
        playback().queue_index = clamp(playback().queue_index, 0, rows.length - 1);
    }

    function moveInQueue(from, to) {
        if (!(from in state.queue)) valueError('Invalid from_pos');
        if (!(to in state.queue)) valueError('Invalid to_pos');
        const rows = [...state.queue.keys()];
        rows.splice(to, 0, ...rows.splice(from, 1));
        moveRows(rows);
        return { success: true };
    }

    function moveManyInQueue(fromPositions, toPosition) {
        const target = int(toPosition), length = state.queue.length;
        const moved = [...new Set((fromPositions ?? []).map(int))].filter((p) => p >= 0 && p < length).sort((a, b) => a - b);
        playback();
        if (!moved.length) return { success: true, moved: 0 };
        const rows = [...state.queue.keys()].filter((row) => !moved.includes(row));
        rows.splice(clamp(target - moved.filter((p) => p < target).length, 0, rows.length), 0, ...moved);
        moveRows(rows);
        return { success: true, moved: moved.length };
    }

    /** The order that a sort made offline left. Rows that it does not name go to the end. For the sync only. */
    function orderQueue(uuids) {
        if (uuids?.length) {
            const left = [...state.queue.keys()], rows = [];
            for (const uuid of uuids) {
                const i = left.findIndex((row) => state.queue[row] === uuid);
                if (i >= 0) rows.push(...left.splice(i, 1));
            }
            arrangeQueue([...rows, ...left]);
        }
        return { success: true };
    }

    function setQueueIndex(index, device = null, seq = null, uuid = null) {
        const counts = device !== null && seq !== null;
        if (counts && seq <= (state.deviceSeqs[device] ?? 0)) return { success: true, skipped: true, reason: 'stale_seq' };
        const player = playback();
        player.queue_index = uuid === null ? index : findRows([{ position: index, uuid }]).found[0] ?? player.queue_index;
        if (counts) {
            state.deviceSeqs[device] = seq;
            Object.assign(player, { active_device_id: device, active_device_seq: seq });
        }
        return { success: true, skipped: false };
    }

    /** Rows with a `uuid`, sorted by a column of their songs; those of songs that are not in the library go */
    function sortedBySong(rows, sortBy, order) {
        const known = rows.filter((row) => isSong(row.uuid));
        if (sortBy === 'random') return shuffled(known);
        const columns = Object.hasOwn(SORT_COLUMNS, sortBy) ? SORT_COLUMNS[sortBy] : SORT_COLUMNS.artist;
        const bySong = compareRows(columns, order.toLowerCase() === 'desc' ? -1 : 1);
        return known.sort((a, b) => bySong(byUuid.get(a.uuid), byUuid.get(b.uuid)));
    }

    function sortQueue(sortBy, order) {
        const index = playback().queue_index, current = state.queue[index];
        const nth = state.queue.slice(0, index).filter((uuid) => uuid === current).length;
        state.queue = sortedBySong(state.queue.map((uuid) => ({ uuid })), sortBy, order).map((row) => row.uuid);
        // The song may be there twice: its first copy stays the first one
        const newIndex = current === undefined ? 0 : state.queue.flatMap((uuid, row) => uuid === current ? [row] : [])[nth];
        playback().queue_index = newIndex;
        return { success: true, newIndex, ...changed() };
    }

    // ---- Links: what somebody without an account gets

    /** A song with its signature and without the path of its file */
    const forVisitor = ({ file, ...song }, sig) => ({ ...song, title: shownTitle({ ...song, file }), sig });
    const signShared = (uuid) => { const end = Math.floor(now() / 1000) + SHARED_SECONDS; return `${end}.${signature(`shared song\0${end}\0${uuid}`)}`; };

    // ---- Playlists

    const findPlaylist = (id) => state.playlists.find((p) => p.id === Number(id)) ?? valueError('Playlist not found');
    const ownPlaylist = (id) => state.playlists.find((p) => p.id === Number(id)) ?? valueError('Playlist not found or access denied');
    const sharedPlaylist = (token) => state.playlists.find((p) => token && p.share_token === token) ?? valueError('Playlist not found');

    function newPlaylist(name, description, isPublic, uuids = []) {
        const playlist = {
            id: newId('playlists'), name, description, is_public: isPublic ? 1 : 0, share_token: null, created_at: stamp(), updated_at: stamp(),
            songs: uuids.map((uuid, position) => ({ uuid, position }))
        };
        state.playlists.push(playlist);
        return playlist;
    }
    const setPlaylistSongs = (playlist, rows) => Object.assign(playlist, { songs: rows, updated_at: preciseStamp() });
    const numbered = (rows) => rows.map(({ uuid }, position) => ({ uuid, position }));

    const named = (name) => name?.trim() || valueError('Playlist name is required');
    function createPlaylist(name, description, isPublic) {
        const { id, name: given } = newPlaylist(named(name), description, isPublic);
        return { id, name: given };
    }
    function deletePlaylist(id) {
        const playlist = ownPlaylist(id);
        state.playlists = state.playlists.filter((p) => p !== playlist);
        return { success: true };
    }

    function pageOfPlaylist(playlist, cursor, offset, limit) {
        const start = cursor || (offset ? String(int(offset)) : 0);
        const rows = playlist.songs.filter((s) => isSong(s.uuid)).map((s) => ({ ...byUuid.get(s.uuid), position: s.position }));
        return { ...page(rows, start, Math.min(int(limit), 500), playlist.songs.length), offset: int(start) };
    }

    /** At the end. The first song of an empty playlist gets the position 1. */
    function addToPlaylist(id, uuids) {
        const playlist = ownPlaylist(id), next = (playlist.songs.at(-1)?.position || 0) + 1;
        if (uuids.includes(null)) fail('InternalError', 'NOT NULL constraint failed: playlist_songs.song_uuid');
        setPlaylistSongs(playlist, [...playlist.songs, ...uuids.map((uuid, i) => ({ uuid, position: next + i }))]);
        return next;
    }
    const listOfSongs = (uuids) => Array.isArray(uuids) ? uuids : valueError('song_uuids must be a list');
    function addManyToPlaylist(id, uuids) {
        if (!uuids?.length) return { success: true, added: 0, skipped: 0 };
        addToPlaylist(id, listOfSongs(uuids));
        return { success: true, added: uuids.length, skipped: 0 };
    }

    /** With `index`, the row the user meant, one copy goes; without, all of them */
    function removeFromPlaylist(id, uuid, index = null) {
        const playlist = ownPlaylist(id), { songs: rows } = playlist;
        if (index === null) setPlaylistSongs(playlist, rows.filter((s) => s.uuid !== uuid));
        else {
            const row = rows[int(index)]?.uuid === uuid ? int(index) : rows.findIndex((s) => s.uuid === uuid);
            setPlaylistSongs(playlist, row < 0 ? rows : numbered(rows.filter((_, i) => i !== row)));
        }
        return { success: true };
    }
    function removeManyFromPlaylist(id, uuids, indices = null) {
        if (!uuids?.length) return { success: true, removed: 0 };
        listOfSongs(uuids);
        const playlist = ownPlaylist(id), { songs: rows } = playlist;
        const gone = new Set(indices ? indices.map((i) => rows.at(i)) : rows.filter((s) => uuids.includes(s.uuid)));
        const left = rows.filter((s) => !gone.has(s)), removed = rows.length - left.length;
        setPlaylistSongs(playlist, indices && removed ? numbered(left) : left);
        return { success: true, removed };
    }

    function reorderPlaylist(id, positions) {
        const playlist = ownPlaylist(id);
        if (!Array.isArray(positions) || !positions.length) return { success: true };
        const wanted = positions.filter((p) => (p.uuid ?? null) !== null && (p.position ?? null) !== null).map(({ uuid, position }) => ({ uuid, position }));
        const target = new Map(wanted.map((p) => [p.uuid, p.position]));
        let rows;
        // A song that is there twice can only be placed by the whole list
        if (target.size < wanted.length) rows = wanted.length === playlist.songs.length ? wanted : playlist.songs;
        else rows = playlist.songs.map((s) => ({ uuid: s.uuid, position: target.get(s.uuid) ?? s.position }));
        if (new Set(rows.map((s) => s.position)).size < rows.length) {
            fail('InternalError', 'UNIQUE constraint failed: playlist_songs.playlist_id, playlist_songs.position');
        }
        setPlaylistSongs(playlist, ordered(rows, ['position']));
        return { success: true };
    }

    function sortPlaylist(id, sortBy, order) {
        const playlist = ownPlaylist(id);
        setPlaylistSongs(playlist, numbered(sortedBySong([...playlist.songs], sortBy, order)));
        return { success: true, songCount: playlist.songs.length };
    }

    // ---- History, preferences, playback state

    function recordPlay(song_uuid, duration = 0, skipped = false, source = null) {
        if (song_uuid === null) fail('InternalError', 'NOT NULL constraint failed: play_history.song_uuid');
        const id = newId('history');
        state.history.push({ id, song_uuid, played_at: stamp(), play_duration_seconds: duration, skipped: skipped ? 1 : 0, source });
        return { success: true, id };
    }

    /** The plays that a set of filters stands for, the newest first */
    function plays({ start_date, end_date, exclude_skipped }) {
        const end = end_date?.length === 10 ? `${end_date} 23:59:59` : end_date;
        return ordered(state.history.filter((h) => (!start_date || h.played_at >= start_date) && (!end || h.played_at <= end)
            && !(exclude_skipped && h.skipped)), ['played_at'], -1);
    }
    const songOfPlay = ({ song_uuid }) => {
        const { uuid, title, artist, album, type, seekable } = byUuid.get(song_uuid);
        return { uuid, title, artist, album, type, seekable };
    };
    const playAnswer = (h) => ({ ...songOfPlay(h), played_at: h.played_at, play_duration_seconds: h.play_duration_seconds, skipped: h.skipped, source: h.source });

    /** Plays by song, as [uuid, plays], the most played first; equal ones by uuid, downwards as from SQLite */
    function playsBySong(list) {
        const groups = new Map();
        for (const h of list) groups.set(h.song_uuid, [...groups.get(h.song_uuid) ?? [], h]);
        return [...groups].sort(([a], [b]) => compareText(b, a)).sort(([, a], [, b]) => b.length - a.length);
    }

    function setPreferences(values) {
        const given = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null));
        if ('radio_algorithm' in given && !['sca', 'clap'].includes(given.radio_algorithm)) valueError("radio_algorithm must be 'sca' or 'clap'");
        for (const name of ['shuffle', 'radio_eopp', 'dark_mode']) if (name in given) given[name] = given[name] ? 1 : 0;
        state.preferences = { ...state.preferences ?? { ...DEFAULT_PREFERENCES, shuffle: 0, radio_eopp: 0, dark_mode: 0 }, ...given };
        return { success: true };
    }

    function setPlaybackState({ queue_index, sca_enabled, play_mode, volume }) {
        const given = { queue_index, sca_enabled: sca_enabled === null ? null : sca_enabled ? 1 : 0, play_mode, volume };
        Object.assign(playback(), Object.fromEntries(Object.entries(given).filter(([, value]) => value !== null)));
        return { success: true };
    }

    // ---- Equalizer presets and tags

    function savePreset(uuid, name, bands) {
        if (!String(name ?? '').trim()) valueError('Preset name is required');
        const preset = uuid ? state.eqPresets.find((p) => p.uuid === uuid) ?? valueError('Preset not found or access denied') : { uuid: randomId(), created_at: preciseStamp() };
        if (bands === null) fail('InternalError', 'NOT NULL constraint failed: eq_presets.bands');
        Object.assign(preset, { name: name.trim(), bands: typeof bands === 'string' ? bands : JSON.stringify(bands), updated_at: preciseStamp() });
        if (!uuid) state.eqPresets.push(preset);
        return { uuid: preset.uuid, name: preset.name };
    }
    function deletePreset(uuid) {
        const left = state.eqPresets.filter((p) => p.uuid !== uuid);
        if (left.length === state.eqPresets.length) valueError('Preset not found or access denied');
        state.eqPresets = left;
        return { success: true };
    }
    function readBands(text) {
        try { return JSON.parse(text) } catch { return []; }
    }

    const findTag = (id) => state.tags.find((t) => t.id === Number(id)) ?? valueError('Tag not found or access denied');
    const songsWithTag = (id) => state.songTags.filter((t) => t.tag === id).map((t) => byUuid.get(t.uuid));

    // ---- Radio

    /** Songs for the radio's own queue: like the seed when nothing is searched for, else whatever the search has */
    function extendSession(session, count) {
        const seed = byUuid.get(session.seed), isNew = (song) => !session.queue.includes(song.uuid);
        const likeSeed = (song) => ['category', 'genre'].every((f) => !seed[f] || song[f] === seed[f]);
        let candidates = sample(session.filter ? songsFor(session.filter) : songs.filter(likeSeed), count * 3).filter(isNew);
        if (candidates.length < count && session.filter === null) {
            candidates = candidates.concat(sample(songs, count * 3).filter((song) => isNew(song) && !candidates.includes(song)));
        }
        candidates = candidates.slice(0, count);
        session.queue.push(...candidates.map((song) => song.uuid));
        return candidates;
    }

    function startSession(seedUuid, filter) {
        const seed = seedUuid ? byUuid.get(seedUuid) : sample(filter ? songsFor(filter) : songs, 1)[0];
        if (!seed) return { error: 'No songs found matching filter' };
        const session = { id: randomId(), filter, seed: seed.uuid, queue: [] };
        state.radioSessions = [...state.radioSessions, session].slice(-10);  // Unlike the server, which keeps them all
        const added = extendSession(session, 10);
        state.queue = [seed, ...added].map((song) => song.uuid);
        state.pool = (filter ? songsFor(filter) : songs).map((song) => song.uuid);
        Object.assign(playback(), { sca_enabled: 1, queue_index: 0 });
        return { session_id: session.id, seed, queue: added };
    }

    function nextOfSession(id) {
        const session = state.radioSessions.find((s) => s.id === id);
        if (!session) return { error: 'Session not found' };
        if (!session.queue.length) extendSession(session, 10);
        if (!session.queue.length) return { error: 'No more songs available' };
        session.seed = session.queue.shift();
        if (session.queue.length < 5) extendSession(session, 10 - session.queue.length);
        return byUuid.get(session.seed);
    }

    /** Radio from a list of songs: they are the pool, and when it is used up it is made again from them and the queue */
    function startFromSongs(uuids) {
        const seeds = [...new Set(uuids)], small = seeds.length < 200;  // ROLLING_SEED_THRESHOLD in radio.py
        Object.assign(state, { pool: seeds, seeds: small ? seeds : [], rolling: small, queue: [] });
        Object.assign(playback(), { sca_enabled: 1, queue_index: 0 });
        const { added, songs: queue } = populateFromPool(20);
        return { success: true, poolSize: seeds.length, rollingSeedException: small, aiWarning: null, added, ai_used: false, queue };
    }

    /** Half from the end of the queue, half from the original seeds */
    function renewPool() {
        const half = Math.max(Math.floor(state.seeds.length / 2), 10), recent = state.queue.slice(-state.seeds.length);
        state.pool = [...new Set([...sample(recent, half), ...sample(state.seeds, half)])];
    }

    function populateFromPool(wanted) {
        const count = Math.min(int(wanted), 20);
        const pick = () => sample(state.pool.filter((uuid) => isSong(uuid) && !state.queue.includes(uuid)), count).map((uuid) => byUuid.get(uuid));
        let picked = pick();
        if (!picked.length && state.rolling && state.seeds.length) { renewPool(); picked = pick(); }
        if (!picked.length) return { added: 0, songs: [], message: 'Pool exhausted', ai_used: false, ai_attempted: false };
        // Unlike the server, which has an internal error here when the queue is one song long
        state.queue.push(...picked.map((song) => song.uuid));
        return { added: picked.length, songs: picked, ai_used: false };
    }

    const noAi = () => valueError('AI service not configured');

    // ---- Sync: changes that were made offline, or one by one under a number

    const HARMLESS = ['not found', 'access denied', 'already', 'no change', 'invalid'];
    const isHarmless = (error) => HARMLESS.some((text) => error.message.toLowerCase().includes(text));

    /** Where songs go: behind the song `after`, wherever its row is by now */
    function placeFor({ position = null, after }) {
        if (!after || position === null) return position;
        playback();
        const [row] = findRows([{ position: position - 1, uuid: after }]).found;
        return row === undefined ? position : row + 1;
    }

    function syncMove(from, to, uuid = null) {
        if (from === null || to === null) valueError('Invalid reorder payload');
        playback();
        const row = uuid === null ? from : findRows([{ position: from, uuid }]).found[0];
        if (row === undefined || !state.queue.length) valueError('Song not found at position');
        return moveInQueue(row, clamp(int(to), 0, state.queue.length - 1));
    }

    function syncMoveMany(positions, to, uuids) {
        if (!uuids?.length || uuids.length !== positions.length) return moveManyInQueue(positions, to);
        playback();
        const { found } = findRows(positions.map((position, i) => ({ position, uuid: uuids[i] })));
        return found.length ? moveManyInQueue(found, to) : { success: true, moved: 0 };
    }

    /** `p` has the payload's values, under any of the names it can have: p('songUuids', []) */
    const syncOps = {
        'queue.add': (p, payload) => addToQueue(p('songUuids', []), placeFor(payload)),
        'queue.replace': (p) => addToQueue(p('songUuids', []), null, true),
        'queue.remove': (p) => removeFromQueue(p('positions', []), p('items')),
        'queue.clear': () => clearQueue(),
        'queue.setIndex': (p, payload) => setQueueIndex(payload.index ?? p('queueIndex', 0), p('deviceId'), p('seq'), p('uuid')),
        'queue.order': (p) => orderQueue(p('uuids')),
        'queue.reorder': (p) => syncMove(p('fromPos'), p('toPos'), p('uuid')),
        'queue.reorderBatch': (p) => syncMoveMany(p('fromPositions', []), p('toPosition', 0), p('uuids')),
        'playlists.create': (p) => createPlaylist(p('name'), p('description', ''), p('isPublic', false)),
        'playlists.delete': (p) => deletePlaylist(p('playlistId')),
        'playlists.addSong': (p) => ({ success: true, position: addToPlaylist(p('playlistId'), [p('songUuid')]) }),
        'playlists.addSongsBatch': (p) => addManyToPlaylist(p('playlistId'), p('songUuids', [])),
        'playlists.removeSong': (p) => removeFromPlaylist(p('playlistId'), p('songUuid'), p('index')),
        'playlists.removeSongs': (p) => removeManyFromPlaylist(p('playlistId'), p('songUuids', []), p('indices')),
        'playlists.reorder': (p) => reorderPlaylist(p('playlistId'), p('positions', [])),
        'playlists.sort': (p) => sortPlaylist(p('playlistId'), p('sortBy', 'artist'), p('order', 'asc')),
        'preferences.set': (p) => setPreferences(Object.fromEntries(Object.keys(DEFAULT_PREFERENCES).map((name) => [name, p(camelCase(name))]))),
        'history.record': (p, payload) => recordPlay(p('songUuid'), p('durationSeconds', payload.play_duration_seconds ?? 0), p('skipped', false), p('source')),
        'eqPresets.save': (p) => savePreset(p('uuid'), p('name'), p('bands')),
        'eqPresets.delete': (p) => deletePreset(p('uuid')),
        'playback.setState': (p) => setPlaybackState({ queue_index: p('queueIndex'), sca_enabled: p('scaEnabled'), play_mode: p('playMode'), volume: p('volume') })
    };
    const camelCase = (name) => name.replace(/_(.)/g, (_, letter) => letter.toUpperCase());
    const snakeCase = (name) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

    function runOp(type, payload) {
        if (!Object.hasOwn(syncOps, type)) valueError(`Unknown operation type: ${type}`);
        return syncOps[type]((name, usual = null) => name in payload ? payload[name] : snakeCase(name) in payload ? payload[snakeCase(name)] : usual, payload);
    }

    /** A change under a number is made once: the client asks again if it got no answer */
    function once(opId, run) {
        if (!opId) return run();
        if (!Object.hasOwn(state.committed, opId)) {
            const result = clone(run());
            state.committed[opId] = { result, at: preciseStamp() };
        }
        return state.committed[opId].result;
    }

    function syncChange(opId, type, payload) {
        let result;
        try {
            result = once(opId, () => runOp(type, payload));
        } catch (error) {
            if (error.name !== 'ValueError' || !isHarmless(error)) throw error;
            result = { success: true, skipped: true };  // its song is gone
        }
        return type.startsWith('queue.') ? { ...result, ...changed(payload.songUuids ?? []) } : result;
    }

    function dropOldSyncData() {
        const hourAgo = timeText(now() - 3600e3), weekAgo = timeText(now() - 7 * 86400e3);
        state.pendingOps = state.pendingOps.filter((op) => op.created_at >= hourAgo);
        state.committed = Object.fromEntries(Object.entries(state.committed).filter(([, made]) => made.at >= weekAgo));
    }

    /** All changes of a session, in their order, or none. A harmless error leaves out only its own change. */
    function commit(session) {
        if (!session) valueError('session_id is required');
        const ops = ordered(state.pendingOps.filter((op) => op.session_id === session), ['seq']);
        const discard = () => { state.pendingOps = state.pendingOps.filter((op) => op.session_id !== session); };
        if (Object.hasOwn(state.committed, session)) {
            discard();
            return { ...state.committed[session].result, alreadyCommitted: true };
        }
        if (!ops.length) return { success: true, executed: 0, skipped: 0, errors: [], tempIdMap: {} };

        const before = clone(state), tempIdMap = {};
        let executed = 0, skipped = 0;
        for (const { op_type, seq, payload: text } of ops) {
            const { opId, ...payload } = JSON.parse(text);
            // A playlist that was made offline has a number only since a moment ago
            for (const key of ['playlistId', 'playlist_id']) if (Object.hasOwn(tempIdMap, payload[key])) payload[key] = tempIdMap[payload[key]];
            try {
                const result = once(opId, () => runOp(op_type, payload));
                if (op_type === 'playlists.create' && payload.tempId) tempIdMap[payload.tempId] = result.id;
                executed++;
            } catch (error) {
                if (!isHarmless(error)) {
                    state = before;
                    return { success: false, executed: 0, skipped: 0, errors: [{ op_type, error: error.message }], failed_op: op_type, failed_seq: seq };
                }
                skipped++;
            }
        }
        discard();
        const result = { success: true, executed, skipped, errors: [], tempIdMap };
        state.committed[session] = { result, at: preciseStamp() };
        return result;
    }

    // ---- The methods: [required parameters, the others with their defaults, what it does]

    const methods = {
        check_user: [[], {}, () => ({ authenticated: true, user: USER.name, capabilities: USER.capabilities })],
        // Unlike the server: any name and password will do, signing out changes nothing, and there is no password to change
        auth_login: [['username', 'password'], {}, () => ({ user: USER.name, capabilities: USER.capabilities })],
        auth_logout: [[], {}, () => ({ success: true })],
        auth_register: [['username', 'password'], {}, () => valueError('Registration is disabled')],
        auth_change_password: [['current_password', 'new_password'], {}, () => valueError('The demo has no password')],

        songs_list: [[], { cursor: null, limit: 50, sort: 'title', order: 'asc', category: null, genre: null, artist: null, album: null },
            ({ cursor, limit, sort, order, ...filters }) => {
                const columns = [['title', 'artist', 'album', 'category', 'genre', 'year'].includes(sort) ? sort : 'title', 'uuid'];
                const inOrder = compareRows(columns, order.toLowerCase() === 'desc' ? -1 : 1);
                const found = songs.filter(filterTest(filters)).sort(inOrder), last = byUuid.get(cursor);
                const after = cursor ? found.filter((song) => last && inOrder(song, last) > 0) : found;
                const items = after.slice(0, Math.min(int(limit), 200)), hasMore = after.length > items.length;
                return { items, nextCursor: hasMore && items.length ? items.at(-1).uuid : null, hasMore, totalCount: found.length };
            }],
        songs_get: [['uuid'], {}, ({ uuid }) => byUuid.get(uuid) ?? { error: 'Song not found' }],
        songs_link: [['uuid'], {}, ({ uuid }) => isSong(uuid) ? { sig: signSong(uuid) } : valueError('Song not found')],
        songs_get_by_link: [['uuid', 'sig'], {}, ({ uuid, sig }) => isSong(uuid) && sig === signSong(uuid) ? forVisitor(byUuid.get(uuid), sig) : valueError('Song not found')],
        songs_get_bulk: [['uuids'], {}, ({ uuids }) => songsIn(uuids ?? [])],
        songs_search: [['query'], { cursor: null, offset: null, limit: 50 }, ({ query, cursor, offset, limit }) => {
            const found = songsFor(query), rows = offset !== null ? found.slice(int(offset)) : cursor ? found.filter((s) => compareText(s.uuid, cursor) > 0) : found;
            const items = rows.slice(0, Math.min(int(limit), 200)), hasMore = rows.length > items.length;
            return {
                items, nextCursor: hasMore && items.length ? items.at(-1).uuid : null, hasMore, totalCount: found.length,
                offset: offset === null ? 0 : int(offset), aiUsed: false
            };
        }],
        songs_quick_search: [['query'], { limit: 10 }, ({ query, limit }) => instantSearch(songs, search, query ?? '', Math.min(int(limit), 50))],
        songs_random: [[], { filter_query: null, count: 1 }, ({ filter_query, count }) => {
            const items = sample(filter_query ? songsFor(filter_query) : songs, Math.min(int(count), 50));
            return int(count) === 1 && items.length ? items[0] : items;
        }],
        songs_count: [[], { category: null, genre: null, artist: null, album: null }, (filters) => ({ count: songs.filter(filterTest(filters)).length })],
        songs_by_path: [['path'], { cursor: null, limit: 100 }, ({ path, cursor, limit }) => page(inFolder(path), cursor, Math.min(int(limit), 1000))],
        songs_by_filter: [[], { category: null, genre: null, artist: null, album: null, cursor: null, limit: 100 }, ({ cursor, limit, ...filters }) =>
            page(ordered(songs.filter(filterTest(filters)), ['artist', 'album', 'track_number', 'title', 'uuid']), cursor, Math.min(int(limit), 1000))],
        songs_fts_ranked: [['query'], { limit: 50 }, ({ query, limit }) => {
            const words = wordsOf(query), found = words.length ? allWords(words) : [];
            return { items: found.slice(0, Math.min(int(limit), 200)).map(({ song, rank }) => ({ ...song, rank })), totalCount: found.length };
        }],

        browse_categories: [[], { sort: null }, ({ sort }) => {
            const items = countNames(songs, 'category');
            return { items: sort === 'song_count' ? mostSongsFirst(items) : items, totalCount: items.length, hasMore: false };
        }],
        browse_genres: [[], { category: null, min_songs: null, sort: null }, ({ category, min_songs, sort }) => {
            const found = songs.filter((s) => !category || s.category === category);
            const names = countNames(found, 'genre').filter((r) => r.song_count >= int(min_songs ?? 0));
            const items = [{ name: '[All Genres]', song_count: found.length }, ...sort === 'song_count' ? mostSongsFirst(names) : names];
            return { items, totalCount: items.length, hasMore: false };
        }],
        browse_genres_normalized: [[], { category: null, cursor: null, limit: 100, min_songs: null }, ({ category, cursor, limit, min_songs }) =>
            page(methods.browse_genres[2]({ category, min_songs }).items, cursor, Math.min(int(limit), 200))],
        browse_artists: [[], { category: null, genre: null, cursor: null, limit: 100, min_songs: null, sort: null, filter: null },
            ({ category, genre, cursor, limit, min_songs, sort, filter }) => {
                const found = songs.filter(filterTest({ category, genre })), most = Math.min(int(limit), 1000);
                let names = countNames(found, 'artist').filter((r) => r.song_count >= int(min_songs ?? 0));
                if (sort === 'song_count') names = mostSongsFirst(names);
                if (filter) return pageOfNames(names, filter, cursor, most);
                const unknown = found.filter((s) => isUnknown(s.artist)).length;
                const special = [{ name: '[All Artists]', song_count: found.length }, ...unknown ? [{ name: '[Unknown Artist]', song_count: unknown }] : []];
                const result = page(names, cursor, most, names.length + special.length);
                return cursor ? result : { ...result, items: [...special, ...result.items] };
            }],
        browse_albums: [[], { artist: null, category: null, genre: null, cursor: null, limit: 100, sort: null, filter: null },
            ({ artist, category, genre, cursor, limit, sort, filter }) => {
                const found = songs.filter(filterTest({ category, genre, artist })), groups = new Map();
                for (const song of found.filter((s) => !isUnknown(s.album))) {
                    const shown = song.album_artist ?? song.artist, key = JSON.stringify([song.album, shown]);
                    if (!groups.has(key)) groups.set(key, { name: song.album, artist: shown, song_count: 0, year: null });
                    const album = groups.get(key);
                    album.song_count++;
                    if (song.year !== null) album.year = Math.min(album.year ?? song.year, song.year);
                }
                let albums = ordered(groups.values(), ['name', 'artist']);
                const most = Math.min(int(limit), 1000);
                if (sort === 'song_count') albums = mostSongsFirst(albums);
                if (filter) return pageOfNames(albums, filter, cursor, most);
                const unknown = found.filter((s) => isUnknown(s.album)).length, special = (name, song_count) => ({ name, artist, song_count, year: null });
                const first = [special('[All Albums]', found.length), ...unknown ? [special('[Unknown Album]', unknown)] : []];
                const result = page(albums, cursor, most, albums.length + first.length);
                return cursor ? result : { ...result, items: [...first, ...result.items] };
            }],
        browse_album_songs: [['album'], { artist: null, category: null, genre: null, cursor: null, limit: 100, filter: null },
            ({ album, artist, category, genre, cursor, limit, filter }) => {
                let found = songs.filter(filterTest({ category, genre, artist, album }));
                if (filter) found = found.filter((s) => casefold(s.title || s.file).includes(casefold(filter.trim())));
                const values = (column) => found.map((s) => s[column]).filter((v) => v !== null), tracks = values('track_number');
                const lastTrack = Math.max(0, ...tracks);
                // By track if most songs have a number, and about as many songs are there as the last number says
                const isSortedByTrack = tracks.length > 0 && tracks.length / found.length >= 0.8 && lastTrack > 0 && found.length >= lastTrack * 0.9
                    && (album !== null || new Set(values('album')).size <= 1);
                found = ordered(found, ['title', 'uuid']);
                if (isSortedByTrack) {
                    found = found.map((song) => ({ song, disc: song.disc_number, untracked: Number(song.track_number === null), track: song.track_number }));
                    found = ordered(found, ['disc', 'untracked', 'track']).map((r) => r.song);
                }
                return { ...page(found, cursor, Math.min(int(limit), 1000)), isSortedByTrack, discCount: new Set(values('disc_number')).size || 1 };
            }],
        browse_album_artists: [[], { category: null, genre: null, cursor: null, limit: 100, min_songs: null }, ({ category, genre, cursor, limit, min_songs }) => {
            const found = songs.filter(filterTest({ category, genre }));
            const albumsOf = (name) => new Set(found.filter((s) => s.album_artist === name && s.album !== null).map((s) => s.album)).size;
            const rows = countNames(found, 'album_artist').filter((r) => r.song_count >= int(min_songs ?? 0));
            return page(rows.map((r) => ({ ...r, album_count: albumsOf(r.name) })), cursor, Math.min(int(limit), 1000));
        }],
        browse_artist_songs: [['artist_id'], { role: null, cursor: null, limit: 100 }, ({ artist_id, role, cursor, limit }) => {
            if (!artist_id) valueError('artist_id is required');
            const roles = role === 'artist' || role === 'album_artist' ? [role] : ['artist', 'album_artist'];
            const found = songs.filter((s) => roles.some((r) => s[r] === artist_id));
            return page(ordered(found, ['album', 'disc_number', 'track_number', 'title']), cursor, Math.min(int(limit), 1000));
        }],
        browse_path: [[], { path: '/', cursor: null, limit: 100, sort: null, filter: null }, ({ path: given, cursor, limit, sort, filter }) => {
            const path = withoutSlash(given) || '/', prefix = path === '/' ? '' : path + '/';
            const below = prefix ? inFolder(path) : songs, rest = (s) => prefix ? s.file.slice(prefix.length) : s.file.replace(/^\//, '');
            // At the top a file outside of any folder is listed as a folder
            const names = below.map((s) => ({ name: rest(s).includes('/') || !prefix ? rest(s).split('/')[0] : null }));
            let folders = countNames(names, 'name').map((r) => ({ type: 'directory', ...r })).sort(byNameNoCase);
            if (sort === 'song_count') folders = mostSongsFirst(folders);
            const files = prefix ? below.filter((s) => !rest(s).includes('/')) : [];
            files.sort((a, b) => a.title === null || b.title === null ? compare(a.title, b.title) : compareText(asciiLower(a.title), asciiLower(b.title)));
            const all = [...folders, ...files.map((s) => ({ ...s, type: 'file', name: s.title || basename(s.file) }))], most = Math.min(int(limit), 1000);
            return { path, ...filter ? pageOfNames(all, filter, cursor, most) : page(all, cursor, most) };
        }],

        playlists_list: [[], {}, () => ({
            items: ordered(state.playlists, ['name', 'id']).map(({ songs: rows, ...p }) => ({ ...p, song_count: rows.length }))
        })],
        playlists_public: [[], { cursor: null, limit: 50 }, ({ cursor, limit }) => {
            const found = state.playlists.filter((p) => p.is_public && p.id > int(cursor || 0));
            const items = found.slice(0, Math.min(int(limit), 100)).map(({ songs: rows, is_public, updated_at, ...p }) => ({ ...p, user_id: USER.id, song_count: rows.length }));
            const hasMore = found.length > items.length;
            return { items, nextCursor: hasMore && items.length ? String(items.at(-1).id) : null, hasMore };
        }],
        playlists_create: [['name'], { description: '', is_public: false }, ({ name, description, is_public }) => createPlaylist(name, description, is_public)],
        playlists_update: [['playlist_id'], { name: null, description: null, is_public: null }, ({ playlist_id, name, description, is_public }) => {
            const playlist = ownPlaylist(playlist_id), given = { name: name?.trim(), description, is_public: is_public === null ? null : is_public ? 1 : 0 };
            const changes = Object.entries(given).filter(([, value]) => (value ?? null) !== null);
            if (changes.length) Object.assign(playlist, Object.fromEntries(changes), { updated_at: preciseStamp() });
            return { success: true };
        }],
        playlists_delete: [['playlist_id'], {}, ({ playlist_id }) => deletePlaylist(playlist_id)],
        playlists_get_songs: [['playlist_id'], { cursor: null, offset: null, limit: 100 }, ({ playlist_id, cursor, offset, limit }) =>
            pageOfPlaylist(findPlaylist(playlist_id), cursor, offset, limit)],
        playlists_get_songs_by_token: [['share_token'], { cursor: null, offset: null, limit: 100 }, ({ share_token, cursor, offset, limit }) => {
            const page = pageOfPlaylist(sharedPlaylist(share_token), cursor, offset, limit);
            return { ...page, items: page.items.map((song) => forVisitor(song, signShared(song.uuid))) };
        }],
        playlists_song_address: [['share_token', 'uuid'], {}, ({ share_token, uuid }) =>
            sharedPlaylist(share_token).songs.some((row) => row.uuid === uuid) ? { sig: signShared(uuid) } : valueError('Song not found')],
        playlists_add_song: [['playlist_id', 'song_uuid'], {}, ({ playlist_id, song_uuid }) => ({ success: true, position: addToPlaylist(playlist_id, [song_uuid]) })],
        playlists_add_songs: [['playlist_id', 'song_uuids'], {}, ({ playlist_id, song_uuids }) => addManyToPlaylist(playlist_id, song_uuids)],
        playlists_remove_song: [['playlist_id', 'song_uuid'], { index: null }, ({ playlist_id, song_uuid, index }) => removeFromPlaylist(playlist_id, song_uuid, index)],
        playlists_remove_songs: [['playlist_id', 'song_uuids'], { indices: null }, ({ playlist_id, song_uuids, indices }) =>
            removeManyFromPlaylist(playlist_id, song_uuids, indices)],
        playlists_reorder: [['playlist_id', 'positions'], {}, ({ playlist_id, positions }) => reorderPlaylist(playlist_id, positions)],
        playlists_share: [['playlist_id'], {}, ({ playlist_id }) => ({ share_token: ownPlaylist(playlist_id).share_token ??= randomId() })],
        playlists_unshare: [['playlist_id'], {}, ({ playlist_id }) => { ownPlaylist(playlist_id).share_token = null; return { success: true }; }],
        playlists_by_token: [['share_token'], {}, ({ share_token }) => {
            const { id, name, description, is_public, created_at, songs: rows } = sharedPlaylist(share_token);
            return { id, name, description, is_public, created_at, song_count: rows.length };
        }],
        playlists_clone: [['playlist_id'], { new_name: null }, ({ playlist_id, new_name }) => {
            const source = findPlaylist(playlist_id), copy = newPlaylist(new_name || `${source.name} (Copy)`, null, false);
            copy.songs = clone(source.songs);
            return { id: copy.id, name: copy.name };
        }],
        playlists_sort: [['playlist_id'], { sort_by: 'artist', order: 'asc' }, ({ playlist_id, sort_by, order }) => sortPlaylist(playlist_id, sort_by, order)],

        queue_list: [[], { cursor: null, limit: null }, () => ({
            items: state.queue.map((uuid, position) => ({ ...byUuid.get(uuid), position })), ...playbackAnswer(), nextCursor: null, hasMore: false
        })],
        queue_add: [['song_uuids'], { position: null, replace: false }, ({ song_uuids, position, replace }) => addAnswer(song_uuids, position, replace)],
        queue_add_by_path: [['path'], { position: null, limit: 1000, replace: false }, ({ path, position, limit, replace }) =>
            addAnswer(inFolder(path).slice(0, Math.min(int(limit), 5000)).map((s) => s.uuid), position, replace)],
        queue_add_by_filter: [[], { category: null, genre: null, artist: null, album: null, position: null, limit: 1000, replace: false },
            ({ position, limit, replace, ...filters }) => {
                const found = ordered(songs.filter(filterTest(filters)), SORT_COLUMNS.artist);
                return addAnswer(oneCopy(found).slice(0, Math.min(int(limit), 5000)).map((s) => s.uuid), position, replace);
            }],
        queue_add_by_playlist: [['playlist_id'], { position: null, shuffle: false, replace: false }, ({ playlist_id, position, shuffle, replace }) => {
            const uuids = findPlaylist(playlist_id).songs.map((s) => s.uuid);
            return addAnswer(shuffle ? shuffled(uuids) : uuids, position, replace);
        }],
        queue_remove: [[], { positions: null, items: null }, ({ positions, items }) => ({ ...removeFromQueue(positions, items), ...changed() })],
        queue_clear: [[], {}, () => ({ ...clearQueue(), ...changed() })],
        queue_reorder: [['from_pos', 'to_pos'], {}, ({ from_pos, to_pos }) => ({ ...moveInQueue(from_pos, to_pos), ...changed() })],
        queue_reorder_batch: [['from_positions', 'to_position'], {}, ({ from_positions, to_position }) => ({ ...moveManyInQueue(from_positions, to_position), ...changed() })],
        queue_set_index: [['index'], { device_id: null, seq: null, uuid: null }, ({ index, device_id, seq, uuid }) => setQueueIndex(index, device_id, seq, uuid)],
        queue_sort: [[], { sort_by: 'artist', order: 'asc' }, ({ sort_by, order }) => sortQueue(sort_by, order)],
        queue_save_as_playlist: [['name'], { description: '', is_public: false }, ({ name, description, is_public }) => {
            const wanted = named(name), taken = (n) => state.playlists.some((p) => p.name === n);
            let free = wanted;
            for (let i = 2; taken(free); i++) free = `${wanted} (${i})`;
            const playlist = newPlaylist(free, description || '', is_public, state.queue);
            return { playlist_id: playlist.id, name: playlist.name, songs_added: playlist.songs.length };
        }],

        playback_get_state: [[], {}, () => {
            const { queueIndex, scaEnabled, playMode, volume } = playbackAnswer();
            return { queueIndex, scaEnabled, playMode, volume };
        }],
        playback_set_state: [[], { queue_index: null, sca_enabled: null, play_mode: null, volume: null }, setPlaybackState],

        radio_start: [[], { seed_uuid: null, filter_query: null }, ({ seed_uuid, filter_query }) => startSession(seed_uuid, filter_query)],
        radio_next: [['session_id'], {}, ({ session_id }) => nextOfSession(session_id)],
        radio_skip: [['session_id', 'song_uuid'], { position_seconds: 0 }, ({ song_uuid, position_seconds }) => {
            const play = plays({}).find((h) => h.song_uuid === song_uuid);
            if (play) Object.assign(play, { skipped: 1, play_duration_seconds: position_seconds });
            return { success: true };
        }],
        radio_queue: [['session_id'], { limit: 10 }, ({ session_id, limit }) => {
            const session = state.radioSessions.find((s) => s.id === session_id);
            return session ? { items: session.queue.slice(0, limit).map((uuid) => byUuid.get(uuid)), session_id } : { items: [], session_id: null };
        }],
        sca_start_from_queue: [[], {}, () => state.queue.length ? startFromSongs(state.queue) : { error: 'Queue is empty' }],
        sca_start_from_playlist: [['playlist_id'], {}, ({ playlist_id }) => {
            const uuids = findPlaylist(playlist_id).songs.map((s) => s.uuid);
            return uuids.length ? startFromSongs(uuids) : { error: 'Playlist is empty' };
        }],
        sca_populate_queue: [[], { count: 5 }, ({ count }) => populateFromPool(count)],
        sca_populate_queue_ai: [[], { count: 5, seed_uuid: null, diversity: 0.3 }, ({ count }) => populateFromPool(count)],
        sca_stop: [[], {}, () => {
            if (state.playback) state.playback.sca_enabled = 0;
            state.pool = [];
            return { success: true };
        }],
        sca_get_pool: [[], {}, () => ({
            items: ordered(songsIn(state.pool), ['artist', 'album', 'title']).map(({ uuid, title, artist, album, duration_seconds, type, seekable, key, bpm }) =>
                ({ uuid, title, artist, album, duration_seconds, type, seekable, key, bpm }))
        })],
        sca_status: [[], {}, () => ({
            scaEnabled: state.playback?.sca_enabled ?? false, poolSize: state.pool.length, aiAvailable: false, aiRadioPreferred: state.aiRadio ?? true
        })],
        sca_set_ai_preference: [[], { enabled: true }, ({ enabled }) => {
            state.aiRadio = enabled ? 1 : 0;
            return { success: true, aiRadioEnabled: enabled };
        }],

        history_record: [['song_uuid'], { duration_seconds: 0, skipped: false, source: 'browse' }, ({ song_uuid, duration_seconds, skipped, source }) =>
            recordPlay(song_uuid, duration_seconds, skipped, source)],
        history_update: [['history_id', 'duration_seconds'], { skipped: false }, ({ history_id, duration_seconds, skipped }) => {
            const play = state.history.find((h) => h.id === Number(history_id));
            if (play) Object.assign(play, { play_duration_seconds: duration_seconds, skipped: skipped ? 1 : 0 });
            return { success: !!play };
        }],
        history_recent: [[], { limit: 50 }, ({ limit }) => ({ items: plays({}).filter((h) => isSong(h.song_uuid)).slice(0, Math.min(int(limit), 100)).map(playAnswer) })],
        history_list: [[], { start_date: null, end_date: null, exclude_skipped: false, offset: 0, limit: 100 }, ({ offset, limit, ...filters }) => {
            const found = plays(filters), start = int(offset || 0);
            const items = found.filter((h) => isSong(h.song_uuid)).slice(start, start + Math.min(int(limit), 200)).map(playAnswer);
            return { items, totalCount: found.length, hasMore: start + items.length < found.length };
        }],
        history_grouped: [[], { start_date: null, end_date: null, exclude_skipped: false, offset: 0, limit: 100 }, ({ offset, limit, ...filters }) => {
            const found = playsBySong(plays(filters).filter((h) => isSong(h.song_uuid))).map(([, list]) => ({
                ...songOfPlay(list[0]), play_count: list.length, last_played: list[0].played_at, total_duration: sum(list.map((h) => h.play_duration_seconds))
            })).sort((a, b) => b.play_count - a.play_count || compareText(b.last_played, a.last_played));
            const start = int(offset || 0), items = found.slice(start, start + Math.min(int(limit), 200));
            return { items, totalCount: found.length, hasMore: start + items.length < found.length };
        }],
        history_get_uuids: [[], { start_date: null, end_date: null, exclude_skipped: false, grouped: false, limit: 5000 }, ({ grouped, limit, ...filters }) => {
            const uuids = grouped ? playsBySong(plays(filters)).map(([uuid]) => uuid) : plays(filters).map((h) => h.song_uuid);
            return { uuids: uuids.slice(0, Math.min(int(limit), 10000)), totalCount: uuids.length };
        }],

        preferences_get: [[], {}, () => state.preferences ?? DEFAULT_PREFERENCES],
        preferences_set: [[], Object.fromEntries(Object.keys(DEFAULT_PREFERENCES).map((name) => [name, null])), setPreferences],
        eq_presets_list: [[], {}, () => ({ presets: ordered(state.eqPresets, ['name']).map((p) => ({ ...p, bands: readBands(p.bands) })) })],
        eq_presets_save: [[], { uuid: null, name: null, bands: null }, ({ uuid, name, bands }) => savePreset(uuid, name, bands)],
        eq_presets_delete: [['uuid'], {}, ({ uuid }) => deletePreset(uuid)],

        tags_list: [[], {}, () => ({ items: ordered(state.tags, ['name']).map((t) => ({ ...t, song_count: songsWithTag(t.id).length })) })],
        tags_create: [['name'], { color: '#6c757d' }, ({ name: given, color }) => {
            const name = given?.trim() || valueError('Tag name is required');
            if (state.tags.some((t) => t.name === name)) valueError(`Tag "${name}" already exists`);
            const tag = { id: newId('tags'), name, color };
            state.tags.push(tag);
            return tag;
        }],
        tags_delete: [['tag_id'], {}, ({ tag_id }) => {
            const tag = findTag(tag_id);
            state.tags = state.tags.filter((t) => t !== tag);
            state.songTags = state.songTags.filter((t) => t.tag !== tag.id);
            return { success: true };
        }],
        tags_add_to_song: [['tag_id', 'song_uuid'], {}, ({ tag_id, song_uuid: uuid }) => {
            const { id: tag } = findTag(tag_id);
            if (!isSong(uuid)) valueError('Song not found');
            if (!state.songTags.some((t) => t.tag === tag && t.uuid === uuid)) state.songTags.push({ tag, uuid });
            return { success: true };
        }],
        tags_remove_from_song: [['tag_id', 'song_uuid'], {}, ({ tag_id, song_uuid }) => {
            const { id } = findTag(tag_id);
            state.songTags = state.songTags.filter((t) => t.tag !== id || t.uuid !== song_uuid);
            return { success: true };
        }],
        tags_get_songs: [['tag_id'], { cursor: null, limit: 100 }, ({ tag_id, cursor, limit }) =>
            page(ordered(songsWithTag(findTag(tag_id).id), ['artist', 'album', 'track_number']), cursor, Math.min(int(limit), 500))],

        sync_change: [['op_id', 'op_type', 'payload'], {}, ({ op_id, op_type, payload }) => syncChange(op_id, op_type, payload)],
        sync_push: [['session_id', 'seq', 'op_type', 'payload'], {}, ({ session_id, seq, op_type, payload }) => {
            dropOldSyncData();
            const there = state.pendingOps.some((op) => op.session_id === session_id && op.seq === seq);
            if (!there) state.pendingOps.push({ session_id, seq, op_type, payload: typeof payload === 'string' ? payload : JSON.stringify(payload), created_at: stamp() });
            return { success: true };
        }],
        sync_commit: [['session_id'], {}, ({ session_id }) => commit(session_id)],
        sync_discard: [['session_id'], {}, ({ session_id }) => {
            const left = state.pendingOps.filter((op) => op.session_id !== session_id), discarded = state.pendingOps.length - left.length;
            state.pendingOps = left;
            return { success: true, discarded };
        }],
        sync_status: [[], { session_id: null }, ({ session_id }) => {
            const count = (id) => {
                const ops = state.pendingOps.filter((op) => op.session_id === id);
                return { pendingCount: ops.length, maxSeq: ops.length ? Math.max(...ops.map((op) => op.seq)) : null, oldest: ops[0]?.created_at };
            };
            if (session_id) { const { pendingCount, maxSeq } = count(session_id); return { pendingCount, maxSeq }; }
            return { sessions: [...new Set(state.pendingOps.map((op) => op.session_id))].sort(compareText).map((id) => ({ sessionId: id, ...count(id) })) };
        }],

        ai_status: [[], {}, () => ({ enabled: false, status: 'not_configured', model_loaded: false, index_size: 0, device: 'none' })],
        ai_search_text: [['query'], { k: 50, min_score: 0.2, filter_uuids: null }, noAi],
        ai_search_compound: [[], { positive_texts: null, negative_texts: null, positive_uuids: null, negative_uuids: null, k: 50, min_score: 0.2, neg_weight: 0.5,
            filter_uuids: null }, noAi],
        ai_search_similar: [['uuid'], { k: 50, exclude_uuids: null, filter_uuids: null }, noAi],
        ai_generate_playlist: [[], { prompt: null, seed_uuids: null, size: 30, diversity: 0.2, min_duration: 30, exclude_uuids: null }, noAi],
        ai_extend_queue: [[], { count: 10, diversity: 0.2 }, noAi],
        ai_extend_playlist: [['playlist_id'], { count: 10, diversity: 0.2 }, noAi],
        ai_check_duplicates: [['uuids'], { threshold: 0.95 }, noAi]
    };

    // ---- Loading and saving

    let loading = null, savedText = null, saving = null, canSave = true;

    async function load() {
        try {
            state = restoreState(await store.load(), isSong);
        } catch (error) {
            // Nothing is saved then: what is there may be fine, and an empty state would take its place
            canSave = false;
            console.warn('[demo] The changes of an earlier visit could not be read; new ones will not be kept:', error);
        }
        dropOldSyncData();
        savedText = JSON.stringify(state);
    }

    /** Saves until the store has the state as it is. It waits a little first, so that a burst of changes is one save. */
    async function save() {
        for (let failures = 0; failures < 3;) {
            await new Promise((go) => setTimeout(go, failures ? SAVE_RETRY : SAVE_DELAY));
            const text = JSON.stringify(state);
            try {
                if (text !== savedText) await store.save(JSON.parse(text));
                savedText = text;
            } catch (error) {
                failures++;
                console.warn('[demo] Could not save:', error);
                continue;
            }
            if (JSON.stringify(state) === text) break;
        }
        saving = null;  // with no await after the comparison, or a change in between is not seen
    }

    return {
        async call(method, args, kwargs) {
            if (!method) fail('NoMethod');
            if (NOT_ALLOWED.has(method)) fail('NotAuthorized');
            if (!Object.hasOwn(methods, method)) fail('MethodNotFound', `Unknown method: ${method}`);
            await (loading ??= load());
            const [required, defaults, run] = methods[method];
            try {
                return clone(run(bind(method, required, defaults, kwargs ?? {})));
            } catch (error) {
                if (error.expected) throw error;
                console.error(`[demo] ${method}:`, error);
                fail('InternalError', error.message);
            } finally {
                if (canSave && JSON.stringify(state) !== savedText) saving ??= save();
            }
        },
        /** For event.waitUntil(): the browser may stop a service worker that has nothing to wait for */
        saved: () => saving ?? Promise.resolve()
    };
}

self.DemoBackend = { create };
})();
