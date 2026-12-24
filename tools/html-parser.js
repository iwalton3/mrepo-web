/**
 * Custom HTML Template Parser for VDX Framework
 *
 * Parses template strings array directly (no slot markers needed).
 * Gap after strings[i] = slot at index i.
 *
 * Features:
 * - Single-pass streaming parser
 * - Inline entity decoding
 * - Whitespace-preserving (fixes pre-wrap CSS)
 * - Outputs tree structure for buildOpTree()
 *
 * @module core/html-parser
 */

// HTML's whitespace (not \s: a nonbreaking space is text)
const isHtmlSpace = (ch) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\f' || ch === '\r';

// Parser states
const State = {
    TEXT: 0,
    TAG_OPEN: 1,
    TAG_NAME: 2,
    TAG_SPACE: 3,
    ATTR_NAME: 4,
    ATTR_EQ: 5,
    ATTR_VALUE_START: 6,
    ATTR_VALUE: 7,
    END_TAG: 8,
    COMMENT: 9,
    TAG_SELF_CLOSE: 10,
    RAWTEXT: 11
};

// Void elements (self-closing, no end tag)
const VOID_ELEMENTS = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
    'link', 'meta', 'param', 'source', 'track', 'wbr'
]);

// Raw-text elements: their content is text until the matching close tag, per
// HTML parsing rules - a '<' inside them ('if (a < b)', 'path < 100px') must
// not open a tag. RCDATA members additionally decode entities; RAWTEXT
// members (script/style) keep their content byte-for-byte.
const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'textarea', 'title']);
const RCDATA_ELEMENTS = new Set(['textarea', 'title']);

// Known event modifiers
// prevent: e.preventDefault() | stop: e.stopPropagation() |
// passive: register with { passive: true } (scroll-friendly touch/wheel) |
// delegate: on a custom element, still receive native input/change events that
// bubble up from inner controls (off by default; see FRAMEWORK.md x-model notes)
const KNOWN_MODIFIERS = new Set(['prevent', 'stop', 'passive', 'delegate']);

// HTML entities, packed: name then character, each name [a-z\d]+ and each character a
// single non-[a-z\d] code unit. The Greek letters are generated from their code points
// (capitals from 913, small from 945; 930 is unassigned, 962 is final sigma).
// tests/node/entities.mjs holds the 166 pairs this must produce.
const HTML_ENTITIES = new Map();
'lt<gt>amp&quot"apos\u0027nbsp\u00a0copy©reg®trade™mdash—ndash–lsquo‘rsquo’ldquo“rdquo”bull•hellip…euro€pound£yen¥cent¢deg°plusmn±times×divide÷frac12½frac14¼frac34¾para¶sect§dagger†Dagger‡laquo«raquo»iexcl¡iquest¿acute´cedil¸macr¯microµmiddot·ordfªordmºsup1¹sup2²sup3³not¬shy\u00adbrvbar¦curren¤larr←uarr↑rarr→darr↓harr↔crarr↵lArr⇐uArr⇑rArr⇒dArr⇓hArr⇔forall∀part∂exist∃empty∅nabla∇isin∈notin∉ni∋prod∏sum∑minus−lowast∗radic√prop∝infin∞ang∠and∧or∨cap∩cup∪int∫there4∴sim∼cong≅asymp≈ne≠equiv≡le≤ge≥sub⊂sup⊃nsub⊄sube⊆supe⊇oplus⊕otimes⊗perp⊥sdot⋅spades♠clubs♣hearts♥diams♦loz◊lceil⌈rceil⌉lfloor⌊rfloor⌋lang〈rang〉ensp\u2002emsp\u2003thinsp\u2009zwnj\u200czwj\u200dlrm\u200erlm\u200f'.replace(/([a-z\d]+)([^a-z\d])/gi, (_, name, ch) => { HTML_ENTITIES.set(name, ch); return ''; });
'Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho  Sigma Tau Upsilon Phi Chi Psi Omega'
    .split(' ').forEach((name, i) => {
        if (name) HTML_ENTITIES.set(name, String.fromCharCode(913 + i));
        HTML_ENTITIES.set(name ? name.toLowerCase() : 'sigmaf', String.fromCharCode(945 + i));
    });

/**
 * Decode an HTML entity
 * @param {string} entity - Entity without & and ; (e.g., 'nbsp', '#160', '#xA0')
 * @returns {string|null} Decoded character or null if invalid
 */
function decodeEntity(entity) {
    // Numeric decimal: #123
    if (entity.startsWith('#') && !entity.startsWith('#x') && !entity.startsWith('#X')) {
        const code = parseInt(entity.slice(1), 10);
        if (!isNaN(code) && code >= 0 && code <= 0x10FFFF) {
            return String.fromCodePoint(code);
        }
        return null;
    }

    // Numeric hex: #x7B or #X7B
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
        const code = parseInt(entity.slice(2), 16);
        if (!isNaN(code) && code >= 0 && code <= 0x10FFFF) {
            return String.fromCodePoint(code);
        }
        return null;
    }

    // Named entity
    return HTML_ENTITIES.get(entity) || null;
}

/**
 * Decode all entities in a string
 * @param {string} str - String with potential entities
 * @returns {string} String with entities decoded
 */
function decodeEntities(str) {
    if (!str.includes('&')) return str;

    return str.replace(/&([a-zA-Z][a-zA-Z0-9]*|#[0-9]+|#[xX][0-9a-fA-F]+);?/g, (match, entity) => {
        // If it ends with semicolon, it's a proper entity
        if (match.endsWith(';')) {
            const decoded = decodeEntity(entity);
            return decoded !== null ? decoded : match;
        }
        // No semicolon - leave as-is (bare ampersand is valid in HTML5)
        return match;
    });
}

/**
 * Parse HTML template strings into tree structure
 * @param {TemplateStringsArray} strings - Template literal string parts
 * @returns {Object} Parsed tree structure for buildOpTree
 */
export function htmlParse(strings, options = {}) {
    const parser = new Parser(strings, options);
    return parser.parse();
}

/**
 * Parser class - streaming parser for template strings
 */
class Parser {
    constructor(strings, options = {}) {
        this.strings = strings;
        // Tolerant mode (used by the static linter): record invalid attribute
        // names like `?disabled` instead of throwing, so tooling can parse the
        // whole template and report them as lint findings. The runtime parser
        // stays strict (throws) - see finishAttr().
        this.tolerant = !!options.tolerant;
        this.stringIndex = 0;
        this.pos = 0;
        this.state = State.TEXT;

        // Current parsing context
        this.textBuffer = '';
        this.tagName = '';
        this.attrName = '';
        this.attrValue = '';
        this.attrQuote = '';

        // Element stack for nesting
        this.stack = [];
        this.root = { type: 'fragment', wrapped: false, children: [] };
        this.current = this.root;

        // Raw-text element currently being consumed ('' when not in RAWTEXT)
        this.rawTextTag = '';

        // Current element being built
        this.currentElement = null;

        // Track if we're inside an attribute value when a slot boundary hits
        this.attrHasSlot = false;
        this.attrSlots = [];
        this.attrTemplate = '';
    }

    /**
     * Get current character or null if at end
     */
    peek() {
        if (this.stringIndex >= this.strings.length) return null;
        const str = this.strings[this.stringIndex];
        if (this.pos >= str.length) return null;
        return str[this.pos];
    }

    /**
     * Consume current character and advance
     */
    consume() {
        const ch = this.peek();
        if (ch !== null) {
            this.pos++;
        }
        return ch;
    }

    /**
     * Check if we're at the end of current string
     */
    atStringEnd() {
        return this.pos >= this.strings[this.stringIndex].length;
    }

    /**
     * Check if there's a slot after current string
     */
    hasSlotAfter() {
        return this.stringIndex < this.strings.length - 1;
    }

    /**
     * Move to next string (after processing a slot)
     */
    nextString() {
        this.stringIndex++;
        this.pos = 0;
    }

    peekAt(n) {
        const ch = this.strings[this.stringIndex][this.pos + n];
        return ch === undefined ? null : ch;
    }

    /**
     * Lookahead to check for a sequence
     */
    lookAhead(seq) {
        const str = this.strings[this.stringIndex];
        return str.slice(this.pos, this.pos + seq.length) === seq;
    }

    /**
     * Skip ahead by n characters
     */
    skip(n) {
        this.pos += n;
    }

    /**
     * Main parse loop
     */
    parse() {
        while (this.stringIndex < this.strings.length) {
            // Process characters in current string
            while (!this.atStringEnd()) {
                this.processChar();
            }

            // At end of current string - check for slot
            if (this.hasSlotAfter()) {
                this.handleSlot(this.stringIndex);
                this.nextString();
            } else {
                // Last string - done
                break;
            }
        }

        // Finalize any pending text
        this.flushText();

        // Close any unclosed tags
        while (this.stack.length > 0) {
            this.closeElement();
        }

        return this.root;
    }

    /**
     * Process a single character based on current state
     */
    processChar() {
        const ch = this.peek();

        switch (this.state) {
            case State.TEXT:
                this.parseText();
                break;

            case State.TAG_OPEN:
                this.parseTagOpen();
                break;

            case State.TAG_NAME:
                this.parseTagName();
                break;

            case State.TAG_SPACE:
                this.parseTagSpace();
                break;

            case State.ATTR_NAME:
                this.parseAttrName();
                break;

            case State.ATTR_EQ:
                this.parseAttrEq();
                break;

            case State.ATTR_VALUE_START:
                this.parseAttrValueStart();
                break;

            case State.ATTR_VALUE:
                this.parseAttrValue();
                break;

            case State.END_TAG:
                this.parseEndTag();
                break;

            case State.COMMENT:
                this.parseComment();
                break;

            case State.TAG_SELF_CLOSE:
                this.parseTagSelfClose();
                break;

            case State.RAWTEXT:
                this.parseRawText();
                break;
        }
    }

    /**
     * Parse raw-text element content (script/style/textarea/title): everything
     * is text until the matching close tag.
     */
    parseRawText() {
        if (this.peek() === '<' && this.lookAheadRawTextClose()) {
            this.flushText();  // Flushed in RAWTEXT state: verbatim (see flushText)
            this.skip(2);      // Consume '</'
            this.rawTextTag = '';
            this.tagName = '';
            this.state = State.END_TAG;
        } else {
            this.textBuffer += this.consume();
        }
    }

    /**
     * Whether the current position starts the close tag of the raw-text
     * element being consumed: '</tag' followed by whitespace, '/' or '>'.
     */
    lookAheadRawTextClose() {
        const str = this.strings[this.stringIndex];
        if (str[this.pos + 1] !== '/') return false;
        const tag = this.rawTextTag;
        const nameEnd = this.pos + 2 + tag.length;
        if (str.slice(this.pos + 2, nameEnd).toLowerCase() !== tag) return false;
        const after = str[nameEnd];
        return after === undefined || after === '>' || after === '/' ||
            isHtmlSpace(after);
    }

    /**
     * Parse text content
     */
    parseText() {
        const ch = this.peek();
        // HTML: '<' opens a tag only before a letter, '/', '!' or '?'; `1 < 2` is text. At the end of a
        // static string (a ${} or the template's end next) no tag can start: no dynamic tag names
        if (ch === '<' && /[^A-Za-z/!?]/.test(this.peekAt(1) ?? ' ')) {
            this.textBuffer += this.consume();
        } else if (ch === '<') {
            this.flushText();
            this.consume();
            this.state = State.TAG_OPEN;
        } else {
            this.textBuffer += this.consume();
        }
    }

    /**
     * After seeing '<', decide what kind of tag
     */
    parseTagOpen() {
        const ch = this.peek();

        if (ch === '/') {
            this.consume();
            this.tagName = '';
            this.state = State.END_TAG;
        } else if (ch === '!') {
            // Could be comment or doctype
            if (this.lookAhead('!--')) {
                this.skip(3);
                this.state = State.COMMENT;
            } else {
                // DOCTYPE or other - skip to >
                while (!this.atStringEnd() && this.peek() !== '>') {
                    this.consume();
                }
                if (this.peek() === '>') this.consume();
                this.state = State.TEXT;
            }
        } else if (ch === '?' || ch === null) {
            // Processing instruction or invalid - recover
            this.textBuffer += '<';
            this.state = State.TEXT;
        } else {
            this.tagName = '';
            this.state = State.TAG_NAME;
        }
    }

    /**
     * Parse tag name
     */
    parseTagName() {
        const ch = this.peek();

        if (ch === null || isHtmlSpace(ch)) {
            this.finishTagName();
            this.state = State.TAG_SPACE;
            if (ch !== null) this.consume();
        } else if (ch === '>') {
            this.finishTagName();
            this.consume();
            this.openElement();
        } else if (ch === '/') {
            this.finishTagName();
            this.consume();
            this.state = State.TAG_SELF_CLOSE;
        } else {
            this.tagName += this.consume();
        }
    }

    /**
     * Finish collecting tag name
     */
    finishTagName() {
        this.tagName = this.tagName.toLowerCase();
        this.currentElement = {
            type: 'element',
            tag: this.tagName,
            attrs: {},
            events: {},
            children: []
        };
    }

    /**
     * Parse whitespace between tag name and attributes
     */
    parseTagSpace() {
        const ch = this.peek();

        if (ch === null) {
            return;
        } else if (isHtmlSpace(ch)) {
            this.consume();
        } else if (ch === '>') {
            this.consume();
            this.openElement();
        } else if (ch === '/') {
            this.consume();
            this.state = State.TAG_SELF_CLOSE;
        } else {
            this.attrName = '';
            this.attrValue = '';
            this.attrQuote = '';
            this.attrHasSlot = false;
            this.attrSlots = [];
            this.attrTemplate = '';
            this.state = State.ATTR_NAME;
        }
    }

    /**
     * Parse attribute name
     */
    parseAttrName() {
        const ch = this.peek();

        if (ch === null) {
            return;
        } else if (ch === '=') {
            this.consume();
            this.state = State.ATTR_VALUE_START;
        } else if (isHtmlSpace(ch)) {
            this.consume();
            this.state = State.ATTR_EQ;
        } else if (ch === '>') {
            // Boolean attribute at end of tag
            this.finishAttr(true);
            this.consume();
            this.openElement();
        } else if (ch === '/') {
            // Boolean attribute before self-close
            this.finishAttr(true);
            this.consume();
            this.state = State.TAG_SELF_CLOSE;
        } else {
            this.attrName += this.consume();
        }
    }

    /**
     * After attr name, looking for = or next attr
     */
    parseAttrEq() {
        const ch = this.peek();

        if (ch === null) {
            return;
        } else if (ch === '=') {
            this.consume();
            this.state = State.ATTR_VALUE_START;
        } else if (isHtmlSpace(ch)) {
            this.consume();
        } else if (ch === '>') {
            // Boolean attribute
            this.finishAttr(true);
            this.consume();
            this.openElement();
        } else if (ch === '/') {
            this.finishAttr(true);
            this.consume();
            this.state = State.TAG_SELF_CLOSE;
        } else {
            // New attribute without value (boolean attr)
            this.finishAttr(true);
            this.attrName = '';
            this.attrValue = '';
            this.attrHasSlot = false;
            this.attrSlots = [];
            this.attrTemplate = '';
            this.state = State.ATTR_NAME;
        }
    }

    /**
     * After =, expecting quote or unquoted value
     */
    parseAttrValueStart() {
        const ch = this.peek();

        if (ch === null) {
            return;
        } else if (ch === '"' || ch === "'") {
            this.attrQuote = ch;
            this.consume();
            this.state = State.ATTR_VALUE;
        } else if (isHtmlSpace(ch)) {
            if (this.attrHasSlot) {
                // An unquoted slot value (attr=${x}) ends at whitespace like
                // any unquoted value - without this, the NEXT attribute was
                // accumulated into the slot value and silently discarded.
                this.finishAttr(false);
                this.consume();
                this.state = State.TAG_SPACE;
            } else {
                this.consume();
            }
        } else if (ch === '>') {
            // Empty value
            this.finishAttr(false);
            this.consume();
            this.openElement();
        } else if (ch === '/' && this.peekAt(1) === '>') {
            // `/>` closes, also right after = (<a href=/> reads href="")
            this.finishAttr(false);
            this.consume();
            this.state = State.TAG_SELF_CLOSE;
        } else {
            // Unquoted value. Its first character is value, '/' too (<a href=/docs>)
            this.attrQuote = '';
            if (ch === '/' && !this.attrHasSlot) this.attrValue += this.consume();
            this.state = State.ATTR_VALUE;
        }
    }

    /**
     * Parse attribute value
     */
    parseAttrValue() {
        const ch = this.peek();

        if (ch === null) {
            return;
        }

        if (this.attrQuote) {
            // Quoted value
            if (ch === this.attrQuote) {
                this.consume();
                this.finishAttr(false);
                this.state = State.TAG_SPACE;
            } else {
                this.attrValue += this.consume();
            }
        } else {
            // Unquoted value
            if (isHtmlSpace(ch)) {
                this.finishAttr(false);
                this.consume();
                this.state = State.TAG_SPACE;
            } else if (ch === '>') {
                this.finishAttr(false);
                this.consume();
                this.openElement();
            } else if (ch === '/' && this.peekAt(1) === '>') {
                // `/>` ends any unquoted value and self-closes (owner); HTML would keep the '/'
                this.finishAttr(false);
                this.consume();
                this.state = State.TAG_SELF_CLOSE;
            } else {
                // a '/' elsewhere is value text: HTML ends an unquoted value only at whitespace or '>'
                this.attrValue += this.consume();
            }
        }
    }

    /**
     * Parse self-closing tag end
     */
    parseTagSelfClose() {
        const ch = this.peek();

        if (ch === '>') {
            this.consume();
            this.openElement(true);
        } else if (ch === null) {
            return;
        } else {
            // Malformed - treat / as part of attribute
            this.state = State.TAG_SPACE;
        }
    }

    /**
     * Parse end tag name
     */
    parseEndTag() {
        const ch = this.peek();

        if (ch === '>') {
            this.consume();
            this.closeElementByName(this.tagName.toLowerCase());
            this.tagName = '';
            this.state = State.TEXT;
        } else if (ch === null) {
            return;
        } else if (isHtmlSpace(ch)) {
            // Skip whitespace in end tag
            this.consume();
        } else {
            this.tagName += this.consume();
        }
    }

    /**
     * Parse comment
     */
    parseComment() {
        // Look for -->
        if (this.lookAhead('-->')) {
            this.skip(3);
            this.state = State.TEXT;
        } else {
            this.consume();
        }
    }

    /**
     * Handle a slot at current position
     * @param {number} slotIndex - Index of the slot
     */
    handleSlot(slotIndex) {
        switch (this.state) {
            case State.TEXT:
                // Flush any pending text
                this.flushText();
                // Add slot as text child
                this.current.children.push({
                    type: 'text',
                    slot: slotIndex,
                    context: 'content'
                });
                break;

            case State.RAWTEXT:
                // Interpolation into <script> can never be made safe - refuse
                // it at parse time (the renderer independently refuses script
                // slots as defense-in-depth). Other raw-text elements take
                // ordinary text slots: <style> values pass the renderer's
                // dangerous-CSS gate, <textarea>/<title> render as text.
                if (this.rawTextTag === 'script') {
                    if (typeof console !== 'undefined') {
                        console.warn('[html] Ignored a ${...} value inside <script> - script content cannot be interpolated');
                    }
                } else {
                    this.flushText();
                    this.current.children.push({
                        type: 'text',
                        slot: slotIndex,
                        context: 'content'
                    });
                }
                break;

            case State.ATTR_VALUE:
            case State.ATTR_VALUE_START:
                // Slot in attribute value
                this.attrHasSlot = true;
                this.attrSlots.push(slotIndex);
                // Track position in template for multi-slot attrs. Decode the
                // static chunk NOW - finishAttr only decodes the final chunk,
                // so undecoded entities would otherwise survive in the
                // template ("&amp;${x}" rendered literally as "&amp;...").
                this.attrTemplate += decodeEntities(this.attrValue) + `\x00${slotIndex}\x00`;
                this.attrValue = '';
                break;

            case State.TAG_SPACE:
            case State.ATTR_EQ:
                // A ${} where an attribute NAME may come: after a bare name and a space (ATTR_EQ,
                // `<input disabled ${x}>`) or between attributes (TAG_SPACE, `<div ${x}>`). `name=${x}`
                // takes the ATTR_VALUE_START path instead. HTML gives neither a meaning, VDX has no spread,
                // and taking the slot as the bare name's value made `<input disabled ${false}>` enabled.
                // Tolerant parsing (the lint) keeps the old tree: the bare value, or the slot dropped
                if (!this.tolerant) {
                    const at = this.attrName
                        ? `after the bare attribute '${this.attrName}' - write ${this.attrName}="\${value}"`
                        : 'where an attribute name was expected - interpolated values cannot spread attributes';
                    throw new Error(`[VDX] a \${...} value ${at} (on <${this.currentElement ? this.currentElement.tag : '?'}>)`);
                }
                if (this.attrName) {
                    this.attrHasSlot = true;
                    this.attrSlots.push(slotIndex);
                    this.attrTemplate = `\x00${slotIndex}\x00`;
                    this.finishAttr(false);
                    this.state = State.TAG_SPACE;
                }
                break;

            case State.TAG_NAME:
                // Dynamic tag names are not supported - the value is dropped
                if (typeof console !== 'undefined') {
                    console.warn('[html] Ignored a ${...} value inside a tag name - dynamic tag names are not supported');
                }
                break;

            case State.ATTR_NAME:
                if (typeof console !== 'undefined') {
                    console.warn('[html] Ignored a ${...} value inside an attribute name - dynamic attribute names are not supported');
                }
                break;

            default:
                // Other states (comments, end tags, ...) - the value is dropped
                if (typeof console !== 'undefined') {
                    console.warn('[html] Ignored a ${...} value in an unsupported position (comment or end tag)');
                }
                break;
        }
    }

    /**
     * Finish an attribute and add to current element
     * @param {boolean} isBoolean - True if this is a boolean attribute (no value)
     */
    finishAttr(isBoolean) {
        if (!this.attrName || !this.currentElement) return;

        // Preserve original case for attribute names (needed for custom element props)
        // Only lowercase for special attribute detection (x-model, on-*, ref)
        const name = this.attrName;
        const nameLower = name.toLowerCase();

        // Reject lit-html / Vue binding sigils up front. VDX has no such sugar,
        // so `?disabled`, `@click`, `.value`, `:href` would otherwise be kept as
        // literal (dead) attribute names and fail SILENTLY. Fail loud instead and
        // point at the VDX equivalent. A leading sigil is never a valid HTML
        // attribute name, so there are no false positives (namespaced names like
        // xlink:href carry the colon in the middle, not in position 0).
        const sigil = name[0];
        if (!this.tolerant && (sigil === '.' || sigil === '?' || sigil === '@' || sigil === ':')) {
            const bare = name.slice(1);
            const hints = {
                '?': `VDX derives booleans from a plain attribute's value - write ${bare}="\${cond}"`,
                '@': `VDX uses on-* for events - write on-${bare}="\${handler}"`,
                '.': `VDX has no property binding - pass it as a plain prop/attribute: ${bare}="\${value}"`,
                ':': `VDX binds plain attributes directly - write ${bare}="\${value}"`
            };
            throw new Error(
                `'${name}' is not a valid attribute name (on <${this.currentElement.tag}>). ` +
                `'${sigil}' is lit-html/Vue binding syntax, which VDX does not use: ${hints[sigil]}.`
            );
        }

        // Decode entities in value
        let value = decodeEntities(this.attrValue);

        // Determine attribute type and create appropriate definition
        // Use lowercase for special attribute detection
        if (nameLower === 'x-model') {
            // A ${} in the path used to bind only its last static chunk (`items.${id}.name` bound
            // ".name"), silently. The lint parses tolerantly and reports it as t2-xmodel.
            if (this.attrHasSlot) {
                if (!this.tolerant) throw new Error('[VDX] x-model takes a literal state path (x-model="name" or "form.email"), not ${...}: ' +
                    'bind a row with value="${...}" and an on-input/on-change handler instead');
                value = this.attrTemplate + value;
            }
            // Deferred to openElement(): the binding shape depends on the
            // type/value attributes, which may be written AFTER x-model in
            // the tag (<input x-model="a" type="checkbox"> must get the
            // checkbox binding, not the text binding).
            this.currentElement._pendingXModel = value;
        } else if (nameLower === 'ref') {
            this.currentElement.attrs['__ref__'] = { refName: value };
        } else if (nameLower.startsWith('on-')) {
            this.handleEvent(name, value);  // Pass original name for event parsing
        } else {
            // Regular attribute - preserve original case
            this.handleRegularAttr(name, value, isBoolean);
        }

        // Reset attr state
        this.attrName = '';
        this.attrValue = '';
        this.attrQuote = '';
        this.attrHasSlot = false;
        this.attrSlots = [];
        this.attrTemplate = '';
    }

    /**
     * Resolve a deferred x-model binding on a completed element (all
     * attributes parsed, so type/value lookups see the whole tag).
     */
    handleXModel(el, value) {
        const isCustomElement = el.tag.includes('-');

        const typeAttr = el.attrs['type'];
        const inputType = typeAttr ? typeAttr.value : null;

        let eventName = 'change';
        let eventDef;
        if (isCustomElement) {
            el.attrs['value'] = { xModel: value, context: 'x-model-value' };
            eventDef = { xModel: value, modifier: null, customElement: true };
        } else if (inputType === 'checkbox') {
            el.attrs['checked'] = { xModel: value, context: 'x-model-checked' };
            eventDef = { xModel: value, modifier: null };
        } else if (inputType === 'radio') {
            const valueAttr = el.attrs['value'];
            const radioValue = valueAttr?.value;
            // value="${v}": kept so the renderer can resolve it
            const radioValueDef = valueAttr && radioValue === undefined ? valueAttr : undefined;
            el.attrs['checked'] = { xModel: value, radioValue, radioValueDef, context: 'x-model-radio' };
            eventDef = { xModel: value, modifier: null };
        } else if (inputType === 'file') {
            eventDef = { xModel: value, modifier: null };
        } else {
            el.attrs['value'] = { xModel: value, context: 'x-model-value' };
            eventName = 'input';
            eventDef = { xModel: value, modifier: null };
        }

        // Chain with an existing user handler instead of clobbering it. The
        // x-model update goes to the BOTTOM of the chain so it runs first and
        // the user handler observes updated state - the same order produced
        // when on-change is written after x-model in the tag.
        const existing = el.events[eventName];
        if (existing) {
            let tail = existing;
            while (tail._chainWith) tail = tail._chainWith;
            tail._chainWith = eventDef;
        } else {
            el.events[eventName] = eventDef;
        }
    }

    /**
     * Handle on-* event attribute
     */
    handleEvent(name, value) {
        value = value.trim();   // whitespace beside a handler is not part of its name
        const fullEventName = name.substring(3);
        let eventName;
        const modifiers = [];

        if (fullEventName === 'click-outside') {
            eventName = 'clickoutside';
        } else {
            // Strip ALL trailing known modifiers (on-click-prevent-stop -> click + [prevent, stop])
            const parts = fullEventName.split('-');
            while (parts.length > 1 && KNOWN_MODIFIERS.has(parts[parts.length - 1])) {
                modifiers.unshift(parts.pop());
            }
            eventName = parts.join('-');
        }

        let eventDef;
        if (this.attrHasSlot && this.attrSlots.length === 1 && !value) {
            // Entire value is a slot (function reference)
            eventDef = { slot: this.attrSlots[0], modifiers };
        } else {
            // Method name string
            eventDef = { method: value, modifiers };
        }

        // Handle chaining
        if (this.currentElement.events[eventName]) {
            eventDef._chainWith = this.currentElement.events[eventName];
        }

        this.currentElement.events[eventName] = eventDef;
    }

    /**
     * Handle regular attribute
     */
    handleRegularAttr(name, value, isBoolean) {
        const tag = this.currentElement.tag;
        const isCustomElement = tag.includes('-');

        // Determine context
        // SECURITY: in any case - HREF is href to the browser
        const lname = name.toLowerCase();
        let context = 'attribute';
        if (lname === 'href' || lname === 'src' || lname === 'action') {
            context = 'url';
        } else if (lname === 'style' || lname === 'srcdoc') {
            context = 'dangerous';
        } else if (isCustomElement) {
            context = 'custom-element-attr';
        }

        if (this.attrHasSlot) {
            // Dynamic attribute
            if (this.attrSlots.length === 1 && (this.attrTemplate === `\x00${this.attrSlots[0]}\x00` || !this.attrTemplate) && !(value && /[^ \t\n\f\r]/.test(value))) {
                // Single slot, entire value (no static text after it; HTML whitespace is not text, a nbsp is)
                this.currentElement.attrs[name] = {
                    slot: this.attrSlots[0],
                    context,
                    attrName: name
                };
            } else {
                // Multiple slots or mixed content
                // Build template string with slot markers
                let template = this.attrTemplate + value;
                this.currentElement.attrs[name] = {
                    slots: this.attrSlots,
                    context,
                    attrName: name,
                    template
                };
            }
        } else if (isBoolean) {
            // Valueless attribute. The HTML parser gives these the empty
            // string; using the name as the value is invisible on a real
            // boolean attribute (any value means on) but wrong everywhere
            // else - `<div class>` became class="class".
            this.currentElement.attrs[name] = { value: '' };
        } else {
            // Static attribute
            this.currentElement.attrs[name] = { value };
        }
    }

    /**
     * Open a new element and push onto stack
     * @param {boolean} selfClosing - True if self-closing tag
     */
    openElement(selfClosing = false) {
        if (!this.currentElement) {
            this.state = State.TEXT;
            return;
        }

        const el = this.currentElement;

        // Resolve a deferred x-model now that every attribute is parsed
        if (el._pendingXModel !== undefined) {
            const xModelValue = el._pendingXModel;
            delete el._pendingXModel;
            this.handleXModel(el, xModelValue);
        }

        const isVoid = VOID_ELEMENTS.has(el.tag) || selfClosing;

        // Add to current container
        this.current.children.push(el);

        if (!isVoid) {
            // Push onto stack and make this the current container
            this.stack.push(this.current);
            this.current = el;
        }

        // Raw-text elements consume everything up to their close tag as text
        if (!isVoid && RAW_TEXT_ELEMENTS.has(el.tag)) {
            this.rawTextTag = el.tag;
            this.state = State.RAWTEXT;
        } else {
            this.state = State.TEXT;
        }

        this.currentElement = null;
    }

    /**
     * Close current element
     */
    closeElement() {
        if (this.stack.length > 0) {
            this.current = this.stack.pop();
        }
    }

    /**
     * Close element by name, handling mismatches
     */
    closeElementByName(tagName) {
        // Find the tag in the stack
        let found = -1;
        if (this.current.type === 'element' && this.current.tag === tagName) {
            this.closeElement();
            return;
        }

        // Search stack for matching tag
        for (let i = this.stack.length - 1; i >= 0; i--) {
            const el = this.stack[i];
            if (el.type === 'element' && el.tag === tagName) {
                found = i;
                break;
            }
        }

        if (found >= 0) {
            // Close everything up to and including the found element: the loop
            // leaves it as current, so one more close. (Simpler than HTML's
            // adoption agency.) This also closes elements whose optional end tag
            // (</li>, </p>) was omitted, which is valid HTML; implied end tags
            // are not implemented.
            while (this.stack.length > found) {
                this.closeElement();
            }
            this.closeElement();
        }
        // If not found, ignore the close tag (browser behavior)
    }

    /**
     * Flush pending text buffer to current container
     */
    flushText() {
        if (this.textBuffer) {
            // Raw-text content is preserved verbatim: no whitespace collapsing,
            // and entities decode only in RCDATA elements (textarea/title) -
            // script/style content stays byte-for-byte per HTML parsing rules.
            if (this.state === State.RAWTEXT) {
                const text = RCDATA_ELEMENTS.has(this.rawTextTag)
                    ? decodeEntities(this.textBuffer)
                    : this.textBuffer;
                if (text) {
                    this.current.children.push({ type: 'text', value: text });
                }
                this.textBuffer = '';
                return;
            }

            // Decode entities
            let text = decodeEntities(this.textBuffer);

            // Whitespace handling:
            // - If text is ONLY whitespace, collapse to single space (unless empty)
            // - Otherwise preserve as-is
            // (HTML's whitespace, not \s: a nonbreaking space is text)
            if (/^[ \t\n\f\r]+$/.test(text)) {
                // Pure whitespace - collapse to single space
                // But only add if we have non-whitespace siblings
                if (this.current.children.length > 0 || text.includes('\n')) {
                    text = ' ';
                } else {
                    text = '';
                }
            }

            if (text) {
                this.current.children.push({
                    type: 'text',
                    value: text
                });
            }

            this.textBuffer = '';
        }
    }
}
