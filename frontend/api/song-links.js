/**
 * Signatures of single songs, for a visitor who is not signed in: a loop link and a shared playlist bring
 * them, and the stream wants one (backend/signing.py). Signed in, none is needed.
 */
const sigs = new Map();

/** Keep the signatures of these songs, if they have any */
export function rememberSigs(songs) {
    for (const song of songs || []) if (song?.sig) sigs.set(song.uuid, song.sig);
}

/** `url` of this song's stream, signed if its signature is known */
export function signed(url, uuid) {
    const sig = sigs.get(uuid);
    return sig ? `${url}?s=${encodeURIComponent(sig)}` : url;
}
