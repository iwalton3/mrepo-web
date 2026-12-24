/**
 * Whether somebody is signed in, as the server last said. The one place that knows: every answer that says so
 * comes through here (apiCall() and checkUser() in music-api.js). A session can end while the page is open, by a
 * new password for one; then 'session-ended' goes out, once. A visitor had none and is told nothing.
 */
let known = null;  // null: the server has not said yet
let endedAt = 0;

export const isSignedIn = () => known;
/** The user is being told about it at this moment */
export const justEnded = () => Date.now() - endedAt < 5000;

export function heard(signedIn) {
    const ended = known && !signedIn;
    known = signedIn;
    if (!ended) return;
    endedAt = Date.now();
    window.dispatchEvent(new CustomEvent('session-ended'));
}

/** The user signs out: that is no session which ended */
export function signingOut() {
    known = false;
}
