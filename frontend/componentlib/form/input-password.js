/**
 * InputPassword - Password input with visibility toggle and strength meter
 */
import { linked, resetLinked, isWritten } from '../../lib/utils.js';
import { defineComponent, html, when, each, boolProp, Component } from '../../lib/framework.js';

/**
 * @fires input - detail: { value }
 * @fires change - detail: { value }
 */
export class ClInputPassword extends Component {
    static props = {
        value: '',
        placeholder: '',
        disabled: false,
        required: false,
        minlength: 0,
        maxlength: 0,
        error: '',
        label: '',
        helptext: '',
        showStrength: false,    // Show password strength meter
        showToggle: true,       // Show visibility toggle button
        feedback: true          // Show feedback messages
    }

    constructor(props) {
        super(props);

        this.state = {
            // The user's value, until the page changes the prop
            value: linked(() => this.props.value || '', { deps: () => [this.props.value] }),
            internalError: '',
            passwordVisible: false
        };
    }

    handleInput(e) {
        if (!e.target) return;
        const value = e.target.value;
        this.state.value = value;
        this._typed = true;
        this.validateInput(value);

        this.emitInput(e, value);
        this.emitChange(e, value);
    }

    emitInput(e, value) {
        if (e && e.stopPropagation) {
            e.stopPropagation();
        }
        this.dispatchEvent(new CustomEvent('input', {
            bubbles: true,
            composed: true,
            detail: { value }
        }));
    }

    handleBlur(e) {
        if (!e.target) return;
        this.validateInput(e.target.value);
        if (!this._typed) return;
        this._typed = false;
        // change once more after typing, so a listener that wrote the field corrects it on
        // blur as 1.2's native-change re-send did. After the next render, and only while the
        // value is still the user's: sent at once it wrote back the text a page had just cleared
        // in its Tab keydown
        this.nextRender().then(() => {
            if (!isWritten(this.state, 'value')) return;
            this.emitChange(null, this.state.value);
            const field = this.querySelector('input');
            if (field && document.activeElement !== field) this.validateInput(field.value);
        });
    }

    handleChange(e) {
        // The native change only stops here: every keystroke already emitted
        // change with this value. Re-emitting it raced a page that cleared the
        // field in an Enter handler - the browser fires change right after that
        // keydown.
        if (e && e.stopPropagation) {
            e.stopPropagation();
        }
    }

    toggleVisibility() {
        this.state.passwordVisible = !this.state.passwordVisible;
    }

    validateInput(value) {
        if (boolProp(this.props.required) && !value) {
            this.state.internalError = 'This field is required';
            return false;
        }

        if (this.props.minlength && value.length < this.props.minlength) {
            this.state.internalError = `Minimum length is ${this.props.minlength}`;
            return false;
        }

        if (this.props.maxlength && value.length > this.props.maxlength) {
            this.state.internalError = `Maximum length is ${this.props.maxlength}`;
            return false;
        }

        this.state.internalError = '';
        return true;
    }

    /** Derived from the value: { strength: 0-100, label } (0 and '' when showStrength is off). */
    get strengthInfo() {
        const password = this.state.value;
        if (!boolProp(this.props.showStrength) || !password) return { strength: 0, label: '' };

        let score = 0;
        const checks = {
            length: password.length >= 8,
            lowercase: /[a-z]/.test(password),
            uppercase: /[A-Z]/.test(password),
            numbers: /[0-9]/.test(password),
            special: /[!@#$%^&*(),.?":{}|<>]/.test(password),
            longLength: password.length >= 12
        };

        if (checks.length) score += 1;
        if (checks.lowercase) score += 1;
        if (checks.uppercase) score += 1;
        if (checks.numbers) score += 1;
        if (checks.special) score += 1;
        if (checks.longLength) score += 1;

        return {
            strength: Math.min(100, (score / 6) * 100),
            label: score <= 2 ? 'Weak' : score <= 4 ? 'Medium' : 'Strong'
        };
    }

    getStrengthColor() {
        if (this.strengthInfo.strength <= 33) return 'var(--error-color, #dc3545)';
        if (this.strengthInfo.strength <= 66) return 'var(--warning-color, #ffc107)';
        return 'var(--success-color, #28a745)';
    }

    getFeedback() {
        if (!this.state.value || !boolProp(this.props.showStrength) || !boolProp(this.props.feedback)) {
            return [];
        }

        const feedback = [];
        const password = this.state.value;

        if (password.length < 8) {
            feedback.push('Use at least 8 characters');
        }
        if (!/[a-z]/.test(password)) {
            feedback.push('Add lowercase letters');
        }
        if (!/[A-Z]/.test(password)) {
            feedback.push('Add uppercase letters');
        }
        if (!/[0-9]/.test(password)) {
            feedback.push('Add numbers');
        }
        if (!/[!@#$%^&*(),.?":{}|<>]/.test(password)) {
            feedback.push('Add special characters');
        }

        return feedback.slice(0, 2); // Show max 2 suggestions
    }

    get strengthClass() {
        if (this.strengthInfo.strength <= 33) return 'weak';
        if (this.strengthInfo.strength <= 66) return 'medium';
        return 'strong';
    }

    // Drop the user's value(s): follow the page's props again
    reset(name) {
        resetLinked(this.state, name);
        // The field is written at the next render even when the value it follows
        // did not change - a reset in a change listener
        this.nextRender().then(() => {
            const field = this.querySelector('input');
            if (field && field.value !== String(this.state.value ?? '')) field.value = this.state.value ?? '';
        });
    }

    template() {
        const feedback = this.getFeedback();

        return html`
            <div class="cl-input-wrapper">
                ${when(this.props.label, html`
                    <label class="cl-label">
                        ${this.props.label}
                        ${when(boolProp(this.props.required), html`<span class="required">*</span>`)}
                    </label>
                `)}
                <div class="password-input-wrapper">
                    <input
                        type="${this.state.passwordVisible ? 'text' : 'password'}"
                        class="${(this.props.error || this.state.internalError) ? 'error' : ''}"
                        value="${this.state.value}"
                        placeholder="${this.props.placeholder}"
                        disabled="${boolProp(this.props.disabled)}"
                        on-input="handleInput"
                        on-change="handleChange"
                        on-blur="handleBlur">
                    ${when(boolProp(this.props.showToggle), html`
                        <button
                            type="button"
                            class="toggle-btn"
                            tabindex="-1"
                            on-click="toggleVisibility"
                            title="${this.state.passwordVisible ? 'Hide password' : 'Show password'}">
                            ${when(this.state.passwordVisible,
                                html`<svg class="eye-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`,
                                html`<svg class="eye-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`
                            )}
                        </button>
                    `)}
                </div>
                ${when(boolProp(this.props.showStrength) && this.state.value, html`
                    <div class="strength-meter">
                        <div class="strength-bar">
                            <div
                                class="strength-fill ${this.strengthClass}"
                                style="width: ${this.strengthInfo.strength}%;">
                            </div>
                        </div>
                        <span class="strength-label ${this.strengthClass}">
                            ${this.strengthInfo.label}
                        </span>
                    </div>
                `)}
                ${when(feedback.length > 0 && !(this.props.error || this.state.internalError), html`
                    <div class="feedback-list">
                        ${each(feedback, f => html`
                            <small class="feedback-item">${f}</small>
                        `, f => f)}
                    </div>
                `)}
                ${when(this.props.helptext && !(this.props.error || this.state.internalError) && feedback.length === 0, html`
                    <small class="help-text">${this.props.helptext}</small>
                `)}
                ${when(this.props.error || this.state.internalError, html`
                    <small class="error-text">${this.props.error || this.state.internalError}</small>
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

        .password-input-wrapper {
            position: relative;
            display: flex;
            align-items: stretch;
        }

        input {
            flex: 1;
            font-family: inherit;
            font-size: 14px;
            padding: 10px 12px;
            padding-right: 40px;
            border: 1px solid var(--input-border, #ced4da);
            border-radius: 4px;
            background: var(--input-bg, #fff);
            color: var(--text-color, #333);
            transition: all 0.2s;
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

        .toggle-btn {
            position: absolute;
            right: 8px;
            top: 50%;
            transform: translateY(-50%);
            background: none;
            border: none;
            cursor: pointer;
            padding: 4px;
            opacity: 0.6;
            transition: opacity 0.2s;
            display: flex;
            align-items: center;
            justify-content: center;
        }

        .toggle-btn:hover {
            opacity: 1;
        }

        .eye-icon {
            width: 18px;
            height: 18px;
            color: var(--text-muted, #6c757d);
        }

        .strength-meter {
            display: flex;
            align-items: center;
            gap: 8px;
            margin-top: 4px;
        }

        .strength-bar {
            flex: 1;
            height: 4px;
            background: var(--input-border, #e9ecef);
            border-radius: 2px;
            overflow: hidden;
        }

        .strength-fill {
            height: 100%;
            transition: width 0.3s, background-color 0.3s;
        }

        .strength-fill.weak {
            background-color: var(--error-color, #dc3545);
        }

        .strength-fill.medium {
            background-color: var(--warning-color, #ffc107);
        }

        .strength-fill.strong {
            background-color: var(--success-color, #28a745);
        }

        .strength-label {
            font-size: 11px;
            font-weight: 600;
            min-width: 50px;
        }

        .strength-label.weak {
            color: var(--error-color, #dc3545);
        }

        .strength-label.medium {
            color: var(--warning-color, #856404);
        }

        .strength-label.strong {
            color: var(--success-color, #28a745);
        }

        .feedback-list {
            display: flex;
            flex-direction: column;
            gap: 2px;
        }

        .feedback-item {
            font-size: 11px;
            color: var(--text-muted, #6c757d);
        }

        .feedback-item::before {
            content: "\\2022  ";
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

export default defineComponent('cl-input-password', ClInputPassword);
