/**
 * TextArea - Multi-line text input with auto-resize option
 *
 * Accessibility features:
 * - Proper label association via id/for attributes
 * - aria-describedby for error messages
 * - aria-invalid for error state
 * - aria-required for required fields
 */
import { defineComponent, html, when, boolProp, Component } from '../../lib/framework.js';
import { linked, resetLinked, isWritten } from '../../lib/utils.js';

// Counter for unique IDs
let textareaIdCounter = 0;

/**
 * @fires change - detail: { value }
 */
export class ClTextarea extends Component {
    static props = {
        value: '',
        placeholder: '',
        disabled: false,
        required: false,
        rows: 3,
        autoresize: false,
        maxlength: 0,
        label: '',
        error: '',
        showcount: false
    }

    constructor(props) {
        super(props);

        this.state = {
            // The user's value, until the page changes the prop. The field is bound to the
            // page's value, not this: typing must not write the field, or a change
            // listener's write to it is overwritten until blur (1.2 never wrote it)
            value: linked(() => this.props.value || '', { deps: () => [this.props.value] }),
            textareaId: `cl-textarea-${++textareaIdCounter}`
        };
    }

    handleInput(e) {
        const value = e.target.value;
        this.state.value = value;
        this._typed = true;

        if (boolProp(this.props.autoresize)) {
            this.resizeTextarea(e.target);
        }

        this.emitChange(e, value);
    }

    // Swallow the native change: x-model would get an event with no detail.value.
    // Not re-sent - handleInput already emitted this value, and a re-send after a
    // page's Tab keydown cleared the state wrote the typed text back
    handleChange(e) {
        if (e && e.stopPropagation) e.stopPropagation();
    }

    // change once more after typing, after the next render and only while the value is still
    // the user's - as cl-input-text's handleBlur
    handleBlur() {
        if (!this._typed) return;
        this._typed = false;
        this.nextRender().then(() => { if (isWritten(this.state, 'value')) this.emitChange(null, this.state.value); });
    }

    // Drop the user's value: follow the page's prop again
    reset(name) {
        resetLinked(this.state, name);
        // The field is written at the next render even when the value it follows
        // did not change - a reset in a change listener
        this.nextRender().then(() => {
            const field = this.querySelector('textarea');
            if (field && field.value !== String(this.state.value ?? '')) field.value = this.state.value ?? '';
            if (field && boolProp(this.props.autoresize)) this.resizeTextarea(field);
        });
    }

    resizeTextarea(textarea) {
        textarea.style.height = 'auto';
        textarea.style.height = textarea.scrollHeight + 'px';
    }

    afterRender() {
        if (boolProp(this.props.autoresize) && this.refs.textarea) {
            this.resizeTextarea(this.refs.textarea);
        }
    }

    template() {
        const charCount = this.state.value.length;
        const showCounter = boolProp(this.props.showcount) || this.props.maxlength > 0;
        const textareaId = this.state.textareaId;
        const errorId = `${textareaId}-error`;
        const hasError = !!this.props.error;

        return html`
            <div class="cl-input-wrapper">
                ${when(this.props.label, html`
                    <label class="cl-label" for="${textareaId}">
                        ${this.props.label}
                        ${when(boolProp(this.props.required), html`<span class="required" aria-hidden="true">*</span>`)}
                    </label>
                `)}
                <textarea
                    ref="textarea"
                    id="${textareaId}"
                    class="${this.props.error ? 'error' : ''}"
                    rows="${this.props.rows}"
                    placeholder="${this.props.placeholder}"
                    disabled="${boolProp(this.props.disabled)}"
                    maxlength="${this.props.maxlength || ''}"
                    aria-required="${boolProp(this.props.required) ? 'true' : undefined}"
                    aria-invalid="${hasError ? 'true' : undefined}"
                    aria-describedby="${hasError ? errorId : undefined}"
                    on-input="handleInput"
                    value="${this.props.value || ''}"
                    on-change="handleChange"
                    on-blur="handleBlur"></textarea>
                ${when(showCounter, html`
                    <small class="char-count" aria-live="polite">
                        ${charCount}${this.props.maxlength ? ` / ${this.props.maxlength}` : ''}
                    </small>
                `)}
                ${when(this.props.error, html`
                    <small class="error-text" id="${errorId}" role="alert">${this.props.error}</small>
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

        textarea {
            font-family: inherit;
            font-size: 14px;
            padding: 10px 12px;
            border: 1px solid var(--input-border, #ced4da);
            border-radius: 4px;
            background: var(--input-bg, #fff);
            color: var(--text-color, #333);
            resize: vertical;
            transition: all 0.2s;
        }

        textarea:focus {
            outline: none;
            border-color: var(--primary-color, #007bff);
            box-shadow: 0 0 0 3px rgba(0, 123, 255, 0.1);
        }

        textarea:disabled {
            background: var(--disabled-bg, #e9ecef);
            cursor: not-allowed;
            opacity: 0.6;
        }

        textarea.error {
            border-color: var(--error-color, #dc3545);
        }

        .char-count {
            font-size: 12px;
            color: var(--text-muted, #6c757d);
            text-align: right;
        }

        .error-text {
            font-size: 12px;
            color: var(--error-color, #dc3545);
        }
    `
}

export default defineComponent('cl-textarea', ClTextarea);
