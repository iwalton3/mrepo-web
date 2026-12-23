/**
 * Back and forward return to where a page was scrolled; a page opened anew starts at its top.
 *
 * Each history entry gets an id in history.state. An entry that already has one when it is reached
 * was visited before. Lists fill in after the route changes, so the position is held until the page
 * is tall enough and has settled, or until the user scrolls.
 */
const HOLD_MS = 4000;
const SETTLE_MS = 400;

/** @returns {Function} stop */
export function rememberScroll(scroller) {
    const places = new Map();
    let entry = null;
    let holding = false;
    let latest = 0;  // number of the last hold; only grows, so an old one never passes for it

    const arrive = () => {
        const known = history.state?.entry;
        entry = known ?? Math.random().toString(36).slice(2);
        if (!known) history.replaceState({ ...history.state, entry }, '');
        hold(places.get(entry) ?? 0);
    };

    const hold = (target) => {
        const mine = ++latest;
        holding = true;
        const started = performance.now();
        let since = null;
        const step = (now) => {
            if (!holding || latest !== mine) return;
            const there = Math.abs(scroller.scrollTop - target) < 2;
            if (!there) scroller.scrollTop = target;
            since = Math.abs(scroller.scrollTop - target) < 2 ? since ?? now : null;
            if (now - started > HOLD_MS || (since !== null && now - since > SETTLE_MS)) {
                holding = false;
                places.set(entry, scroller.scrollTop);
                return;
            }
            requestAnimationFrame(step);
        };
        scroller.scrollTop = target;
        requestAnimationFrame(step);
    };

    const onScroll = () => {
        // history.state is the new entry's before hashchange is delivered, and by then the page may
        // have emptied the old list, which scrolls it to 0
        if (!holding && history.state?.entry === entry) places.set(entry, scroller.scrollTop);
    };
    const onUser = () => { holding = false; };
    const userEvents = ['wheel', 'touchstart', 'pointerdown', 'keydown'];

    arrive();
    window.addEventListener('hashchange', arrive);
    scroller.addEventListener('scroll', onScroll, { passive: true });
    for (const e of userEvents) window.addEventListener(e, onUser, { passive: true, capture: true });

    return () => {
        holding = false;
        window.removeEventListener('hashchange', arrive);
        scroller.removeEventListener('scroll', onScroll);
        for (const e of userEvents) window.removeEventListener(e, onUser, { capture: true });
    };
}
