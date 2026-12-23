/** The app's <cl-toast>, moved to just above the player bar on screen, else the tabs. Null before the app renders. */
export function appToast() {
    const bar = [...document.querySelectorAll('.player-bar')].find((e) => e.getClientRects().length > 0);
    // Now Playing and the Visualizer have a bar of their own and no dock, so the bar comes first
    document.documentElement.style.setProperty('--toast-bottom', bar
        ? `${Math.max(0, Math.round(window.innerHeight - bar.getBoundingClientRect().top))}px`
        : 'var(--dock-h)');
    return document.querySelector('cl-toast');
}

/** A short message to the user. severity: success, info, warn or error. */
export function notify(text, severity = 'info') {
    appToast()?.show({ severity, summary: text });
}
