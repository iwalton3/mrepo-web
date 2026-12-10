/**
 * Calendar - Date picker component with typeable input and month/year picker
 */
import { linked, resetLinked } from '../../lib/utils.js';
import { defineComponent, html, when, each, boolProp, Component } from '../../lib/framework.js';
import { createAnchoredOverlay } from '../../lib/overlay.js';

/**
 * @fires change - detail: { value } - ISO date string, or { start, end } in range mode
 * @fires range-change - detail: { start, end } (ISO dates or null)
 */
// What a value means when asking "did the page change it": a Date by its time, a
// { start, end } range by both. A fresh but equal new Date(...) each render is no
// change; compared raw, every parent render dropped the user's month, pick and
// typed text
const dateKey = (v) => (v instanceof Date ? v.getTime()
    : v && typeof v === 'object' ? [dateKey(v.start), dateKey(v.end)] : v);

export class ClCalendar extends Component {
    static props = {
        value: '',
        disabled: false,
        label: '',
        min: '',
        max: '',
        inline: false,
        dateFormat: 'MM/DD/YYYY',  // Display format
        placeholder: '',
        selectionMode: 'single'    // 'single' | 'range'
    }

    constructor(props) {
        super(props);

        this.state = {
            // The user's date, until the page changes the prop
            value: linked(() => this.props.value, { deps: () => [dateKey(this.props.value)] }),
            // Drafts: typed text (single mode), a half-picked range start, the month
            // in view. Each follows the value and ends when what it depends on changes
            inputValue: linked(() => (this.isRange() ? '' : this.computeValueText()), {
                deps: () => this._draftInputs(),
                keep: (t, text) => !this.isRange() && t === text
            }),
            // A start-only range value is a half pick: the next click completes it (as 1.2)
            pickStart: linked(() => {
                if (!this.isRange()) return null;
                const r = this.computeValueRange();
                return r.start != null && r.end == null ? r.start : null;
            }, { deps: () => this._draftInputs() }),
            viewDate: linked((shown) => (this.isRange() ? this.computeValueRange().start : this.computeSelectedTs()) ?? shown ?? Date.now(),
                { deps: () => [dateKey(this.state.value)] }),
            showPicker: false,
            viewMode: 'days',      // 'days', 'months', 'years'
            yearRangeStart: 0,
            // The typed text's error and the range hover preview end with the draft:
            // a new value from the page clears them
            inputError: linked(() => '', { deps: () => this._draftInputs() }),
            hoverDate: linked(() => null, { deps: () => this._draftInputs() })   // previews the in-progress range on hover
        };

        // Top-layer anchored overlay for the pop-up picker (non-inline mode).
        // Escapes ancestor overflow/transform clipping; owns outside-click and
        // Escape dismissal, replacing the old backdrop div.
        this._overlay = createAnchoredOverlay(this, {
            anchor: () => this.querySelector('.calendar-input-wrapper'),
            panel: () => this.querySelector('.calendar-picker'),
            placement: 'bottom-start',
            offset: 4,
            onDismiss: () => this.closePicker()
        });
        this.seedState();
    }

    seedState() {
        this.state.yearRangeStart = Math.floor(new Date().getFullYear() / 12) * 12;

        // inline is a mode, read once
        this._inline = boolProp(this.props.inline);
        if (this._inline) {
            this.state.showPicker = true;
        }
    }

    unmounted() {
        this._overlay.destroy();
    }

    // Drop the user's value and drafts: follow the page's props again
    reset(name) { resetLinked(this.state, name); }

    _draftInputs() { return [dateKey(this.state.value), this.props.dateFormat, this.props.selectionMode]; }

    // DERIVED (cached getters over value + dateFormat + selectionMode)
    get selectedTs() { return this.computeSelectedTs(); }
    get valueRange() { return this.computeValueRange(); }

    computeSelectedTs() {
        if (this.isRange()) return null;
        const v = this.state.value;
        // A Date selects its local day, as the d.ts declares
        if (v instanceof Date) {
            return isNaN(v.getTime()) ? null : new Date(v.getFullYear(), v.getMonth(), v.getDate()).getTime();
        }
        if (!v || typeof v !== 'string') return null;
        const d = this.parseISO(v);
        return d && !isNaN(d.getTime()) ? d.getTime() : null;
    }

    computeValueRange() {
        const v = this.state.value;
        let start = null, end = null;
        if (v && typeof v === 'object') {
            start = v.start; end = v.end;
        } else if (typeof v === 'string' && v.includes('/')) {
            [start, end] = v.split('/');
        } else if (typeof v === 'string' && v) {
            start = v;
        }
        const sd = this.parseISO(start), ed = this.parseISO(end);
        return { start: sd ? sd.getTime() : null, end: ed ? ed.getTime() : null };
    }

    computeValueText() {
        const t = this.computeSelectedTs();
        return t == null ? '' : this.formatDisplayDate(new Date(t));
    }

    // Range shown: the half-pick draft while one is open, else the value's
    get shownRange() {
        if (this.state.pickStart != null) return { start: this.state.pickStart, end: null };
        return this.valueRange;
    }

    closePicker() {
        if (this._inline) return;
        this._overlay.close();  // hidePopover before the branch unmounts
        this.state.showPicker = false;
    }

    // Promote + position the picker once its branch has mounted.
    async _openPicker() {
        await this.nextRender();
        if (this.state.showPicker && !this._inline) this._overlay.open();
    }

    isRange() {
        return this.props.selectionMode === 'range';
    }

    // Parse an ISO date (YYYY-MM-DD) as a local-time date, matching the
    // single-date sync behaviour so day cells line up with what was picked.
    parseISO(str) {
        if (!str) return null;
        const utc = new Date(str);
        if (isNaN(utc.getTime())) return null;
        return new Date(utc.getTime() + utc.getTimezoneOffset() * 60000);
    }

    togglePicker(e) {
        if (e) e.stopPropagation();
        if (boolProp(this.props.disabled) || this._inline) return;
        if (this.state.showPicker) {
            this.closePicker();
            return;
        }
        this.state.showPicker = true;
        this.state.viewMode = 'days';
        if (this.selectedTs != null) {
            this.state.viewDate = this.selectedTs;
        }
        this._openPicker();
    }

    selectDate(date) {
        if (this.isRange()) {
            this.selectRangeDate(date);
            return;
        }
        const dateStr = this.toISODate(date);
        // Draft first, then the value: the component's own write never re-seeds
        this.state.inputValue = this.formatDisplayDate(date);
        this.state.viewDate = date.getTime();
        this.state.inputError = '';
        this.state.value = dateStr;
        this.emitChange(null, dateStr);

        this.closePicker();
    }

    selectRangeDate(date) {
        const t = date.getTime();
        // First click, or starting a fresh range after a completed one.
        if (this.state.pickStart == null) {
            this.state.pickStart = t;
            this.state.hoverDate = null;
            return;
        }
        // Second click completes the range (order-independent).
        let start = this.state.pickStart;
        let end = t;
        if (end < start) { const tmp = start; start = end; end = tmp; }
        const detail = { start: this.toISODate(new Date(start)), end: this.toISODate(new Date(end)) };
        this.state.pickStart = null;         // draft closes; the value follows
        this.state.hoverDate = null;
        this.state.value = detail;
        this.state.viewDate = end;           // stay on the month the user ended on
        this.emitRangeChange(detail);

        this.closePicker();
    }

    hoverDay(date) {
        if (this.isRange() && date &&
            this.state.pickStart != null) {
            this.state.hoverDate = date.getTime();
        }
    }

    // Effective [lo, hi] bounds for highlighting; uses hoverDate as a live
    // preview of the second endpoint while a range is being picked.
    rangeBounds() {
        const r = this.shownRange;
        const s = r.start;
        if (s == null) return null;
        let e = r.end;
        if (e == null) e = this.state.hoverDate;
        if (e == null) return [s, null];
        return e < s ? [e, s] : [s, e];
    }

    sameDay(date, ts) {
        if (ts == null || !date) return false;
        return new Date(date).toDateString() === new Date(ts).toDateString();
    }

    isRangeStart(date) {
        const b = this.rangeBounds();
        return !!(b && this.sameDay(date, b[0]));
    }

    isRangeEnd(date) {
        const b = this.rangeBounds();
        return !!(b && b[1] != null && this.sameDay(date, b[1]));
    }

    isInRange(date) {
        const b = this.rangeBounds();
        if (!b || b[1] == null || !date) return false;
        const day = new Date(date); day.setHours(0, 0, 0, 0);
        const lo = new Date(b[0]); lo.setHours(0, 0, 0, 0);
        const hi = new Date(b[1]); hi.setHours(0, 0, 0, 0);
        return day.getTime() > lo.getTime() && day.getTime() < hi.getTime();
    }

    formatRange() {
        const { start: s, end: e } = this.shownRange;
        if (s == null) return '';
        const sf = this.formatDisplayDate(new Date(s));
        if (e == null) return sf;
        return `${sf} – ${this.formatDisplayDate(new Date(e))}`;
    }

    emitRangeChange(detail) {
        this.emitChange(null, detail);
        this.dispatchEvent(new CustomEvent('range-change', {
            detail, bubbles: true, composed: true
        }));
    }

    toISODate(date) {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    }

    previousMonth() {
        const current = new Date(this.state.viewDate);
        current.setMonth(current.getMonth() - 1);
        this.state.viewDate = current.getTime();
    }

    nextMonth() {
        const current = new Date(this.state.viewDate);
        current.setMonth(current.getMonth() + 1);
        this.state.viewDate = current.getTime();
    }

    previousYear() {
        const current = new Date(this.state.viewDate);
        current.setFullYear(current.getFullYear() - 1);
        this.state.viewDate = current.getTime();
    }

    nextYear() {
        const current = new Date(this.state.viewDate);
        current.setFullYear(current.getFullYear() + 1);
        this.state.viewDate = current.getTime();
    }

    previousYearRange() {
        this.state.yearRangeStart -= 12;
    }

    nextYearRange() {
        this.state.yearRangeStart += 12;
    }

    selectMonth(month) {
        const current = new Date(this.state.viewDate);
        current.setMonth(month);
        this.state.viewDate = current.getTime();
        this.state.viewMode = 'days';
    }

    selectYear(year) {
        const current = new Date(this.state.viewDate);
        current.setFullYear(year);
        this.state.viewDate = current.getTime();
        this.state.viewMode = 'months';
    }

    switchToMonthView() {
        this.state.viewMode = 'months';
    }

    switchToYearView() {
        const current = new Date(this.state.viewDate);
        this.state.yearRangeStart = Math.floor(current.getFullYear() / 12) * 12;
        this.state.viewMode = 'years';
    }

    getDaysInMonth() {
        const viewDate = new Date(this.state.viewDate);
        const year = viewDate.getFullYear();
        const month = viewDate.getMonth();
        const firstDay = new Date(year, month, 1);
        const lastDay = new Date(year, month + 1, 0);
        const daysInMonth = lastDay.getDate();
        const startingDayOfWeek = firstDay.getDay();

        const days = [];

        for (let i = 0; i < startingDayOfWeek; i++) {
            days.push(null);
        }

        for (let day = 1; day <= daysInMonth; day++) {
            days.push(new Date(year, month, day));
        }

        return days;
    }

    isSelectedDate(date) {
        if (!date || this.selectedTs == null) return false;
        const selected = new Date(this.selectedTs);
        return date.toDateString() === selected.toDateString();
    }

    isToday(date) {
        if (!date) return false;
        const today = new Date();
        return date.toDateString() === today.toDateString();
    }

    isCurrentMonth(month) {
        const viewDate = new Date(this.state.viewDate);
        return viewDate.getMonth() === month;
    }

    isCurrentYear(year) {
        const viewDate = new Date(this.state.viewDate);
        return viewDate.getFullYear() === year;
    }

    isDateDisabled(date) {
        if (!date) return false;

        if (this.props.min) {
            const minDate = new Date(this.props.min);
            if (date < minDate) return true;
        }

        if (this.props.max) {
            const maxDate = new Date(this.props.max);
            if (date > maxDate) return true;
        }

        return false;
    }

    formatDisplayDate(date) {
        if (!date) return '';
        const d = date instanceof Date ? date : new Date(date);
        if (isNaN(d.getTime())) return '';

        const month = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        const year = d.getFullYear();

        // Apply format
        const format = this.props.dateFormat || 'MM/DD/YYYY';
        return format
            .replace('YYYY', year)
            .replace('MM', month)
            .replace('DD', day);
    }

    parseInputDate(value) {
        if (!value) return null;

        // Try various common formats
        const formats = [
            // MM/DD/YYYY
            /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/,
            // DD/MM/YYYY
            /^(\d{1,2})-(\d{1,2})-(\d{4})$/,
            // YYYY-MM-DD (ISO)
            /^(\d{4})-(\d{1,2})-(\d{1,2})$/,
            // M/D/YY
            /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/
        ];

        for (const format of formats) {
            const match = value.match(format);
            if (match) {
                let year, month, day;

                if (format === formats[2]) {
                    // YYYY-MM-DD
                    [, year, month, day] = match;
                } else if (format === formats[3]) {
                    // M/D/YY - assume 2000s
                    [, month, day, year] = match;
                    year = parseInt(year) + 2000;
                } else {
                    // MM/DD/YYYY or DD-MM-YYYY
                    [, month, day, year] = match;
                }

                const date = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
                if (!isNaN(date.getTime())) {
                    // Validate the date is real (e.g., not Feb 31)
                    if (date.getMonth() === parseInt(month) - 1 && date.getDate() === parseInt(day)) {
                        return date;
                    }
                }
            }
        }

        // Try native Date parsing as fallback
        const date = new Date(value);
        if (!isNaN(date.getTime())) {
            return date;
        }

        return null;
    }

    handleMaskInput(e) {
        // Stop the input event from bubbling to prevent x-model interference
        if (e && e.stopPropagation) {
            e.stopPropagation();
        }

        // Get value from custom event detail - only update display, don't sync to parent
        const value = e.detail ? e.detail.value : (e.target.value || '');
        this.state.inputValue = value;

        // Clear error while typing
        this.state.inputError = '';
    }

    handleMaskChange(e) {
        // Stop the change event from bubbling to prevent x-model interference
        if (e && e.stopPropagation) {
            e.stopPropagation();
        }

        // InputMask only emits change when value is complete (or empty)
        const value = e.detail ? e.detail.value : '';

        if (!value) {
            // Empty - clear selection
            this.state.inputValue = '';
            this.state.inputError = '';
            this.state.value = '';
            this.emitChange(null, '');
            return;
        }

        const date = this.parseInputDate(value);
        if (date) {
            if (this.isDateDisabled(date)) {
                this.state.inputError = 'Date is outside allowed range';
            } else {
                const dateStr = this.toISODate(date);
                this.state.inputValue = this.formatDisplayDate(date);
                this.state.viewDate = date.getTime();
                this.state.inputError = '';
                this.state.value = dateStr;
                this.emitChange(null, dateStr);
            }
        } else {
            this.state.inputError = 'Invalid date format';
        }
    }

    handleInputKeydown(e) {
        if (e.key === 'Enter') {
            // Trigger validation by blurring the input
            e.target.blur();
            this.closePicker();
        } else if (e.key === 'Escape') {
            this.closePicker();
        } else if (e.key === 'ArrowDown' && !this.state.showPicker) {
            e.preventDefault();
            this.togglePicker();
        }
    }

    handleCalendarClick(e) {
        // Prevent closing when clicking inside calendar
        e.stopPropagation();
    }

    goToToday() {
        const today = new Date();
        this.selectDate(today);
    }

    clearDate() {
        this.state.inputError = '';
        if (this.isRange()) {
            const detail = { start: null, end: null };
            this.state.pickStart = null;
            this.state.hoverDate = null;
            this.state.value = detail;
            this.emitRangeChange(detail);
            return;
        }
        this.state.inputValue = '';          // draft first
        this.state.value = '';
        this.emitChange(null, '');
    }

    getMonthYear() {
        const viewDate = new Date(this.state.viewDate);
        return viewDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    }

    getYear() {
        const viewDate = new Date(this.state.viewDate);
        return viewDate.getFullYear();
    }

    get months() {
        return [
            'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
            'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
        ];
    }

    get years() {
        const years = [];
        for (let i = 0; i < 12; i++) {
            years.push(this.state.yearRangeStart + i);
        }
        return years;
    }

    get dateMask() {
        // Convert date format to mask format
        // MM/DD/YYYY -> 99/99/9999
        const format = this.props.dateFormat || 'MM/DD/YYYY';
        return format
            .replace(/M/g, '9')
            .replace(/D/g, '9')
            .replace(/Y/g, '9');
    }

    get yearRangeLabel() {
        return `${this.state.yearRangeStart} - ${this.state.yearRangeStart + 11}`;
    }

    template() {
        const days = this.getDaysInMonth();
        const weekDays = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
        const months = this.months;
        const years = this.years;
        // One read of the linked field per render, not one per month and year cell
        const view = new Date(this.state.viewDate), viewMonth = view.getMonth(), viewYear = view.getFullYear();
        return html`
            <div class="cl-calendar-wrapper">
                ${when(this.props.label, html`
                    <label class="cl-label">${this.props.label}</label>
                `)}
                ${when(!this._inline, html`
                    <div class="calendar-input-wrapper">
                        ${when(this.isRange(), html`
                            <input
                                class="calendar-range-input"
                                type="text"
                                readonly
                                value="${this.formatRange()}"
                                placeholder="${this.props.placeholder || 'Select date range'}"
                                disabled="${boolProp(this.props.disabled)}"
                                on-click="togglePicker">
                        `, html`
                            <cl-input-mask
                                class="calendar-mask-input"
                                value="${this.state.inputValue}"
                                mask="${this.dateMask}"
                                placeholder="${this.props.placeholder || this.props.dateFormat}"
                                disabled="${boolProp(this.props.disabled)}"
                                hideError="${true}"
                                error="${this.state.inputError}"
                                on-input="handleMaskInput"
                                on-change="handleMaskChange"
                                on-keydown="handleInputKeydown">
                            </cl-input-mask>
                        `)}
                        <button
                            class="calendar-toggle ${this.state.inputError ? 'error' : ''}"
                            type="button"
                            disabled="${boolProp(this.props.disabled)}"
                            on-click="togglePicker">
                            <svg class="calendar-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                                <line x1="16" y1="2" x2="16" y2="6"></line>
                                <line x1="8" y1="2" x2="8" y2="6"></line>
                                <line x1="3" y1="10" x2="21" y2="10"></line>
                            </svg>
                        </button>
                    </div>
                    ${when(this.state.inputError, html`
                        <small class="error-text">${this.state.inputError}</small>
                    `)}
                `)}
                ${when(this.state.showPicker, html`
                    <div class="calendar-picker ${this._inline ? 'inline' : ''}"
                         popover="${this._inline ? undefined : 'manual'}"
                         on-click="handleCalendarClick">
                        ${when(this.state.viewMode === 'days', html`
                            <div class="calendar-header">
                                <button class="nav-btn" on-click="previousMonth" title="Previous month">‹</button>
                                <div class="header-selectors">
                                    <button class="month-year-btn" on-click="switchToMonthView" title="Select month">
                                        ${new Date(this.state.viewDate).toLocaleDateString('en-US', { month: 'long' })}
                                    </button>
                                    <button class="month-year-btn" on-click="switchToYearView" title="Select year">
                                        ${this.getYear()}
                                    </button>
                                </div>
                                <button class="nav-btn" on-click="nextMonth" title="Next month">›</button>
                            </div>
                            <div class="calendar-grid">
                                ${each(weekDays, day => html`
                                    <div class="weekday">${day}</div>
                                `)}
                                ${each(days, date => {
                                    if (!date) {
                                        return html`<div class="day empty"></div>`;
                                    }
                                    const disabled = this.isDateDisabled(date);
                                    const range = this.isRange();
                                    const classes = [
                                        'day',
                                        (!range && this.isSelectedDate(date)) ? 'selected' : '',
                                        (range && this.isRangeStart(date)) ? 'range-start' : '',
                                        (range && this.isRangeEnd(date)) ? 'range-end' : '',
                                        (range && this.isInRange(date)) ? 'in-range' : '',
                                        this.isToday(date) ? 'today' : '',
                                        disabled ? 'disabled' : ''
                                    ].filter(Boolean).join(' ');

                                    return html`
                                        <div
                                            class="${classes}"
                                            on-click="${disabled ? null : () => this.selectDate(date)}"
                                            on-mouseenter="${disabled ? null : () => this.hoverDay(date)}">
                                            ${date.getDate()}
                                        </div>
                                    `;
                                })}
                            </div>
                            <div class="calendar-footer">
                                <button class="footer-btn" on-click="goToToday">Today</button>
                                ${when(this.selectedTs != null || this.shownRange.start != null, html`
                                    <button class="footer-btn clear-btn" on-click="clearDate">Clear</button>
                                `)}
                            </div>
                        `)}

                        ${when(this.state.viewMode === 'months', html`
                            <div class="calendar-header">
                                <button class="nav-btn" on-click="previousYear" title="Previous year">‹</button>
                                <button class="month-year-btn" on-click="switchToYearView" title="Select year">
                                    ${this.getYear()}
                                </button>
                                <button class="nav-btn" on-click="nextYear" title="Next year">›</button>
                            </div>
                            <div class="month-grid">
                                ${each(months, (month, idx) => {
                                    const classes = [
                                        'month-cell',
                                        viewMonth === idx ? 'current' : ''
                                    ].filter(Boolean).join(' ');
                                    return html`
                                        <div class="${classes}" on-click="${() => this.selectMonth(idx)}">
                                            ${month}
                                        </div>
                                    `;
                                })}
                            </div>
                        `)}

                        ${when(this.state.viewMode === 'years', html`
                            <div class="calendar-header">
                                <button class="nav-btn" on-click="previousYearRange" title="Previous years">‹</button>
                                <span class="year-range">${this.yearRangeLabel}</span>
                                <button class="nav-btn" on-click="nextYearRange" title="Next years">›</button>
                            </div>
                            <div class="year-grid">
                                ${each(years, year => {
                                    const classes = [
                                        'year-cell',
                                        viewYear === year ? 'current' : ''
                                    ].filter(Boolean).join(' ');
                                    return html`
                                        <div class="${classes}" on-click="${() => this.selectYear(year)}">
                                            ${year}
                                        </div>
                                    `;
                                })}
                            </div>
                        `)}
                    </div>
                `)}
            </div>
        `;
    }

    static styles = /*css*/`
        :host {
            display: block;
        }

        .cl-calendar-wrapper {
            position: relative;
            display: flex;
            flex-direction: column;
            gap: 4px;
        }

        .cl-label {
            font-size: 14px;
            font-weight: 500;
            color: var(--text-color, #333);
        }

        .calendar-input-wrapper {
            display: flex;
            align-items: stretch;
        }

        .calendar-mask-input {
            flex: 1;
        }

        /* Style the input inside cl-input-mask */
        .calendar-mask-input::part(input),
        .calendar-input-wrapper cl-input-mask input {
            border-right: none;
            border-radius: 4px 0 0 4px;
        }

        .calendar-toggle {
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 0 12px;
            border: 1px solid var(--input-border, #ced4da);
            border-radius: 0 4px 4px 0;
            background: var(--input-bg, #fff);
            cursor: pointer;
            transition: all 0.2s;
        }

        .calendar-toggle:hover:not(:disabled) {
            background: var(--hover-bg, #f0f0f0);
        }

        .calendar-toggle:disabled {
            cursor: not-allowed;
            opacity: 0.6;
        }

        .calendar-toggle.error {
            border-color: var(--error-color, #dc3545);
        }

        .calendar-icon {
            width: 18px;
            height: 18px;
            color: var(--text-muted, #6c757d);
        }

        .error-text {
            font-size: 12px;
            color: var(--error-color, #dc3545);
        }

        .calendar-picker {
            /* Non-inline: positioned by createAnchoredOverlay (top layer).
               inset/margin reset the UA popover defaults. */
            inset: auto;
            margin: 0;
            color: inherit;   /* UA [popover] forces color:CanvasText; keep theme (dark mode) */
            background: var(--input-bg, white);
            border: 1px solid var(--input-border, #ced4da);
            border-radius: 8px;
            box-shadow: 0 4px 12px rgba(0,0,0,0.15);
            padding: 12px;
            min-width: 280px;
        }

        .calendar-picker.inline {
            position: static;
            margin: 0;
            box-shadow: none;
        }

        .calendar-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin-bottom: 12px;
            gap: 8px;
        }

        .header-selectors {
            display: flex;
            gap: 4px;
        }

        .month-year-btn {
            background: none;
            border: none;
            font-size: 14px;
            font-weight: 600;
            color: var(--text-color, #333);
            cursor: pointer;
            padding: 4px 8px;
            border-radius: 4px;
            transition: all 0.2s;
        }

        .month-year-btn:hover {
            background: var(--hover-bg, #f0f0f0);
        }

        .year-range {
            font-weight: 600;
            font-size: 14px;
            color: var(--text-color, #333);
        }

        .nav-btn {
            background: none;
            border: none;
            font-size: 20px;
            cursor: pointer;
            padding: 4px 8px;
            border-radius: 4px;
            color: var(--text-color, #333);
            transition: all 0.2s;
        }

        .nav-btn:hover {
            background: var(--hover-bg, #f0f0f0);
        }

        .calendar-grid {
            display: grid;
            grid-template-columns: repeat(7, 1fr);
            gap: 2px;
        }

        .weekday {
            text-align: center;
            font-size: 11px;
            font-weight: 600;
            color: var(--text-muted, #6c757d);
            padding: 4px;
        }

        .day {
            text-align: center;
            padding: 8px 4px;
            border-radius: 4px;
            cursor: pointer;
            font-size: 13px;
            transition: all 0.2s;
            color: var(--text-color, #333);
        }

        /* Plain days get the light hover; selected/range days keep their own
           (dark) colour on hover so text stays readable. */
        .day:not(.empty):not(.disabled):not(.selected):not(.range-start):not(.range-end):not(.in-range):hover {
            background: var(--hover-bg, #f0f0f0);
        }

        .day.today {
            border: 1px solid var(--primary-color, #007bff);
        }

        .day.selected {
            background: var(--primary-color, #007bff);
            color: white;
        }

        /* Range selection */
        .day.in-range {
            background: var(--primary-light, rgba(0, 123, 255, 0.14));
            border-radius: 0;
            color: var(--text-color, #333);
        }

        .day.range-start,
        .day.range-end {
            background: var(--primary-color, #007bff);
            color: white;
        }

        .day.range-start {
            border-radius: 4px 0 0 4px;
        }

        .day.range-end {
            border-radius: 0 4px 4px 0;
        }

        .day.range-start.range-end {
            border-radius: 4px;
        }

        .calendar-range-input {
            flex: 1;
            padding: 8px 12px;
            border: 1px solid var(--input-border, #ced4da);
            border-radius: 4px 0 0 4px;
            border-right: none;
            font-size: 14px;
            background: var(--input-bg, #fff);
            color: var(--text-color, #333);
            cursor: pointer;
            min-width: 0;
        }

        .calendar-range-input:disabled {
            cursor: not-allowed;
            opacity: 0.6;
        }

        .day.disabled {
            color: var(--text-muted, #ccc);
            cursor: not-allowed;
        }

        .day.empty {
            cursor: default;
        }

        .month-grid,
        .year-grid {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 8px;
        }

        .year-grid {
            grid-template-columns: repeat(4, 1fr);
        }

        .month-cell,
        .year-cell {
            text-align: center;
            padding: 12px 8px;
            border-radius: 4px;
            cursor: pointer;
            font-size: 13px;
            transition: all 0.2s;
            color: var(--text-color, #333);
        }

        .month-cell:hover,
        .year-cell:hover {
            background: var(--hover-bg, #f0f0f0);
        }

        .month-cell.current,
        .year-cell.current {
            background: var(--primary-color, #007bff);
            color: white;
        }

        .calendar-footer {
            display: flex;
            justify-content: space-between;
            margin-top: 12px;
            padding-top: 8px;
            border-top: 1px solid var(--input-border, #eee);
        }

        .footer-btn {
            background: none;
            border: none;
            color: var(--primary-color, #007bff);
            cursor: pointer;
            font-size: 13px;
            padding: 4px 8px;
            border-radius: 4px;
            transition: all 0.2s;
        }

        .footer-btn:hover {
            background: var(--hover-bg, #f0f0f0);
        }

        .clear-btn {
            color: var(--error-color, #dc3545);
        }
    `
}

export default defineComponent('cl-calendar', ClCalendar);
