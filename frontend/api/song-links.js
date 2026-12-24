/**
 * Signatures of single songs, for a visitor who is not signed in: the stream wants one (backend/signing.py).
 * A loop link brings one that has no end. The ones of a shared playlist end by themselves, and playlists.renewSig()
 * asks for a new one before that, by the playlist's link. Signed in, none is needed.
 */
const sigs = new Map();  // uuid -> { sig, shares: the links that gave it, newest first, or null: it has no end; at: when it was new }
const RENEW_AFTER = 3600 * 1000;  // far before SHARED_SECONDS, which also has to cover the length of a song

/**
 * Keep the signatures of these songs, if they have any.
 * at: when they came from the server. Not known for a stored queue: they are renewed before they are used.
 */
export function rememberSigs(songs, at = 0) {
    for (const { uuid, sig, share } of songs || []) {
        const old = sigs.get(uuid);
        if (!sig || (old && !old.shares)) continue;  // one without an end is there: none is better
        if (!share) sigs.set(uuid, { sig, shares: null, at });
        else if (old?.at > at) old.shares = [...new Set([...old.shares, share])];
        else sigs.set(uuid, { sig, shares: [...new Set([share, ...old?.shares || []])], at });
    }
}

/** `url` of this song's stream, signed if its signature is known */
export function signed(url, uuid) {
    const known = sigs.get(uuid);
    return known ? `${url}?s=${encodeURIComponent(known.sig)}` : url;
}

export const isSignedSong = (uuid) => sigs.has(uuid);

/** The signature of a loop link to this song, if one was opened */
export function lastingSig(uuid) {
    const known = sigs.get(uuid);
    return known && !known.shares ? known.sig : null;
}

/** The playlists' links to ask for a new signature, one after the other, if this song's is due */
export function sharesToRenew(uuid) {
    const known = sigs.get(uuid);
    return known?.shares && Date.now() - known.at > RENEW_AFTER ? known.shares : null;
}
