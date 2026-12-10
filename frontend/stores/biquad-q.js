/**
 * Set a BiquadFilterNode's Q from a linear Q factor. Call after setting `type`.
 *
 * Web Audio reads Q in dB for lowpass and highpass and as a linear factor for
 * every other type (shelves ignore it). EQ bands carry linear Q, as Equalizer
 * APO files do, so writing band.q straight to a lowpass gave linear Q 10^(q/20):
 * 0.707 became ~1.085, a +1.7 dB peak at the corner.
 */
export function setBiquadQ(filter, q) {
    filter.Q.value = filter.type === 'lowpass' || filter.type === 'highpass'
        ? 20 * Math.log10(Math.max(q, 1e-4))
        : q;
}
