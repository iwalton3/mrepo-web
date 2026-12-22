/**
 * InputMask - Masked input component for formatted data entry
 * Supports phone numbers, SSN, dates, credit cards, and custom masks
 *
 * Mask characters:
 *   9 = digit (0-9)
 *   a = letter (a-z, A-Z)
 *   * = alphanumeric
 */
import { linked, resetLinked } from '../../lib/utils.js';
import { defineComponent, html, when, boolProp, Component, watch } from '../../lib/framework.js';

/**
 * @fires input - detail: { value }
 * @fires change - detail: { value }
 */
export class ClInputMask extends Component {
    static props = {
        value: '',
        mask: '',           // e.g., '(999) 999-9999' for phone, '999-99-9999' for SSN
        placeholder: '',
        slotChar: '_',      // Character shown in unfilled positions
        disabled: false,
        required: false,
        error: '',
        label: '',
        helptext: '',
        autoClear: false,   // Clear incomplete values on blur
        unmask: false,      // If true, emits raw value without mask characters
        hideError: false    // If true, don't show internal validation errors (for parent-controlled validation)
    }

    // The buffer is the editing draft. The value is written when a complete
    // (or empty) value is emitted as change - when x-model writes - and the
    // buffer is rebuilt whenever the value changes (a watcher while mounted).
    constructor(props) {
        super(props);

        this.state = {
            // The user's value, until the page changes the prop
            value: linked(() => this.props.value),
            internalError: '',
            buffer: [],         // Array of entered characters (only user input, no literals)
            focused: false
        };
        this._seededFrom = null;
        // state.value is not installed until the constructor returns: seed from the prop
        this.reconcileDraft(props.value);
    }

    // The buffer is the draft: it depends on value, mask and unmask, and is
    // re-seeded only when one of them changed AND it no longer stands for the
    // value; mounted() covers a change made while detached.

    propsChanged(prop) {
        if (prop === 'mask' || prop === 'unmask') this.reconcileDraft();
    }

    mounted() {
        this.reconcileDraft();
        this._stopValue = watch(() => this.state.value, () => this.reconcileDraft());
    }

    unmounted() {
        this._stopValue();
    }

    // Drop the user's value: follow the page's prop again
    reset(name) {
        resetLinked(this.state, name);
        // A complete draft, or an emptied one, that no longer stands for the value (a change
        // listener that rejected it) is re-seeded at the next render even when the value did not
        // change; a partial one stays, as documented. The user has left the field (blur
        // validated the rejected draft before change fired), so validate what it shows now
        this.nextRender().then(() => {
            const filled = this.state.buffer.filter(c => c).length;
            const value = this.state.value;
            const emptied = filled === 0 && (value || value === 0);
            if ((emptied || filled === this.state.buffer.length) && !this.draftStandsForValue()) {
                this.reseedDraft();
                if (!this.state.focused && !boolProp(this.props.hideError)) this.validateInput();
            }
        });
    }

    _inputs(v = this.state.value) {
        return [v, this.props.mask, boolProp(this.props.unmask)];
    }

    // `value`: the constructor passes the prop (state.value is not installed yet)
    reconcileDraft(value = this.state.value) {
        const now = this._inputs(value);
        const was = this._seededFrom;
        if (was && now.every((v, i) => v === was[i])) return;
        this._seededFrom = now;
        if (!was || !this.draftStandsForValue(value)) this.reseedDraft(value);
    }

    draftStandsForValue(v = this.state.value) {
        if (this.state.buffer.length !== this.getPlaceholderPositions().length) return false;
        const emitted = boolProp(this.props.unmask) ? this.getRawValue() : this.getMaskedValue();
        return emitted === ((!v && v !== 0) ? '' : String(v));
    }

    reseedDraft(v = this.state.value) {
        this._seededFrom = this._inputs(v);
        this.initBuffer();
        if (v || v === 0) this.setValueFromProp(v);
        // A value from outside replaces whatever the user left (e.g. a calendar
        // pick after incomplete manual entry)
        const filled = this.state.buffer.filter(c => c).length;
        if (filled === this.state.buffer.length || filled === 0) this.state.internalError = '';
    }

    // Mask character definitions
    getMaskDef(char) {
        const defs = {
            '9': /\d/,
            'a': /[a-zA-Z]/,
            '*': /[a-zA-Z0-9]/
        };
        return defs[char];
    }

    isMaskChar(char) {
        return ['9', 'a', '*'].includes(char);
    }

    // Get array of placeholder positions in the mask
    getPlaceholderPositions() {
        const positions = [];
        const mask = this.props.mask || '';
        for (let i = 0; i < mask.length; i++) {
            if (this.isMaskChar(mask[i])) {
                positions.push(i);
            }
        }
        return positions;
    }

    initBuffer() {
        const positions = this.getPlaceholderPositions();
        this.state.buffer = new Array(positions.length).fill('');
    }

    setValueFromProp(value) {
        if (!value && value !== 0) {
            this.initBuffer();
            return;
        }

        // Ensure value is a string (x-model may convert numeric strings to numbers)
        value = String(value);

        // Extract only the raw characters from the value
        const mask = this.props.mask || '';
        const positions = this.getPlaceholderPositions();
        const buffer = [];

        let valueIdx = 0;
        for (let i = 0; i < mask.length && valueIdx < value.length; i++) {
            if (this.isMaskChar(mask[i])) {
                // This is a placeholder position
                const char = value[valueIdx];
                const def = this.getMaskDef(mask[i]);
                if (def && def.test(char)) {
                    buffer.push(char);
                }
                valueIdx++;
            } else {
                // This is a literal - skip if it matches
                if (value[valueIdx] === mask[i]) {
                    valueIdx++;
                }
            }
        }

        // Pad buffer to correct length
        while (buffer.length < positions.length) {
            buffer.push('');
        }

        this.state.buffer = buffer;
    }

    // Get raw value (just the user-entered characters)
    getRawValue() {
        return this.state.buffer.filter(c => c).join('');
    }

    // Get masked value
    getMaskedValue() {
        if (!this.state.buffer.some(c => c)) return '';   // not the mask's leading literals
        const mask = this.props.mask || '';
        let result = '';
        let bufferIdx = 0;

        for (let i = 0; i < mask.length; i++) {
            if (this.isMaskChar(mask[i])) {
                const char = this.state.buffer[bufferIdx] || '';
                if (char) {
                    result += char;
                } else {
                    break; // Stop at first empty position
                }
                bufferIdx++;
            } else {
                result += mask[i];
            }
        }

        return result;
    }

    // Convert buffer index to display position
    bufferIdxToDisplayPos(bufferIdx) {
        const mask = this.props.mask || '';
        let pos = 0;
        let bIdx = 0;

        for (let i = 0; i < mask.length; i++) {
            if (bIdx >= bufferIdx) {
                return pos;
            }
            if (this.isMaskChar(mask[i])) {
                bIdx++;
            }
            pos++;
        }

        return pos;
    }

    // Convert display position to buffer index
    displayPosToBufferIdx(displayPos) {
        const mask = this.props.mask || '';
        let bufferIdx = 0;

        for (let i = 0; i < displayPos && i < mask.length; i++) {
            if (this.isMaskChar(mask[i])) {
                bufferIdx++;
            }
        }

        return bufferIdx;
    }

    // Find next empty buffer position
    getNextEmptyBufferIdx() {
        for (let i = 0; i < this.state.buffer.length; i++) {
            if (!this.state.buffer[i]) {
                return i;
            }
        }
        return this.state.buffer.length;
    }

    handleInput(e) {
        // Typing is handled in keydown. What reaches here bypassed it (paste,
        // drop, IME): take the text through the mask and show the result. The
        // field is written here because an unchanged buffer re-renders nothing.
        const before = this.getRawValue();
        this.bufferFromText(e.target.value);
        e.target.value = this.displayValue;
        if (this.getRawValue() !== before) this.emitInput();
    }

    // Walk free text against the mask by position: a literal consumes the next
    // char only if it is that literal (a "1" typed under a "+1" mask is a digit),
    // a placeholder skips chars it does not accept. Unlike setValueFromProp,
    // a rejected char is skipped, not left as a gap.
    bufferFromText(text) {
        const mask = this.props.mask || '';
        const chars = [...String(text)].filter(c => c !== this.props.slotChar);
        const buffer = [];
        for (const m of mask) {
            if (!this.isMaskChar(m)) {
                if (chars[0] === m) chars.shift();
                continue;
            }
            const def = this.getMaskDef(m);
            while (chars.length && !(def && def.test(chars[0]))) chars.shift();
            buffer.push(chars.length ? chars.shift() : '');
        }
        this.state.buffer = buffer;
    }

    handleKeyDown(e) {
        const input = e.target;
        const cursorPos = input.selectionStart;
        const mask = this.props.mask || '';

        // Convert cursor position to buffer index
        let bufferIdx = this.displayPosToBufferIdx(cursorPos);

        if (e.key === 'Backspace') {
            e.preventDefault();

            if (bufferIdx > 0) {
                // Delete previous character in buffer
                const newBuffer = [...this.state.buffer];
                newBuffer[bufferIdx - 1] = '';
                this.state.buffer = newBuffer;

                // Move cursor back
                const newPos = this.bufferIdxToDisplayPos(bufferIdx - 1);
                this.updateInputAndCursor(input, newPos);
                this.emitInput();
            }
        } else if (e.key === 'Delete') {
            e.preventDefault();

            if (bufferIdx < this.state.buffer.length) {
                const newBuffer = [...this.state.buffer];
                newBuffer[bufferIdx] = '';
                this.state.buffer = newBuffer;

                this.updateInputAndCursor(input, cursorPos);
                this.emitInput();
            }
        } else if (e.key === 'ArrowLeft') {
            // Allow default behavior
        } else if (e.key === 'ArrowRight') {
            // Allow default behavior
        } else if (e.key === 'Tab') {
            // Allow default behavior
        } else if (e.key === 'Home' || e.key === 'End') {
            // Allow default behavior
        } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();

            // Find the buffer position to insert at
            // If cursor is at a filled position, find next empty
            let insertIdx = bufferIdx;
            if (insertIdx >= this.state.buffer.length) {
                insertIdx = this.getNextEmptyBufferIdx();
            }

            if (insertIdx < this.state.buffer.length) {
                // Find the mask character for this position
                const positions = this.getPlaceholderPositions();
                const maskPos = positions[insertIdx];
                const maskChar = mask[maskPos];
                const def = this.getMaskDef(maskChar);

                if (def && def.test(e.key)) {
                    const newBuffer = [...this.state.buffer];
                    newBuffer[insertIdx] = e.key;
                    this.state.buffer = newBuffer;

                    // Move cursor to next position
                    const nextPos = this.bufferIdxToDisplayPos(insertIdx + 1);
                    this.updateInputAndCursor(input, nextPos);
                    this.emitInput();
                }
            }
        }
    }

    updateInputAndCursor(input, cursorPos) {
        // Don't set input.value directly - let the reactive template handle it
        // Just set cursor position after the render completes
        setTimeout(() => {
            input.setSelectionRange(cursorPos, cursorPos);
        }, 0);
    }

    handleFocus(e) {
        this.state.focused = true;

        // Position cursor at first empty slot after render
        setTimeout(() => {
            const input = e.target;
            // Don't set input.value - let the reactive template handle it
            const nextEmpty = this.getNextEmptyBufferIdx();
            const cursorPos = this.bufferIdxToDisplayPos(nextEmpty);
            input.setSelectionRange(cursorPos, cursorPos);
        }, 0);
    }

    handleBlur(e) {
        this.state.focused = false;

        // Skip internal validation if hideError is true (parent handles validation)
        if (!boolProp(this.props.hideError)) {
            this.validateInput();
        }

        // Clear incomplete value if autoClear is enabled
        if (boolProp(this.props.autoClear)) {
            const filledCount = this.state.buffer.filter(c => c).length;
            if (filledCount > 0 && filledCount < this.state.buffer.length) {
                this.initBuffer();
            }
        }

        // Always emit change on blur (emitChange only fires if value is complete)
        this.emitChange();
    }

    validateInput() {
        const filledCount = this.state.buffer.filter(c => c).length;
        const totalCount = this.state.buffer.length;

        if (boolProp(this.props.required) && filledCount === 0) {
            this.state.internalError = 'This field is required';
            return false;
        }

        if (filledCount > 0 && filledCount < totalCount) {
            this.state.internalError = 'Please complete the field';
            return false;
        }

        this.state.internalError = '';
        return true;
    }

    /**
     * Emit input event - fires on every keystroke for live updates
     */
    emitInput() {
        const value = boolProp(this.props.unmask) ? this.getRawValue() : this.getMaskedValue();

        this.dispatchEvent(new CustomEvent('input', {
            bubbles: true,
            composed: true,
            detail: { value }
        }));
    }

    /**
     * Emit change event - only fires when value is complete
     */
    emitChange() {
        const filledCount = this.state.buffer.filter(c => c).length;
        const totalCount = this.state.buffer.length;

        // Only emit change for complete values (all filled or all empty)
        if (filledCount === totalCount || filledCount === 0) {
            const value = boolProp(this.props.unmask) ? this.getRawValue() : this.getMaskedValue();
            this.state.value = value;   // the buffer already stands for it

            this.dispatchEvent(new CustomEvent('change', {
                bubbles: true,
                composed: true,
                detail: { value }
            }));
        }
    }

    getPlaceholder() {
        if (this.props.placeholder) return this.props.placeholder;
        // Show mask with slot chars as placeholder
        const mask = this.props.mask || '';
        let result = '';
        for (let i = 0; i < mask.length; i++) {
            if (this.isMaskChar(mask[i])) {
                result += this.props.slotChar;
            } else {
                result += mask[i];
            }
        }
        return result;
    }

    // Build display string from buffer
    get displayValue() {
        const mask = this.props.mask || '';
        const slotChar = this.props.slotChar;
        let result = '';
        let bufferIdx = 0;

        for (let i = 0; i < mask.length; i++) {
            if (this.isMaskChar(mask[i])) {
                const char = this.state.buffer[bufferIdx] || '';
                result += char || (this.state.focused ? slotChar : '');
                bufferIdx++;
            } else {
                // Not focused: a literal shows when content follows it or the slot before it is
                // filled - what emitInput sends ("12/"), not every later separator ("12//")
                const filledBefore = bufferIdx > 0 && !!this.state.buffer[bufferIdx - 1];
                const hasContentAfter = this.state.buffer.slice(bufferIdx).some(c => c);
                if (this.state.focused || filledBefore || hasContentAfter) {
                    result += mask[i];
                }
            }
        }

        return result;
    }

    template() {
        // When hideError is true, only use parent-provided error (not internal)
        const error = boolProp(this.props.hideError) ? this.props.error : (this.props.error || this.state.internalError);
        const hasError = !!error;
        const displayValue = this.displayValue;

        return html`
            <div class="cl-input-wrapper">
                ${when(this.props.label, html`
                    <label class="cl-label">
                        ${this.props.label}
                        ${when(boolProp(this.props.required), html`<span class="required">*</span>`)}
                    </label>
                `)}
                <input
                    type="text"
                    part="input"
                    class="${hasError ? 'error' : ''}"
                    value="${displayValue}"
                    placeholder="${this.getPlaceholder()}"
                    disabled="${boolProp(this.props.disabled)}"
                    on-input="handleInput"
                    on-keydown="handleKeyDown"
                    on-focus="handleFocus"
                    on-blur="handleBlur">
                ${when(this.props.helptext && !hasError, html`
                    <small class="help-text">${this.props.helptext}</small>
                `)}
                ${when(hasError && !boolProp(this.props.hideError), html`
                    <small class="error-text">${error}</small>
                `)}
            </div>
        `;
    }

    static styles = /*css*/`
        :host {
            display: block;
        }

        .cl-input-wrapper {
            display: flex;
            flex-direction: column;
            gap: 4px;
        }

        .cl-label {
            font-size: 14px;
            font-weight: 500;
            color: var(--text-color, #333);
        }

        .required {
            color: var(--error-color, #dc3545);
        }

        input {
            font-family: inherit;
            font-size: 14px;
            padding: 10px 12px;
            border: 1px solid var(--input-border, #ced4da);
            border-radius: 4px;
            background: var(--input-bg, #fff);
            color: var(--text-color, #333);
            transition: all 0.2s;
            letter-spacing: 1px;
        }

        input:focus {
            outline: none;
            border-color: var(--primary-color, #007bff);
            box-shadow: 0 0 0 3px rgba(0, 123, 255, 0.1);
        }

        input:disabled {
            background: var(--disabled-bg, #e9ecef);
            cursor: not-allowed;
            opacity: 0.6;
        }

        input.error {
            border-color: var(--error-color, #dc3545);
        }

        input.error:focus {
            box-shadow: 0 0 0 3px rgba(220, 53, 69, 0.1);
        }

        .help-text {
            font-size: 12px;
            color: var(--text-muted, #6c757d);
        }

        .error-text {
            font-size: 12px;
            color: var(--error-color, #dc3545);
        }
    `
}

export default defineComponent('cl-input-mask', ClInputMask);
