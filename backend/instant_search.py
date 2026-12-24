"""
The instant search: artists, albums, songs and folders for what is in the search box so far.

Every word has to match the start of a word, in any order and in any of the fields that belong to a
section: "ferry dark side" finds the album The Dark Side of the Hill by Pale Ferry. The best match of the
name comes first, and copies of one album or song are one result.

It needs only a connection with the tables songs and songs_fts. What it should answer is in
tests/harness/search-cases.json.
"""

from collections import Counter

from .music_search import album_copies, copy_folder, fold, prefix_range, song_name, words_of

# How many songs are read to choose the best from; the full-text rank decides which
SONG_CANDIDATES = 400
FOLDER_CANDIDATES = 50000


def match(columns, words):
    """The FTS5 query: each word is the start of a word in one of the columns"""
    starts = ' AND '.join('"' + w + '"*' for w in words)
    return f"{{{' '.join(columns)}}} : ({starts})"


class _Query:
    def __init__(self, text):
        self.words = words_of(text)
        self.folded = [w for w in words_of(fold(text))]
        self.phrase = ' '.join(self.folded)

    def closeness(self, name) -> int:
        """0 is the best: how the words stand in `name`; 9: not all of them are in it"""
        have = words_of(fold(name))
        joined = ' '.join(have)
        if joined == self.phrase:
            return 0
        if joined.startswith(self.phrase + ' '):
            return 2
        if joined.startswith(self.phrase):
            return 3
        if sorted(have) == sorted(self.folded):
            return 1
        if all(w in have for w in self.folded):
            return 4
        if all(any(h.startswith(w) for h in have) for w in self.folded):
            return 5
        return 9


def _artists(cur, q, limit):
    rows = cur.execute("""
        SELECT s.artist AS name, COUNT(*) AS n FROM songs_fts f JOIN songs s ON s.rowid = f.rowid
        WHERE songs_fts MATCH ? AND s.artist != '' GROUP BY s.artist
    """, (match(['artist'], q.words),)).fetchall()
    best = sorted(rows, key=lambda r: (q.closeness(r['name']), -r['n'], r['name']))[:limit + 1]
    return [{'name': r['name'], 'song_count': r['n']} for r in best]


def _albums(cur, q, limit):
    rows = cur.execute("""
        SELECT s.album AS name, s.artist AS artist, COUNT(*) AS n FROM songs_fts f JOIN songs s ON s.rowid = f.rowid
        WHERE songs_fts MATCH ? AND s.album != '' GROUP BY s.album, s.artist
    """, (match(['album', 'artist', 'album_artist'], q.words),)).fetchall()

    def closeness(r):
        # The albums of an artist with that very name count as much as an album with it. 6: some words in each
        return min(q.closeness(r['name']), q.closeness(r['artist']), 6)

    albums = []
    for r in sorted(rows, key=lambda r: (closeness(r), -r['n'], r['name'], r['artist'] or ''))[:limit + 1]:
        songs = cur.execute("SELECT artist, album, title, file FROM songs WHERE album = ? AND artist IS ?",
                            (r['name'], r['artist'])).fetchall()
        kept, copies = album_copies(songs)
        albums.append({'name': r['name'], 'artist': r['artist'], 'song_count': len(kept), 'copies': copies})
    return albums


def _songs(cur, q, limit):
    fields = 's.uuid, s.title, s.artist, s.album, s.category, s.genre, s.file, s.duration_seconds, s.seekable'
    rows = cur.execute(f"""
        SELECT {fields}
        FROM (SELECT rowid, rank FROM songs_fts WHERE songs_fts MATCH ? AND rank MATCH 'bm25(0, 10, 5, 3)'
              ORDER BY rank LIMIT ?) f
        JOIN songs s ON s.rowid = f.rowid ORDER BY f.rank
    """, (match(['title', 'artist', 'album'], q.words), SONG_CANDIDATES)).fetchall()
    # The rank has no eye for the whole title: songs that are called just that can be below hundreds of others
    rows += cur.execute(f"""
        SELECT {fields} FROM songs_fts f JOIN songs s ON s.rowid = f.rowid
        WHERE songs_fts MATCH ? ORDER BY length(s.title), s.rowid LIMIT ?
    """, ('{title} : ^"' + ' '.join(q.words) + '"', SONG_CANDIDATES)).fetchall()
    songs, places = {}, {}
    for r in {r['uuid']: r for r in rows}.values():
        key = (fold(song_name(r)), fold(r['artist']), fold(r['album']))
        if not r['artist'] and not r['album']:
            key = r['uuid']
        else:
            # Two songs of one folder are no copies: the second "Untitled" here is a copy of the second one there
            files = places.setdefault((key, copy_folder(r['file'])), {})
            key += (files.setdefault(r['file'] or r['uuid'], len(files)),)
        if key in songs:
            songs[key]['copies'] += 1
        else:
            songs[key] = {**dict(r), 'copies': 1}
    return sorted(songs.values(), key=lambda s: q.closeness(song_name(s)))[:limit + 1]


def rank_folders(q, rows, limit, count=None):
    """The best of the folders in `rows`, which have a path and n, its number of songs, and of the folders above
    them, which have the songs of everything below. A folder inside one that fits as well is left out.
    `count(path)` gives the exact number, for when `rows` is not everything."""
    close = {}

    def closeness(path):
        if path not in close:
            name = path.rpartition('/')[2]
            close[path] = q.closeness(name)
            if close[path] == 9:
                # Some words may be in the folders above, but the folder itself has to have one
                inside = words_of(fold(name))
                if any(h.startswith(w) for h in inside for w in q.folded) and q.closeness(path) != 9:
                    close[path] = 8
        return close[path]

    songs = Counter()
    read = 0
    for r in rows:
        read += r['n']
        path = r['path']
        while path:
            if closeness(path) != 9:
                songs[path] += r['n']
            path = path.rpartition('/')[0]

    def inside_a_better(path):
        above = path.rpartition('/')[0]
        while above:
            if close[above] <= close[path]:
                return True
            above = above.rpartition('/')[0]
        return False

    best = sorted((close[p], -n, p) for p, n in songs.items() if not inside_a_better(p))[:limit + 1]
    exact = count if read >= FOLDER_CANDIDATES else None
    return [{'path': p, 'name': p.rpartition('/')[2], 'song_count': exact(p) if exact else -n} for _, n, p in best]


def _folders(cur, q, limit):
    def count(path):
        below, params = prefix_range('file', path + '/')
        return cur.execute(f"SELECT COUNT(*) FROM songs WHERE {below}", params).fetchone()[0]

    rows = cur.execute("""
        SELECT rtrim(rtrim(s.file, replace(s.file, '/', '')), '/') AS path, COUNT(*) AS n
        FROM (SELECT rowid FROM songs_fts WHERE songs_fts MATCH ? LIMIT ?) f JOIN songs s ON s.rowid = f.rowid
        GROUP BY path
    """, (match(['file'], q.words), FOLDER_CANDIDATES)).fetchall()
    return rank_folders(q, rows, limit, count)


def instant_search(conn, text, limit=10, folders=_folders):
    """The sections for `text`, each with at most `limit` entries, and whether there are more.
    `folders(cur, query, limit)` finds the folders, for a library that shows other paths than its files have."""
    q = _Query(text)
    cur = conn.cursor()
    result = {}
    for name, find in (('artists', _artists), ('albums', _albums), ('songs', _songs), ('folders', folders)):
        found = find(cur, q, limit) if q.words else []
        result[name] = found[:limit]
        result[f'{name}HasMore'] = len(found) > limit
    return result
