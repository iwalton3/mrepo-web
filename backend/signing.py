"""
Signed links: who holds one may play that one song without signing in.

For loop links (#/loopsong/<uuid>/?s=<sig>) and the songs of a shared playlist. A song's id is no secret: it
is made from the path of its file. A signature has no end date; a new auth.secret_key ends all of them.
"""

import base64
import hashlib
import hmac
from pathlib import PurePath

from flask import current_app


def sign_song(uuid) -> str:
    key = str(current_app.config['SECRET_KEY']).encode()
    mac = hmac.new(key, b'song link\0' + str(uuid).encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(mac[:18]).decode()


def is_signed(uuid, sig) -> bool:
    return isinstance(sig, str) and hmac.compare_digest(sign_song(uuid).encode(), sig.encode())


def for_a_visitor(song) -> dict:
    """A song as somebody without an account sees it: with its signature, without the path of its file"""
    shown = {**song, 'sig': sign_song(song['uuid'])}
    path = shown.pop('file', None)
    shown['title'] = shown.get('title') or PurePath(path or '').stem
    return shown
