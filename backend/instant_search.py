"""
The instant search: artists, albums, songs and folders for what is in the search box so far.

Every word has to match the start of a word, in any order and in any of the fields that belong to a
section: "ferry dark side" finds the album The Dark Side of the Hill by Pale Ferry. The best match of the
name comes first, and copies of one album or song are one result.

It needs only a connection with the tables songs and songs_fts. What it should answer is in
tests/harness/search-cases.json.
"""

import re
import unicodedata

from .music_search import album_copies

# How many songs are read to choose the best from; the full-text rank decides which
SONG_CANDIDATES = 400
FOLDER_CANDIDATES = 50000


def fold(text) -> str:
    """As the full-text index compares: no case, no accents"""
    plain = unicodedata.normalize('NFKD', text or '')
    return ''.join(c for c in plain if not unicodedata.combining(c)).casefold()


def words_of(text) -> list:
    return re.findall(r'[^\W_]+', text or '')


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
    rows = cur.execute("""
        SELECT s.uuid, s.title, s.artist, s.album, s.category, s.genre, s.file, s.duration_seconds, s.seekable
        FROM (SELECT rowid, rank FROM songs_fts WHERE songs_fts MATCH ? AND rank MATCH 'bm25(0, 10, 5, 3)'
              ORDER BY rank LIMIT ?) f
        JOIN songs s ON s.rowid = f.rowid ORDER BY f.rank
    """, (match(['title', 'artist', 'album'], q.words), SONG_CANDIDATES)).fetchall()
    songs = {}
    for r in rows:
        key = (fold(r['title']), fold(r['artist']), fold(r['album']))
        if key in songs:
            songs[key]['copies'] += 1
        else:
            songs[key] = {**dict(r), 'copies': 1}
    return sorted(songs.values(), key=lambda s: q.closeness(s['title']))[:limit + 1]


def rank_folders(q, rows, limit):
    """The best of `rows`, which have a path and n, its number of songs"""
    found = []
    for r in rows:
        name = r['path'].rpartition('/')[2]
        close = q.closeness(name)
        if close == 9:
            # Some words may be in the folders above, but the folder itself has to have one
            inside = words_of(fold(name))
            if not any(h.startswith(w) for h in inside for w in q.folded) or q.closeness(r['path']) == 9:
                continue
        found.append((close, -r['n'], r['path'], name))
    return [{'path': path, 'name': name, 'song_count': -n} for _, n, path, name in sorted(found)[:limit + 1]]


def _folders(cur, q, limit):
    return rank_folders(q, cur.execute("""
        SELECT rtrim(rtrim(s.file, replace(s.file, '/', '')), '/') AS path, COUNT(*) AS n
        FROM (SELECT rowid FROM songs_fts WHERE songs_fts MATCH ? LIMIT ?) f JOIN songs s ON s.rowid = f.rowid
        GROUP BY path
    """, (match(['file'], q.words), FOLDER_CANDIDATES)), limit)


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
