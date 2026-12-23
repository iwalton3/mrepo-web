/** The app's <cl-toast>, moved to just above the player bar on screen. Null before the app renders. */
export function appToast() {
    const bar = [...document.querySelectorAll('.player-bar')].find((e) => e.getClientRects().length > 0);
    const top = bar ? bar.getBoundingClientRect().top : window.innerHeight;
    document.documentElement.style.setProperty('--toast-bottom', `${Math.max(0, Math.round(window.innerHeight - top))}px`);
    return document.querySelector('cl-toast');
}

/** A short message to the user. severity: success, info, warn or error. */
export function notify(text, severity = 'info') {
    appToast()?.show({ severity, summary: text });
}
