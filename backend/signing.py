"""
Signed addresses: who has one may play that one song without signing in. A song's id is no secret: it is made
from the path of its file. Two kinds, and neither passes for the other:

- of a loop link (#/loopsong/<uuid>/?s=), made by a user for one song: it has no end.
- of a song in a shared playlist, "<end>.<signature>": it ends by itself. The page gets a new one from the
  playlist's link (playlists_song_address), as long as the playlist is shared and has the song.

A new auth.secret_key ends all of them.
"""

import base64
import hashlib
import hmac
import time
from pathlib import PurePath

from flask import current_app

# How long a song can still be played after its playlist is no longer shared. The page renews far
# earlier, see frontend/api/song-links.js
SHARED_SECONDS = 6 * 3600


def _mac(text) -> str:
    key = str(current_app.config['SECRET_KEY']).encode()
    return base64.urlsafe_b64encode(hmac.new(key, text.encode(), hashlib.sha256).digest()[:18]).decode()


def _same(mac, sig) -> bool:
    return hmac.compare_digest(mac.encode(), sig.encode())


def sign_song(uuid) -> str:
    return _mac(f'song link\0{uuid}')


def is_signed(uuid, sig) -> bool:
    return isinstance(sig, str) and _same(sign_song(uuid), sig)


def _sign_until(uuid, end) -> str:
    return f'{end}.' + _mac(f'shared song\0{end}\0{uuid}')


def sign_shared_song(uuid) -> str:
    return _sign_until(uuid, int(time.time()) + SHARED_SECONDS)


def may_play(uuid, sig) -> bool:
    """With either kind"""
    if not isinstance(sig, str):
        return False
    end = sig.partition('.')[0]
    return is_signed(uuid, sig) or _same(_sign_until(uuid, end), sig) and int(end) > time.time()


def for_a_visitor(song, sig) -> dict:
    """A song as somebody without an account sees it: with its signature, without the path of its file"""
    shown = {**song, 'sig': sig}
    path = shown.pop('file', None)
    shown['title'] = shown.get('title') or PurePath(path or '').stem
    return shown
