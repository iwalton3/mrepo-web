#!/usr/bin/env python3
"""
A made-up music library that is the same on every run: no audio, only the rows, on the real schema.

It holds the albums of album-copies.json, a few artists that search-cases.json asks for, and as many
filler songs as wanted, from a fixed seed. The filler has the traits that make search hard in a real
library: a few artists with very many songs, common words, albums that are there two or three times,
loose songs without an album, names in other scripts.

    python tests/harness/synthetic_library.py /dev/shm/library.db --songs 2000000
"""

import argparse
import json
import random
import sqlite3
import sys
import time
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))

from backend import db as db_mod  # noqa: E402

SEED = 20261223
COLUMNS = ('uuid', 'file', 'title', 'artist', 'album', 'album_artist', 'track_number', 'disc_number', 'year',
           'genre', 'category', 'duration_seconds', 'type')

# (artist, album, titles): what search-cases.json looks for, against the filler
KNOWN = [
    ('Aqua', 'Fishbowl', ['Doctor Smith', 'Turn Around', 'Candy Machine', 'My Oh Me']),
    ('Aqua', 'Remixes', ['Candy Machine (Club Mix)']),
    ('Aquafresco', 'Modules', [f'aqf-{i:03d}' for i in range(160)]),
    ('Aqua Timers', 'Hours', [f'Hour {i}' for i in range(60)]),
    ('Paneway', 'Lost in a Dark Aquarium', [f'Tank {i}' for i in range(27)]),
    ('Pale Ferry', 'The Dark Side of the Hill', ['Speak Up', 'Breathing', 'Clocks', 'Coins', 'Us and Others', 'Eclipses']),
    ('Pale Ferry', 'Animal Farm', ['Dogs Out', 'Sheep In']),
    ('Pale Ferry Tribute Band', 'Ferry Night', ['Coins']),
    ('Side Dish', 'Dark Matter', ['Hill', 'Pale']),
    ('Kick/Drum', 'T.N.T. (Live)', ["Don't Stop", 'Back in Slack']),
    ('Björk Ångström', 'Début', ['Jóga Class']),
    ('いきものたち', 'ハジマリノウタ', ['ありがとう', 'なくもんか']),
    (None, None, ['Aqua loose take']),
]

FIRST = 'The,Blue,Night,Red,Lost,Little,Black,Golden,Electric,Silent,Broken,Summer,Old,Wild,Paper,Glass,DJ,Dark,Holy,Young'.split(',')
SECOND = 'Rivers,Birds,Machine,Stones,Hearts,Orchestra,Brothers,Parade,Kids,Wolves,Radio,Garden,Engine,Ghosts,Sisters,Club,Theatre,Moons'.split(',')
WORDS = ('the a of in my your love night time world heart dream light fire rain blue dance sun moon road home water song '
         'city star river wind snow summer winter dead gold little big last first never always again alone away').split()
SYLLABLES = 'ka ri mo ta shi ne ru ve lo da qui zan bel or tis mar en pho gra du'.split()
GENRES = 'Rock,Pop,Techno,Trance,Jazz,Classical,Ambient,Folk'.split(',')
CATEGORIES = [f'cat-{i}' for i in range(24)]


def _rows_of(rng, artist, album, folder, titles, **extra):
    for n, title in enumerate(titles, 1):
        yield {'uuid': str(uuid.UUID(int=rng.getrandbits(128), version=4)),
               'file': f"{folder}/{n:02d} - {title.replace('/', '_')}.opus", 'title': title, 'artist': artist,
               'album': album, 'album_artist': artist, 'track_number': n, 'disc_number': None, 'year': None,
               'genre': 'Rock', 'category': 'known', 'duration_seconds': 120 + n, 'type': 'opus', **extra}


def copies_rows(rng, case):
    """The songs of one album-copies.json case."""
    for folder, titles in case['folders'].items():
        yield from _rows_of(rng, case['artist'], case['album'], folder, titles)


def load_copies():
    return json.loads((HERE / 'album-copies.json').read_text())['cases']


def _word_name(rng):
    return ''.join(rng.choice(SYLLABLES) for _ in range(rng.randint(2, 4))).capitalize()


def _filler(rng, count):
    artists = []
    for _ in range(max(20, count // 9)):
        name = f'{rng.choice(FIRST)} {rng.choice(SECOND)}' if rng.random() < .3 else _word_name(rng)
        artists.append(f'{name} {_word_name(rng)}' if rng.random() < .5 else name)
    made = 0
    while made < count:
        # paretovariate: a handful of artists get a great part of all songs
        artist = artists[min(int(rng.paretovariate(.6)) - 1, len(artists) - 1)] if rng.random() < .3 else rng.choice(artists)
        genre, category = rng.choice(GENRES), rng.choice(CATEGORIES)
        if rng.random() < .1:
            album, titles, copies = None, [' '.join(rng.choices(WORDS, k=3)).title()], 1
        else:
            album = ' '.join(rng.choices(WORDS, k=rng.randint(1, 4))).title()
            titles = [' '.join(rng.choices(WORDS, k=rng.randint(1, 5))).title() for _ in range(rng.randint(4, 16))]
            copies = rng.choices((1, 2, 3), (88, 9, 3))[0]
        for c in range(copies):
            folder = f'/lib/{category}{"-copy" * c}/{artist}/{album}' if album else f'/lib/{category}/loose/{made}'
            for row in _rows_of(rng, artist, album, folder, titles, genre=genre, category=category, year=rng.randint(1960, 2026)):
                if made >= count:
                    return
                made += 1
                yield row


def rows(count=2000):
    """Every row: the known albums and `count` filler songs."""
    rng = random.Random(SEED)
    for artist, album, titles in KNOWN:
        yield from _rows_of(rng, artist, album, f'/lib/known/{(artist or "loose").replace("/", "_")}/{album}', titles)
    for case in load_copies():
        yield from copies_rows(rng, case)
    yield from _filler(rng, count)


def insert(conn, songs):
    conn.execute('BEGIN')
    conn.executemany(f"INSERT INTO songs ({', '.join(COLUMNS)}) VALUES ({', '.join('?' * len(COLUMNS))})",
                     ([s[c] for c in COLUMNS] for s in songs))
    conn.execute('COMMIT')


def connect(path=':memory:'):
    """A database on the current schema, without songs."""
    conn = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
    conn.row_factory = sqlite3.Row
    db_mod.register_functions(conn)
    db_mod._run_migrations(conn)
    return conn


def build(path=':memory:', count=2000):
    conn = connect(path)
    insert(conn, rows(count))
    return conn


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('path')
    ap.add_argument('--songs', type=int, default=2000)
    ap.add_argument('--into', action='store_true', help='add the songs to the library in PATH')
    ap.add_argument('--remove', action='store_true', help='take them out of it again')
    args = ap.parse_args()
    if args.into or args.remove:
        conn = sqlite3.connect(args.path, timeout=30, isolation_level=None)
        if args.into:
            insert(conn, rows(args.songs))
        else:
            conn.execute("DELETE FROM songs WHERE file LIKE '/lib/%'")
        sys.exit()
    if Path(args.path).exists():
        sys.exit(f'{args.path} exists already')
    began = time.time()
    total = build(args.path, args.songs).execute('SELECT COUNT(*) FROM songs').fetchone()[0]
    print(f'{total} songs in {time.time() - began:.0f}s: {args.path}')
