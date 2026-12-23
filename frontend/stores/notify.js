/** A short message to the user, in the app's <cl-toast>. severity: success, info, warning or error. */
export function notify(text, severity = 'info') {
    document.querySelector('cl-toast')?.show({ severity, summary: text });
}
