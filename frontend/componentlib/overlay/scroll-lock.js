/**
 * One body scroll lock shared by every modal overlay (cl-dialog, cl-sidebar).
 * Counted: the first lock saves body's overflow, the last release restores it,
 * so closing one of two stacked modals leaves the page locked under the other.
 */
let holders = 0;
let saved = '';

/** Lock body scroll; returns a release function, safe to call more than once. */
export function lockBodyScroll() {
    if (holders++ === 0) {
        saved = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
    }
    let released = false;
    return () => {
        if (released) return;
        released = true;
        if (--holders === 0) document.body.style.overflow = saved;
    };
}
