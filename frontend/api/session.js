/**
 * Whether somebody is signed in, as the server last said. The one place that knows: every answer that says so
 * comes through here (apiCall() and checkUser() in music-api.js). A session can end while the page is open, by a
 * new password for one; then 'session-ended' goes out, once. A visitor had none and is told nothing.
 */
let known = null;  // null: the server has not said yet
let endedAt = 0;
const HAD_USER = 'music-had-user';

export const isSignedIn = () => known;
/** Whether somebody is signed in, or was once, as far as this browser has written it down. Ask offlineDb.everSignedIn() */
export const hadUser = () => known || localStorage.getItem(HAD_USER) === 'true';
/** The user is being told about it at this moment */
export const justEnded = () => Date.now() - endedAt < 5000;

export function heard(signedIn) {
    const ended = known && !signedIn;
    known = signedIn;
    if (known) try { localStorage.setItem(HAD_USER, 'true'); } catch (e) { /* no room: the stored playlists tell as well */ }
    if (!ended) return;
    endedAt = Date.now();
    window.dispatchEvent(new CustomEvent('session-ended'));
}

/** The user signs out: that is no session which ended */
export function signingOut() {
    known = false;
}
