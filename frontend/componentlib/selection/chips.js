/**
 * Chips - Tag input component
 */
import { linked, resetLinked } from '../../lib/utils.js';
import { defineComponent, html, when, each, boolProp, Component } from '../../lib/framework.js';

/**
 * @fires change - detail: { value } - array of chip values
 */
export class ClChips extends Component {
    static props = {
        value: [],
        placeholder: 'Add item...',
        disabled: false,
        label: '',
        max: 0,
        allowduplicates: false,
        separator: ','
    }

    constructor(props) {
        super(props);

        this.state = {
            value: linked(() => Array.isArray(this.props.value) ? this.props.value : [], { deps: () => [this.props.value] }),
            inputValue: ''
        };
    }

    handleKeyDown(e) {
        if (e.key === 'Enter' || e.key === this.props.separator) {
            e.preventDefault();
            this.addChip();
        } else if (e.key === 'Backspace' && !this.state.inputValue) {
            this.removeLastChip();
        }
    }

    // Drop the user's value: follow the page's prop again
    reset(name) { resetLinked(this.state, name); }

    handleInput(e) {
        let value = e.target.value;

        // Check for separator
        if (value.includes(this.props.separator)) {
            const parts = value.split(this.props.separator);
            value = parts.pop() || '';

            // Add all parts as chips
            parts.forEach(part => {
                const trimmed = part.trim();
                if (trimmed) {
                    this.addChipValue(trimmed);
                }
            });
        }

        this.state.inputValue = value;
        // inputValue may already equal value ('' after pasting "a,b,"), and then the
        // value= binding does not re-run (rule 1): clear the separators ourselves.
        if (e.target.value !== value) e.target.value = value;
    }

    handleBlur() {
        if (this.state.inputValue.trim()) {
            this.addChip();
        }
    }

    handleChange(e) {
        // Stop the native change event from bubbling up
        // This prevents x-model from receiving the native event (which lacks detail.value)
        if (e && e.stopPropagation) {
            e.stopPropagation();
        }
        // Emit proper change event with current chips value
        this.emitChange(e, this.state.value);
    }

    addChip() {
        const value = this.state.inputValue.trim();
        if (value) {
            this.addChipValue(value);
            this.state.inputValue = '';
        }
    }

    addChipValue(value) {
        const currentValue = this.state.value;

        // Check duplicates
        if (!boolProp(this.props.allowduplicates) && currentValue.includes(value)) {
            return;
        }

        // Check max
        if (this.props.max > 0 && currentValue.length >= this.props.max) {
            return;
        }

        const newValue = [...currentValue, value];
        this.state.value = newValue;
        this.emitChange(null, newValue);
    }

    removeChip(index) {
        const currentValue = this.state.value;
        const newValue = currentValue.filter((_, i) => i !== index);
        this.state.value = newValue;
        this.emitChange(null, newValue);
    }

    removeLastChip() {
        const currentValue = this.state.value;
        if (currentValue.length > 0) {
            const newValue = currentValue.slice(0, -1);
            this.state.value = newValue;
            this.emitChange(null, newValue);
        }
    }

    template() {
        const chips = this.state.value;

        return html`
            <div class="cl-chips-wrapper">
                ${when(this.props.label, html`
                    <label class="cl-label">${this.props.label}</label>
                `)}
                <div class="chips-container ${boolProp(this.props.disabled) ? 'disabled' : ''}">
                    ${each(chips, (chip, index) => html`
                        <span class="chip">
                            ${chip}
                            <span class="chip-remove" on-click="${() => this.removeChip(index)}">×</span>
                        </span>
                    `)}
                    <input
                        type="text"
                        class="chip-input"
                        value="${this.state.inputValue}"
                        placeholder="${chips.length === 0 ? this.props.placeholder : ''}"
                        disabled="${boolProp(this.props.disabled)}"
                        on-input="handleInput"
                        on-keydown="handleKeyDown"
                        on-change="handleChange"
                        on-blur="handleBlur">
                </div>
            </div>
        `;
    }

    static styles = /*css*/`
        :host {
            display: block;
        }

        .cl-chips-wrapper {
            display: flex;
            flex-direction: column;
            gap: 4px;
        }

        .cl-label {
            font-size: 14px;
            font-weight: 500;
            color: var(--text-color, #333);
        }

        .chips-container {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 6px;
            padding: 6px 12px;
            border: 1px solid var(--input-border, #ced4da);
            border-radius: 4px;
            background: var(--input-bg, #fff);
            min-height: 42px;
            cursor: text;
            transition: all 0.2s;
        }

        .chips-container:focus-within {
            border-color: var(--primary-color, #007bff);
            box-shadow: 0 0 0 3px rgba(0, 123, 255, 0.1);
        }

        .chips-container.disabled {
            background: var(--disabled-bg, #e9ecef);
            cursor: not-allowed;
            opacity: 0.6;
        }

        .chip {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            padding: 4px 8px;
            background: var(--primary-color, #007bff);
            color: white;
            border-radius: 12px;
            font-size: 13px;
        }

        .chip-remove {
            cursor: pointer;
            font-size: 16px;
            line-height: 1;
            font-weight: bold;
        }

        .chip-remove:hover {
            opacity: 0.8;
        }

        .chip-input {
            flex: 1;
            border: none;
            outline: none;
            background: transparent;
            font-family: inherit;
            font-size: 14px;
            min-width: 120px;
            color: var(--text-color, #333);
        }

        .chip-input:disabled {
            cursor: not-allowed;
        }
    `
}

export default defineComponent('cl-chips', ClChips);
