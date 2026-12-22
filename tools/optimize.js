#!/usr/bin/env node
/**
 * VDX Optimizer
 *
 * Copies a source tree for production: minified, its JavaScript checked to parse. A built
 * page re-renders when its source does. Also the lints. See docs/optimization.md.
 *
 * Usage:
 *   node optimize.js -i ./src -o ./dist --minify --sourcemap
 *   node optimize.js -i ./src --lint-only
 *
 * Options (--help lists them all):
 *   --input, -i       Input directory (required)
 *   --output, -o      Output directory (required, except with --lint-only)
 *   --minify, -m      Minify JavaScript, CSS and HTML
 *   --sourcemap, -s   Generate source maps (implies --minify)
 *   --lint-only       Run the lints without transforming (no output required)
 *   --verbose, -v     Show processing details
 *   --dry-run         Preview without writing files
 *   --help, -h        Show help
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { parseError, notUtf8 } from './parse-check.js';
import {
    maskStringsAndComments,
    findComponentClasses,
    buildRegistry as buildTemplateRegistry,
    lintTemplates,
    CHECK_IDS,
    serializeRegistry,
    isDefaultExcluded as isTemplateLintExcluded,
    slotPlaces,
    suppressions,
    harvestOptionsObject,
} from './template-lint.js';
import { INTERNAL_NAMES } from './internal-names.js';
import { tokenize, allTokens, minify, minifyCSS, minifyEmbedded, TokenizeError, isP, isId, isMember, closing, evalOptCalls } from './js-tokens.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// =============================================================================
// CLI Argument Parsing
// =============================================================================

function parseArgs() {
    const args = process.argv.slice(2);
    const options = {
        input: null,
        output: null,
        minify: false,
        sourcemap: false,
        lintOnly: false,
        verbose: false,
        dryRun: false,
        exclude: [],
        templatesOnly: false,
        includeTests: false,
        disable: new Set(),
        failOn: new Set()
    };

    for (let i = 0; i < args.length; i++) {
        switch (args[i]) {
            case '--input':
            case '-i':
                options.input = args[++i];
                break;
            case '--output':
            case '-o':
                options.output = args[++i];
                break;
            case '--minify':
            case '-m':
                options.minify = true;
                break;
            case '--sourcemap':
            case '-s':
                options.sourcemap = true;
                options.minify = true;  // Source maps imply minify
                break;
            case '--lint-only':
            case '-l':
                options.lintOnly = true;
                break;
            case '--auto-fix':
                console.error('--auto-fix was removed: it edited source by name. Run --lint-only, which names each line and what to write.');
                process.exit(1);
                break;
            case '--verbose':
            case '-v':
                options.verbose = true;
                break;
            case '--dry-run':
                options.dryRun = true;
                break;
            case '--strict':
            case '--wrapped-only':
                // Accepted for build and CI lines that still pass them; they change nothing
                break;
            case '--templates-only':
                // Run only the template lint (implies --lint-only)
                options.templatesOnly = true;
                options.lintOnly = true;
                break;
            case '--include-tests':
                // Template lint skips tests/ trees by default (deliberate error cases)
                options.includeTests = true;
                break;
            case '--disable':
                // Comma-separated check ids (e.g. t1-handler)
                for (const id of (args[++i] || '').split(',')) {
                    if (id.trim()) options.disable.add(id.trim());
                }
                break;
            case '--fail-on':
                // Check ids whose findings fail the run, whatever their level
                for (const id of (args[++i] || '').split(',').map(s => s.trim())) {
                    if (id !== CAPTURE && id !== INTERNAL && id !== LINKED_MARKER && !CHECK_IDS.includes(id)) {      // it would pass CI for good; '' too, from a variable that is not set
                        console.error(`Error: --fail-on ${id || '(empty)'}: no such check. They are ${[CAPTURE, INTERNAL, LINKED_MARKER, ...CHECK_IDS].join(', ')}`);
                        process.exit(1);
                    }
                    options.failOn.add(id);
                }
                break;
            case '--emit-registry':
                // Write the component registry (tags -> props/methods/state/
                // events) as JSON - a hook for future editor tooling
                options.emitRegistry = args[++i];
                break;
            case '--exclude':
            case '-x':
                // Comma-separated path prefixes (relative to input) to copy verbatim,
                // skipping everything the build does.
                options.exclude.push(...args[++i].split(',').map(s => s.trim()).filter(Boolean));
                break;
            case '--help':
            case '-h':
                showHelp();
                process.exit(0);
        }
    }

    return options;
}

function showHelp() {
    console.log(`
VDX Optimizer

Copies a source tree for production: minified, its JavaScript checked to parse. A built
page re-renders when its source does. Also the lints.

Usage:
  node optimize.js --input <dir> --output <dir> [options]
  node optimize.js --input <dir> --lint-only

Examples:
  node optimize.js -i ./src -o ./dist --minify --sourcemap
  node optimize.js -i ./src --lint-only              # Lint (CI: exit 2 on an error)

Options:
  --input, -i       Input directory (required)
  --output, -o      Output directory (required, except with --lint-only)
  --minify, -m      Minify JavaScript files; take comments and excess whitespace
                    out of pages, their scripts, and CSS
  --sourcemap, -s   Generate source maps (implies --minify)
  --lint-only, -l   Lint ALL files, writing nothing. Exit code 2 on any error,
                    1 when there was no file to lint; warnings do not affect it
  --strict, --wrapped-only
                    Accepted and change nothing
  --exclude, -x     Comma-separated path prefixes (relative to input) to copy
                    verbatim, as they are
                    e.g. --exclude bundle-demo,tests
  --templates-only  Run only the template binding lint (implies --lint-only)
  --disable         Comma-separated check ids to skip
                    e.g. --disable t1-handler
  --fail-on         Comma-separated check ids whose findings fail the lint, warnings too
                    e.g. --fail-on c1-capture
  --include-tests   Template-lint tests/ trees too (skipped by default -
                    they contain deliberate error cases)
  --emit-registry   Write the component registry (tag -> props/methods/state/
                    events) as JSON, e.g. --emit-registry registry.json
  --verbose, -v     Show detailed processing information, and info findings
  --dry-run         Preview files that would be processed without writing
  --help, -h        Show this help message

What the build does:
  1. With --minify, minifies; with --sourcemap, writes source maps too
  2. Checks that each .js file parses
  3. Names each eval(opt()), which is deprecated; it is left as written

Captured names (lint): contain() re-runs without the template, so a copy of state can be old in it
    const { count } = this.state;
    \${contain(() => html\`\${count}\`)}        // read this.state.count in there

`);
}

// =============================================================================
// Captured names: state a template() copies outside a hand-written contain() and uses inside it
// =============================================================================

const CAPTURE = 'c1-capture';
const INTERNAL = 'c2-internal-name';
const LINKED_MARKER = 'c3-linked-marker';

const isKey = (toks, k) => isP(toks[k + 1], ':') && isP(toks[k - 1], '{', ',');
/** A `(` that calls, or a tag that does: format`...` (html`` is no call here: what it shows is what is in it). */
const isCall = (toks, k) => toks[k].t === 'tpl' ? toks[k].tag !== null && toks[k].tag !== 'html'
    : isP(toks[k], '(') && (toks[k - 1]?.operand || isP(toks[k - 1], '?.'));

function unwrap(toks) {
    while (isP(toks[0], '(') && closing(toks, 0) === toks.length - 1) toks = toks.slice(1, -1);
    return toks;
}

/** Is the whole of toks one function? */
function isFunction(toks) {
    const i = isId(toks[0], 'async') ? 1 : 0;
    if (isId(toks[i], 'function')) return closing(toks, toks.findIndex(t => isP(t, '{') && t.body)) === toks.length - 1;
    return isP(toks[(isP(toks[i], '(') ? closing(toks, i) : i) + 1], '=>');
}

/** The path off `this` at toks[k]: { keys, end }, keys being ['state', 'a', '0'] with null for a computed one. */
function pathAt(source, toks, k) {
    if (!isId(toks[k], 'this')) return null;
    const keys = [];
    for (let end = k + 1; ;) {
        const at = isMember(toks[end]) ? end + 1 : end;
        if (at > end && toks[at]?.t === 'id') keys.push(toks[at].v);
        else if (isP(toks[at], '[')) keys.push(closing(toks, at) === at + 2 ? keyOf(source, toks[at + 1]) : null);
        else return { keys, end };
        end = (isP(toks[at], '[') ? closing(toks, at) : at) + 1;
    }
}
const keyOf = (source, t) => t.t === 'str' ? source.slice(t.s + 1, t.e - 1) : t.t === 'num' ? source.slice(t.s, t.e) : null;
const isState = (keys) => keys[0] === 'state' || keys[0] === 'stores';
/** The whole of this.state or of a store: a read through it is tracked where it happens. */
const isLive = (keys) => isState(keys) && (keys.length === 1 || (keys[0] === 'stores' && (keys.length === 2 ? keys[1] !== null : keys.length === 3 && keys[2] === 'state')));
/** Can two paths be the same state? They name one key of this.state, or one store. */
const sameState = (a, b) => [0, 1].every(i => a[i] == null || b[i] == null || a[i] === b[i]);

/** [from, to] in the source, of each function's body in toks. */
function* functionBodies(toks) {
    for (let k = 0; k < toks.length; k++) {
        if (toks[k].t === 'tpl') for (const ex of toks[k].exprs) yield* functionBodies(ex.tokens);
        if (toks[k].body) yield [toks[k].s, toks[closing(toks, k)].e];
        else if (isP(toks[k], '=>')) yield [toks[k].e, toks[endOfExpression(toks, k + 1, toks.length) - 1].e];
    }
}

/**
 * What an initialiser takes from state: null (nothing, or a function), 'live', or { sure, paths } - sure
 * when it is a path of state and nothing else: anything more takes a parser to be sure of. A function in it
 * reads when it is called, so without a call nothing in there is taken.
 */
function copied(source, init, valueOf) {
    if (!init.length || isFunction(init)) return null;
    const whole = pathAt(source, init, 0);
    const path = !!whole && whole.end === init.length;
    if (path ? isLive(whole.keys) : init.length === 1 && valueOf(init[0]) === 'live') return 'live';
    const flat = [...allTokens(init)], paths = [], called = flat.some((_, k) => isCall(flat, k));
    const later = called ? [] : [...functionBodies(init)];
    let derived = false;
    flat.forEach((t, k) => {
        if (later.some(([from, to]) => t.s >= from && t.s < to)) return;
        const read = pathAt(source, flat, k);
        if (read && isState(read.keys)) paths.push(isP(flat[read.end], '(') ? read.keys.slice(0, -1) : read.keys);      // not the method called
        else if (t.t === 'id' && !isMember(flat[k - 1]) && !isKey(flat, k) && valueOf(t)) derived = true;
    });
    return derived || paths.length ? { sure: path && isState(whole.keys) && !derived, paths } : null;
}

/** The names a pattern binds, each with its path when that of what is destructured is known. */
function* patternNames(source, toks, i, keys) {
    if (toks[i].t === 'id') { yield { t: toks[i], keys }; return; }
    const end = closing(toks, i), object = isP(toks[i], '{');
    for (let k = i + 1, n = 0; k < end; k++) {
        if (isP(toks[k], ',')) { n++; continue; }
        let key = object ? toks[k].v ?? keyOf(source, toks[k]) : String(n);
        if (isP(toks[k], '...')) { key = null; k++; }
        else if (object && isP(toks[k], '[')) { key = null; k = closing(toks, k) + 2; }
        else if (object && isP(toks[k + 1], ':')) k += 2;
        yield* patternNames(source, toks, k, keys ? [...keys, key] : null);
        if (isP(toks[k], '{', '[')) k = closing(toks, k);
        while (k + 1 < end && !isP(toks[k + 1], ',')) k = isP(toks[k + 1], '(', '[', '{') ? closing(toks, k + 1) : k + 1;
    }
}

/** Index just past the expression that starts at toks[i]. */
function endOfExpression(toks, i, to) {
    for (let k = i; k < to; k++) {
        const t = toks[k], prev = toks[k - 1];
        if (isP(t, ',', ';', ')', ']', '}')) return k;
        if (k > i && t.nl && (prev.operand || prev.arrow) && (t.t === 'id' || isP(t, '!', '~', '++', '--'))) return k;
        if (isP(t, '(', '[', '{')) k = closing(toks, k);
    }
    return to;
}

/** The body of every template(): a method, a property, a prototype assignment, with or without eval(opt()). */
function* templateBodies(source, toks) {
    for (let i = 0; i < toks.length; i++) {
        if (toks[i].t === 'tpl') for (const ex of toks[i].exprs) yield* templateBodies(source, ex.tokens);
        if (!isId(toks[i], 'template') && keyOf(source, toks[i]) !== 'template') continue;
        let k = i + 1;
        for (;;) {
            if (isP(toks[k], ':', '=', '=>', ']') || isId(toks[k], 'async', 'function')) k++;
            else if (isId(toks[k], 'eval', 'opt') && isP(toks[k + 1], '(')) k += 2;
            else if (isP(toks[k], '(')) k = closing(toks, k) + 1;
            else break;
        }
        if (isP(toks[k], '{') && toks[k].body) yield { toks, from: k + 1, to: closing(toks, k) };
    }
}

const ASSIGN = ['=', '+=', '-=', '*=', '/=', '??=', '||=', '&&=', '++', '--'];
const ROW = { sure: false, row: true, paths: [] };
const unsure = (held) => held && held !== 'live' ? { ...held, sure: false } : held || null;

/**
 * A contain() re-runs without the template, so state copied into a name outside it and used inside can
 * keep an old value. An error says that pattern is there, not that the text will go stale, and only where it is
 * plain: a `const` that is a path of state (`const n = this.state.n`) or is destructured out of one, bound
 * once, shown or computed with in a contain() that does not itself read that state. All else is a warning:
 * this walk is no parser. What it does not see is listed in docs/optimization.md; a missed spelling is a
 * limit, an error on anything but a copy of state is a bug.
 */
function lintCapturedNames(source) {
    if (!/\bcontain\b/.test(source)) return [];
    const issues = new Map(), suppressed = suppressions(source);
    for (const { toks: body, from: first, to: last } of templateBodies(source, tokenize(source))) {
        const bindings = new Map(), boundAt = new Set(), reads = [], rows = new Set();
        const valueOf = (t) => bindings.get(t.v)?.find(b => b.held)?.held;
        const bind = (t, scopeEnd, held = null) => {
            boundAt.add(t.s);
            if (!bindings.has(t.v)) bindings.set(t.v, []);
            bindings.get(t.v).push({ at: t.s, scopeEnd, held });
        };
        const declare = (toks, k, to, scopeEnd, constant) => {
            for (;;) {
                const patEnd = isP(toks[k], '{', '[') ? closing(toks, k) : k;
                const end = isP(toks[patEnd + 1], '=') ? endOfExpression(toks, patEnd + 2, to) : patEnd + 1;
                const init = unwrap(toks.slice(patEnd + 2, end)), path = pathAt(source, init, 0), value = copied(source, init, valueOf);
                for (const { t, keys } of patternNames(source, toks, k, path?.end === init.length ? path.keys : null)) {
                    const own = patEnd === k ? value : keys ? (isLive(keys) ? 'live' : isState(keys) && { sure: true, paths: [keys] }) : value && { sure: false, paths: [] };
                    bind(t, scopeEnd, constant ? own || null : unsure(own));
                }
                if (!isP(toks[end], ',') || end >= to) return;
                k = end + 1;
            }
        };
        // st: ctx, the contain() these tokens run in; direct: no html`` since it began; attr: in an attribute;
        // soft: a name here is handed to something, not shown
        const walk = (toks, from, to, st) => {
            let callEnd = -1, { scopeEnd, varEnd } = st;
            const outer = [];
            for (let k = from; k < to; k++) {
                const t = toks[k], prev = toks[k - 1], next = toks[k + 1], soft = st.soft || k < callEnd;
                if (t.t === 'tpl') {
                    const html = t.tag === 'html', places = html ? slotPlaces(source, t) : [];
                    t.exprs.forEach((ex, n) => walk(ex.tokens, 0, ex.tokens.length,
                        { ...st, scopeEnd, varEnd, direct: false, attr: html ? places[n] !== 'content' : st.attr, soft: html ? places[n] === 'handed' : soft || isCall(toks, k) }));
                    continue;
                }
                if (isCall(toks, k)) callEnd = Math.max(callEnd, closing(toks, k));
                if (isP(t, '(')) {                              // parameters, and what a catch binds
                    const after = toks[closing(toks, k) + 1];
                    if (isP(after, '=>') || (isP(after, '{') && (after.body || isId(prev, 'catch')))) {
                        for (let j = k + 1; toks[j] !== after; j++) {
                            if (toks[j].t === 'id' && !isMember(toks[j - 1]) && !isP(toks[j - 1], '=') && !isP(toks[j + 1], ':')) bind(toks[j], scopeEnd, rows.has(t) ? ROW : null);
                        }
                    }
                }
                if (isP(t, '{')) { outer.push([scopeEnd, varEnd]); scopeEnd = toks[closing(toks, k)].s; if (t.body) varEnd = scopeEnd; }
                if (isP(t, '}')) [scopeEnd, varEnd] = outer.pop();
                if (isId(t, 'contain') && isP(next, '(') && !st.attr) {
                    const end = closing(toks, k + 1), arg = unwrap(toks.slice(k + 2, endOfExpression(toks, k + 2, end)));
                    const ctx = st.ctx && st.direct ? st.ctx : { at: t.s, arg, sure: !isMember(prev) || isId(toks[k - 2], 'html') };
                    if (isFunction(arg)) walk(arg, 0, arg.length, { ctx, direct: true, attr: false, soft: false, scopeEnd, varEnd });
                    k = end;
                    continue;
                }
                if (t.t !== 'id' || isMember(prev) || boundAt.has(t.s) || isKey(toks, k)) continue;
                if (isId(t, 'const', 'let', 'var') && (next?.t === 'id' || isP(next, '{', '['))) {
                    const head = isP(prev, '(') ? closing(toks, k - 1) : -1;                 // of a for
                    declare(toks, k + 1, to, t.v === 'var' ? varEnd : head < 0 ? scopeEnd : toks[isP(toks[head + 1], '{') ? closing(toks, head + 1) : head].s, t.v === 'const');
                } else if (isP(next, '=>')) bind(t, scopeEnd, rows.has(t) ? ROW : null);
                else if (isP(next, ...ASSIGN)) {
                    bind(t, body[last].s, isP(next, '=') ? unsure(copied(source, toks.slice(k + 2, endOfExpression(toks, k + 2, to)), valueOf)) : null);
                } else if (isP(next, '(') || (isP(next, '?.') && isP(toks[k + 2], '(')) || next?.t === 'tpl') {
                    if (isId(t, 'each', 'memoEach') && isP(next, '(')) rows.add(toks[endOfExpression(toks, k + 2, to) + 1]);
                } else if (st.ctx) {
                    reads.push({ t, ctx: st.ctx, shown: !soft && !isMember(next) && !isP(next, '[') && !(isP(prev, '(') && isP(next, ')'))
                        && (!prev || isId(prev, 'return') || (prev.t === 'p' && !isP(prev, '{', ';', '}', '...'))) });
                }
            }
        };
        walk(body, first, last, { ctx: null, scopeEnd: body[last].s, varEnd: body[last].s });
        // `function n() { }`, `class n { }`: names the walk does not bind
        const named = new Set([...allTokens(body.slice(first, last))].flatMap((t, k, flat) => isId(t, 'function', 'class') ? [flat[k + 1]?.v, flat[k + 2]?.v] : []));
        for (const { t, ctx, shown } of reads) {
            const all = bindings.get(t.v) || [], line = source.slice(0, ctx.at).split('\n').length, key = `${ctx.at}:${t.v}`;
            const held = all.find(b => b.held && b.held !== 'live' && b.at < ctx.at && t.s < b.scopeEnd)?.held;
            if (!held || suppressed(line, CAPTURE)) continue;
            ctx.state ??= [...allTokens(ctx.arg)].flatMap((_, k, arg) => {       // what the contain() itself reads, once
                const read = pathAt(source, arg, k);
                return read && isState(read.keys) && !isP(arg[read.end], ...ASSIGN) ? [read.keys] : [];
            });
            const follows = ctx.state.some(keys => held.paths.some(p => sameState(p, keys)));
            const severity = held.sure && all.length === 1 && ctx.sure && shown && !bindings.has('contain') && !named.has(t.v) && !follows ? 'error' : 'warn';
            if (severity === 'warn' && issues.has(key)) continue;
            const from = held.paths.map(p => 'this' + p.map(x => x === null ? '[...]' : '.' + x).join('')).join(', ') || 'state';
            issues.set(key, { line, checkId: CAPTURE, variable: t.v, severity,
                message: severity === 'error' ? `'${t.v}' copies ${from} outside this contain() and is used inside it. A contain() re-runs without the template, so the copy can be old: read the state, and what it depends on, inside the contain()`
                    : held.row ? `'${t.v}' is a row of a list, used in a contain() inside that row: when the row is replaced under the same key, or moves, the contain() keeps the old one. Use it outside the contain()`
                    : `'${t.v}' may hold a copy of ${from} taken outside this contain() and used inside it, which can be old there: read the state inside the contain()`
                        + (all.length > 1 ? `. '${t.v}' is bound more than once in this template()` : '') });
        }
    }
    return [...issues.values()];
}

/**
 * Lint class-authored components for class fields that shadow declared props
 * (or the reserved children/slots/style properties). The framework removes
 * such fields at mount with a console warning; the correct pattern is to put
 * the default value in `static props`. Understands same-file inheritance
 * (class Sub extends Base extends Component).
 */
function lintClassComponentFields(source, filename = '') {
    const issues = [];
    const options = /\bdefineComponent\s*\(/.test(source);
    if (!options && !/\bclass\b[^{]*?\bextends\b/.test(source)) return issues;

    const masked = maskStringsAndComments(source);
    const lineAt = (pos) => (masked.slice(0, pos).match(/\n/g) || []).length + 1;
    const internal = (pos, cls, kind, key) => issues.push({ line: lineAt(pos), checkId: INTERNAL, severity: 'warn', variable: key, fixable: false, path: '',
        message: `[${cls.label}] ${kind} "${key}" uses a name the framework keeps on the element - rename it; the framework's value and yours overwrite each other` });

    // The options format: defineComponent('tag', { props: { ... } })
    if (options) {
        for (const m of masked.matchAll(/\bdefineComponent\s*\(\s*(['"`])[^'"`\n]*\1\s*,\s*\{/g)) {
            const open = m.index + m[0].length - 1;
            const tag = /(['"`])([^'"`\n]*)\1/.exec(source.slice(m.index, open))[2];
            for (const p of harvestOptionsObject(source, masked, open).props) {
                if (INTERNAL_NAMES.has(p)) internal(open + masked.slice(open).search(new RegExp('\\b' + p.replace(/\$/g, '\\$') + '\\s*:')), { label: tag }, 'Prop', p);
            }
        }
    }

    // Class declarations and expressions, anonymous ones keyed by their tag
    // (template-lint.js findComponentClasses, the one class finder)
    const classes = new Map(); // key -> { label, superName, bodyStart, bodyEnd, props: Set }
    for (const [key, c] of findComponentClasses(source, masked)) {
        classes.set(key, { label: c.label, superName: c.superName, bodyStart: c.bodyStart, bodyEnd: c.bodyEnd, props: new Set() });
    }

    // A class is a component class if its superclass chain (within this file)
    // reaches `Component`
    const isComponentClass = (name, seen = new Set()) => {
        if (seen.has(name)) return false;
        seen.add(name);
        const cls = classes.get(name);
        if (!cls) return false;
        if (cls.superName === 'Component') return true;
        return isComponentClass(cls.superName, seen);
    };

    // Parse `static props = { key: ..., ... }` keys (top level of the object)
    const collectStaticProps = (cls) => {
        const body = masked.slice(cls.bodyStart, cls.bodyEnd);
        const propsMatch = /(?:^|[\n;{}])\s*static\s+props\s*=\s*\{/.exec(body);
        if (!propsMatch) return;
        let i = propsMatch.index + propsMatch[0].length;
        let depth = 1;
        const objStart = i;
        while (i < body.length && depth > 0) {
            if (body[i] === '{' || body[i] === '[' || body[i] === '(') depth++;
            else if (body[i] === '}' || body[i] === ']' || body[i] === ')') depth--;
            i++;
        }
        const objBody = body.slice(objStart, i - 1);
        // Keys at depth 0 of the object: identifier followed by `:` (values may
        // be nested objects - only scan where nesting depth is zero)
        let d = 0;
        let segStart = 0;
        const segments = [];
        for (let k = 0; k < objBody.length; k++) {
            const ch = objBody[k];
            if (ch === '{' || ch === '[' || ch === '(') d++;
            else if (ch === '}' || ch === ']' || ch === ')') d--;
            else if (ch === ',' && d === 0) {
                segments.push(objBody.slice(segStart, k));
                segStart = k + 1;
            }
        }
        segments.push(objBody.slice(segStart));
        for (const seg of segments) {
            const keyMatch = /^\s*([A-Za-z_$][\w$]*)\s*:/.exec(seg);
            if (keyMatch) cls.props.add(keyMatch[1]);
        }
    };

    for (const cls of classes.values()) collectStaticProps(cls);

    // Effective props = own + inherited (same-file chain)
    const effectiveProps = (name) => {
        const result = new Set();
        let current = name;
        const seen = new Set();
        while (current && classes.has(current) && !seen.has(current)) {
            seen.add(current);
            for (const p of classes.get(current).props) result.add(p);
            current = classes.get(current).superName;
        }
        return result;
    };

    const RESERVED_FIELDS = new Set(['children', 'slots', 'style']);

    for (const [name, cls] of classes) {
        if (!isComponentClass(name)) continue;
        const propNames = effectiveProps(name);
        const body = masked.slice(cls.bodyStart, cls.bodyEnd);

        // Names the framework keeps on the element (tools/internal-names.js): own props, and writes
        // anywhere in the body. Fields are reported in the walk below
        for (const p of cls.props) {
            if (INTERNAL_NAMES.has(p)) internal(cls.bodyStart + body.search(new RegExp('\\b' + p.replace(/\$/g, '\\$') + '\\s*:')), cls, 'Prop', p);
        }
        for (const m of body.matchAll(/\bthis\s*\.\s*([A-Za-z_$][\w$]*)\s*(?:[-+*/%&|^]|\*\*|<<|>>>?|&&|\|\||\?\?)?=(?![=>])/g)) {
            if (INTERNAL_NAMES.has(m[1])) internal(cls.bodyStart + m.index, cls, 'Write to', m[1]);
        }

        // Class fields at body depth 0: `identifier =` (not `static`, not a
        // method, not `==`). Member starts follow a newline or `;`.
        let d = 0;
        for (let k = 0; k < body.length; k++) {
            const ch = body[k];
            if (ch === '{' || ch === '(' || ch === '[') { d++; continue; }
            if (ch === '}' || ch === ')' || ch === ']') { d--; continue; }
            if (d !== 0) continue;
            if (k > 0 && body[k - 1] !== '\n' && body[k - 1] !== ';' && body[k - 1] !== ' ') continue;

            const fieldMatch = /^([A-Za-z_$][\w$]*)\s*=[^=]/.exec(body.slice(k, k + 200));
            if (!fieldMatch) continue;
            const fieldName = fieldMatch[1];
            // Skip keywords that precede members, and skip non-member positions
            if (fieldName === 'static' || fieldName === 'get' || fieldName === 'set' || fieldName === 'async') continue;
            // Only consider positions at line start (fields are members, not
            // expressions inside a method - those are at depth > 0 anyway)
            const lineStart = body.lastIndexOf('\n', k) + 1;
            if (body.slice(lineStart, k).trim() !== '') continue;

            if (INTERNAL_NAMES.has(fieldName)) internal(cls.bodyStart + k, cls, 'Class field', fieldName);
            if (propNames.has(fieldName) || RESERVED_FIELDS.has(fieldName)) {
                const absolutePos = cls.bodyStart + k;
                const line = (masked.slice(0, absolutePos).match(/\n/g) || []).length + 1;
                const kind = propNames.has(fieldName) ? 'declared prop' : 'reserved property';
                issues.push({
                    line,
                    variable: fieldName,
                    path: `static props = { ${fieldName}: ... }`,
                    fixable: false,
                    message: `[${cls.label}] Class field "${fieldName}" shadows a ${kind} - the framework removes it at mount; move the default into static props`
                });
            }
            k += fieldMatch[1].length;
        }
    }

    return issues;
}

/**
 * Lint class components for a constructor write to a key its initial state
 * declares with linked(): the marker is installed only when the constructor
 * returns, so the write replaces it and the field is plain state from then on
 * (review r5, D4). Finds a write in the constructor body, and one hop away - in
 * a method of the class (or its same-file chain) the constructor calls as
 * this.m(...). Deeper calls and writes through another module are not seen.
 */
/** The component classes of a masked file, and the walks the linked() checks share over them. */
function classScan(source, masked) {
    const spanAfter = (from) => {   // `from` is just past an opening brace
        let depth = 1, i = from;
        while (i < masked.length && depth > 0) {
            if (masked[i] === '{') depth++;
            else if (masked[i] === '}') depth--;
            i++;
        }
        return [from, i - 1];
    };
    const classes = new Map();
    for (const [key, c] of findComponentClasses(source, masked)) {
        classes.set(key, { label: c.label, superName: c.superName, start: c.bodyStart, end: c.bodyEnd });
    }
    // A method at the class body's top level: `name(...) {` at a line start
    const findMethod = (cls, name) => {
        const re = new RegExp(`(^|\\n)[ \\t]*(?:async[ \\t]+)?${name.replace(/\$/g, '\\$')}[ \\t]*\\([^)]*\\)[ \\t]*\\{`, 'g');
        const body = masked.slice(cls.start, cls.end);
        let d;
        while ((d = re.exec(body)) !== null) {
            const open = cls.start + d.index + d[0].length;
            // depth 0 of the class body only
            let depth = 0;
            for (let k = cls.start; k < cls.start + d.index; k++) {
                if (masked[k] === '{') depth++; else if (masked[k] === '}') depth--;
            }
            if (depth === 0) return spanAfter(open);
        }
        return null;
    };
    const chainMethod = (name, method) => {
        for (let c = name, seen = new Set(); c && classes.has(c) && !seen.has(c); c = classes.get(c).superName) {
            seen.add(c);
            const span = findMethod(classes.get(c), method);
            if (span) return span;
        }
        return null;
    };
    const lineOf = (pos) => (masked.slice(0, pos).match(/\n/g) || []).length + 1;
    // Function bodies nested in [a, b) - arrows and `function`s - run later (a
    // callback handed to a controller or a listener), after the marker is installed
    const deferred = (a, b) => {
        const out = [];
        const close = { '(': ')', '[': ']', '{': '}' };
        const bodyEnd = (k) => {   // k at the first char of a body: end index (exclusive)
            if (masked[k] === '{') return spanAfter(k + 1)[1] + 1;
            const stack = [];
            for (let i = k; i < b; i++) {
                const ch = masked[i];
                if (close[ch]) stack.push(close[ch]);
                else if (stack.length && ch === stack[stack.length - 1]) stack.pop();
                else if (!stack.length && (ch === ',' || ch === ';' || ch === ')' || ch === ']' || ch === '}')) return i;
            }
            return b;
        };
        const text = masked.slice(a, b);
        const re = /=>\s*|\bfunction\b[^(]*\([^)]*\)\s*/g;
        let m;
        while ((m = re.exec(text)) !== null) {
            const k = a + m.index + m[0].length;
            out.push([k, bodyEnd(k)]);
        }
        // A method shorthand in an object literal (`{ onPick() { ... } }`): after `{`
        // or `,`, so a statement such as `if (x) {` is not one
        const sh = /([{,]\s*)(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g;
        while ((m = sh.exec(text)) !== null) {
            if (/^(?:if|for|while|switch|catch|with|function)$/.test(m[2])) continue;
            const k = a + m.index + m[0].length - 1;
            out.push([k, bodyEnd(k)]);
        }
        return out;
    };
    const inside = (ranges, pos) => ranges.some(([s, e]) => pos >= s && pos < e);
    // The initial state: `this.state = {` in the constructor, else a class field `state = {` at the
    // class body's top level. The index just past its `{`, or -1
    const stateLiteral = (cls, ctor) => {
        const lit = ctor && /this\.state\s*=\s*\{/.exec(masked.slice(ctor[0], ctor[1]));
        if (lit) return ctor[0] + lit.index + lit[0].length;
        const fre = /(^|[\n;])[ \t]*state[ \t]*=[ \t]*\{/g;
        const body = masked.slice(cls.start, cls.end);
        let f;
        while ((f = fre.exec(body)) !== null) {
            let depth = 0;
            for (let k = cls.start; k < cls.start + f.index; k++) {
                if (masked[k] === '{') depth++; else if (masked[k] === '}') depth--;
            }
            if (depth === 0) return cls.start + f.index + f[0].length;
        }
        return -1;
    };
    // What the constructor calls on this, outside the callbacks it hands on: one hop
    const ctorCalls = (ctor) => {
        const called = new Set(), later = deferred(ctor[0], ctor[1]), ctorText = masked.slice(ctor[0], ctor[1]);
        for (const c of ctorText.matchAll(/this\.([A-Za-z_$][\w$]*)\s*\(/g)) {
            if (c[1] !== 'constructor' && !inside(later, ctor[0] + c.index)) called.add(c[1]);
        }
        return called;
    };
    return { classes, spanAfter, findMethod, chainMethod, lineOf, deferred, inside, stateLiteral, ctorCalls };
}

function lintLinkedConstructorWrites(source, filename = '') {
    const issues = [];
    if (!/\blinked\s*\(/.test(source) || !/\bclass\b[^{]*?\bextends\b/.test(source)) return issues;
    const masked = maskStringsAndComments(source);
    const { classes, spanAfter, findMethod, chainMethod, lineOf, deferred, inside, stateLiteral } = classScan(source, masked);
    const writes = ([a, b], keys) => {
        const out = [];
        const re = /this\.state\.([A-Za-z_$][\w$]*)\s*(?:=(?!=)|\+=|-=|\+\+|--)/g;
        const text = masked.slice(a, b);
        const later = deferred(a, b);
        let w;
        while ((w = re.exec(text)) !== null) {
            if (keys.has(w[1]) && !inside(later, a + w.index)) out.push({ key: w[1], pos: a + w.index });
        }
        return out;
    };

    for (const [name, cls] of classes) {
        const ctor = findMethod(cls, 'constructor');
        if (!ctor) continue;
        const ctorText = masked.slice(ctor[0], ctor[1]);
        const litOpen = stateLiteral(cls, ctor);
        if (litOpen < 0) continue;
        const [ls, le] = spanAfter(litOpen);
        // Top-level keys of the literal whose value is a linked(...) call
        const keys = new Set();
        let depth = 0, seg = ls;
        const segs = [];
        for (let k = ls; k <= le; k++) {
            const ch = masked[k];
            if (ch === '{' || ch === '[' || ch === '(') depth++;
            else if (ch === '}' || ch === ']' || ch === ')') depth--;
            if ((ch === ',' && depth === 0) || k === le) { segs.push(masked.slice(seg, k)); seg = k + 1; }
        }
        for (const s of segs) {
            const km = /^\s*([A-Za-z_$][\w$]*)\s*:\s*linked\s*\(/.exec(s);
            if (km) keys.add(km[1]);
        }
        if (keys.size === 0) continue;
        const report = (w, via) => issues.push({
            line: lineOf(w.pos),
            variable: w.key,
            path: `this.state.${w.key}`,
            fixable: false,
            message: `[${cls.label}] Constructor writes linked field "${w.key}"${via ? ` (via this.${via}())` : ''} - ` +
                'the write replaces the linked() marker, so the field is plain state; apply it in mounted() or fold it into the value function'
        });
        for (const w of writes(ctor, keys)) report(w, null);
        const called = new Set();
        const callRe = /this\.([A-Za-z_$][\w$]*)\s*\(/g;
        let c;
        const later = deferred(ctor[0], ctor[1]);
        while ((c = callRe.exec(ctorText)) !== null) if (!inside(later, ctor[0] + c.index)) called.add(c[1]);
        for (const method of called) {
            if (method === 'constructor') continue;
            const span = chainMethod(name, method);
            if (span) for (const w of writes(span, keys)) report(w, method);
        }
    }
    return issues;
}

const MARKER = /\b(linked|debounced)\s*\(/g;

/**
 * linked() and debounced() return a marker that is installed only where it is a top-level key of a
 * component's initial state; anywhere else it renders as [object Object]. Reported, as a warning
 * (positions are textual): a marker as a property value nested in the initial state, or in a
 * createStore({...}) argument, and `this.state.<key> = marker` outside the constructor and the methods
 * it calls. A marker held in a variable, `this._x = linked(...)`, or made in a helper is not seen.
 */
function lintLinkedMarkers(source) {
    if (!/\b(?:linked|debounced)\s*\(/.test(source)) return [];
    const masked = maskStringsAndComments(source);
    const { classes, spanAfter, findMethod, chainMethod, lineOf, deferred, inside, stateLiteral, ctorCalls } = classScan(source, masked);
    const suppressed = suppressions(source);
    const issues = new Map();
    const report = (pos, fn, where) => {
        const line = lineOf(pos);
        if (issues.has(pos) || suppressed(line, LINKED_MARKER)) return;
        issues.set(pos, { line, checkId: LINKED_MARKER, severity: 'warn', variable: fn, fixable: false, path: '',
            message: `${fn}() ${where}: the marker is installed only as a top-level key of a component's initial state ` +
                `(this.state = { key: ${fn}(...) } in the constructor, or a state = {...} field); here it renders as [object Object]` });
    };
    // Each marker call in [a, b) that is a property value (`key: linked(`), not in a callback, with the
    // depth of object literals it stands in, counted from `a` (just past a literal's `{`: 0 is its own keys)
    const markerValues = (a, b) => {
        const out = [], later = deferred(a, b);
        for (const m of masked.slice(a, b).matchAll(MARKER)) {
            const pos = a + m.index;
            if (inside(later, pos) || !/[{,]\s*(?:[A-Za-z_$][\w$]*|(['"])[^'"\n]*\1|\[[^\]\n]*\])\s*:\s*$/.test(masked.slice(Math.max(a - 1, pos - 200), pos))) continue;
            let depth = 0;
            for (let k = a; k < pos; k++) { if (masked[k] === '{') depth++; else if (masked[k] === '}') depth--; }
            out.push({ pos, fn: m[1], depth });
        }
        return out;
    };
    const nestedIn = (open, where) => {   // `open` is just past the literal's `{`: depth 1 is a top-level key
        const [ls, le] = spanAfter(open);
        for (const v of markerValues(ls, le)) if (v.depth >= 1) report(v.pos, v.fn, where);
    };

    for (const [name, cls] of classes) {
        const ctor = findMethod(cls, 'constructor');
        const lit = stateLiteral(cls, ctor);
        if (lit >= 0) nestedIn(lit, 'nested in the initial state');
        // `this.state.key = marker` anywhere in the class but the constructor and what it calls, run then
        const atConstruction = [];
        if (ctor) {
            for (const [s, e] of [ctor, ...[...ctorCalls(ctor)].map(m => chainMethod(name, m)).filter(Boolean)]) {
                const later = deferred(s, e);
                atConstruction.push((pos) => pos >= s && pos < e && !inside(later, pos));
            }
        }
        for (const w of masked.slice(cls.start, cls.end).matchAll(/this\.state\.[A-Za-z_$][\w$]*\s*=(?!=)\s*(linked|debounced)\s*\(/g)) {
            const pos = cls.start + w.index;
            if (!atConstruction.some(f => f(pos))) report(pos + w[0].lastIndexOf(w[1]), w[1], 'written to this.state after construction');
        }
    }
    // The options format: a data() that returns its state
    if (/\bdefineComponent\s*\(/.test(source)) {
        for (const d of masked.matchAll(/(^|[^\w$.])data\s*\(\s*\)\s*\{/g)) {
            const [ds, de] = spanAfter(d.index + d[0].length);
            const r = /\breturn\s*\{/.exec(masked.slice(ds, de));
            if (r) nestedIn(ds + r.index + r[0].length, 'nested in the state data() returns');
        }
    }
    for (const s of masked.matchAll(/\bcreateStore\s*\(\s*\{/g)) {
        const [ls, le] = spanAfter(s.index + s[0].length);
        for (const v of markerValues(ls, le)) report(v.pos, v.fn, 'in a createStore({...}) argument');
    }
    return [...issues.values()].sort((x, y) => x.line - y.line);
}

// =============================================================================
// Minification (ported from bundler-esm.js)
// =============================================================================

const VLQ_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function vlqEncode(value) {
    let encoded = '';
    let vlq = value < 0 ? ((-value) << 1) | 1 : value << 1;

    do {
        let digit = vlq & 0x1f;
        vlq >>>= 5;
        if (vlq > 0) digit |= 0x20;
        encoded += VLQ_CHARS[digit];
    } while (vlq > 0);

    return encoded;
}

/**
 * Minify code and optionally generate source map.
 */
function minifyCode(code, generateMap = false, filename = 'source.js') {
    let result = '';
    let i = 0;

    // Source map tracking
    let srcLine = 0, srcCol = 0;
    let outLine = 0, outCol = 0;
    let prevSrcLine = 0, prevSrcCol = 0, prevOutCol = 0;
    let prevNameIdx = 0;
    const mappings = [];
    let currentLineMappings = [];

    // Names array for source map (identifier names)
    const namesArray = [];
    const nameToIndex = new Map();

    function getNameIndex(name) {
        if (nameToIndex.has(name)) {
            return nameToIndex.get(name);
        }
        const idx = namesArray.length;
        namesArray.push(name);
        nameToIndex.set(name, idx);
        return idx;
    }

    function addMapping(name = null) {
        if (!generateMap) return;

        // Build VLQ mapping - 4 segments without name, 5 segments with name
        let mapping = vlqEncode(outCol - prevOutCol) +
            vlqEncode(0) +  // source index always 0
            vlqEncode(srcLine - prevSrcLine) +
            vlqEncode(srcCol - prevSrcCol);

        // Add 5th segment for identifier name
        if (name !== null) {
            const nameIdx = getNameIndex(name);
            mapping += vlqEncode(nameIdx - prevNameIdx);
            prevNameIdx = nameIdx;
        }

        currentLineMappings.push(mapping);
        prevOutCol = outCol;
        prevSrcLine = srcLine;
        prevSrcCol = srcCol;
    }

    function emit(char) {
        result += char;
        if (char === '\n') {
            outLine++;
            outCol = 0;
            prevOutCol = 0;
            if (generateMap) {
                mappings.push(currentLineMappings.join(','));
                currentLineMappings = [];
            }
        } else {
            outCol++;
        }
    }

    // Source position of offset `to` (offsets only ever move forward)
    function seek(to) {
        for (; i < to; i++) {
            if (code[i] === '\n') { srcLine++; srcCol = 0; } else srcCol++;
        }
    }

    addMapping();

    // What is a string, a comment, a regex or a line break is tools/js-tokens.js's answer
    // (the emitter bundler-esm.js shares); this function only keeps the source map.
    minify(code, {
        moduleSpaces: true,
        // by UTF-16 unit, not code point: that is what a source map column counts
        emit: (text) => { for (let k = 0; k < text.length; k++) emit(text[k]); },
        mark: generateMap ? (offset, name) => { seek(offset); addMapping(name); } : null,
    });

    if (generateMap && currentLineMappings.length > 0) {
        mappings.push(currentLineMappings.join(','));
    }

    const output = { code: result };

    if (generateMap) {
        output.map = {
            version: 3,
            sources: [filename],
            sourcesContent: [code],
            names: namesArray,
            mappings: mappings.join(';')
        };
    }

    return output;
}

// =============================================================================
// HTML File Processing
// =============================================================================

/** Does this <script ...> hold JavaScript? JSON, an import map or a text template is kept as written. */
function isJavaScript(openTag) {
    const attrs = new Map();
    for (const m of openTag.slice('<script'.length).matchAll(/([^\s=>"'/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
        const name = m[1].toLowerCase();
        if (!attrs.has(name)) attrs.set(name, m[2] ?? m[3] ?? m[4] ?? '');
    }
    const type = (attrs.get('type') || '').trim().toLowerCase();
    return !attrs.has('src') && (type === '' || type === 'module' || /^(?:text|application)\/(?:x-)?(?:java|ecma)script$/.test(type));
}

// =============================================================================
// File Processing
// =============================================================================

/** The line of each eval(opt()), which the build leaves as it is. */
function evalOptLines(source) {
    if (!/\beval\b/.test(source) || !/\bopt\b/.test(source)) return [];       // nothing to read: not tokenized
    return [...evalOptCalls(tokenize(source))].map(({ toks, i }) => source.slice(0, toks[i].s).split('\n').length);
}

/**
 * Process a single JavaScript file.
 */
function processJsFile(inputPath, outputPath, options) {
    let content = fs.readFileSync(inputPath, 'utf-8');
    const source = content, originalSize = content.length;
    const filename = path.basename(inputPath), evalOpts = evalOptLines(content);

    // Extract shebang if present (e.g., #!/usr/bin/env node)
    let shebang = '';
    if (content.startsWith('#!')) {
        const newlineIdx = content.indexOf('\n');
        if (newlineIdx !== -1) {
            shebang = content.slice(0, newlineIdx + 1);
            content = content.slice(newlineIdx + 1);
        }
    }

    // Minify if requested (CSS/HTML embedded content + JS)
    let sourceMap = null;
    if (options.minify) {
        if (options.sourcemap) {
            // With a source map a `styles:` block stays as written
            const minified = minifyCode(content, true, filename);
            content = minified.code;
            sourceMap = minified.map;
            sourceMap.file = path.basename(outputPath);
            content += `\n//# sourceMappingURL=${path.basename(outputPath)}.map\n`;
        } else {
            content = minifyEmbedded(content);
            const minified = minifyCode(content, false, filename);
            content = minified.code;
        }
    }

    // Restore shebang if present
    if (shebang) {
        content = shebang + content;
        if (sourceMap) sourceMap.mappings = ';' + sourceMap.mappings;
    }

    // Output a browser would refuse at load is not written
    const broken = parseError(content, inputPath);
    if (!options.dryRun && !broken) {
        // Ensure output directory exists
        const outputDir = path.dirname(outputPath);
        if (!fs.existsSync(outputDir)) {
            fs.mkdirSync(outputDir, { recursive: true });
        }

        fs.writeFileSync(outputPath, content);

        if (sourceMap) {
            // A file the build left byte for byte (a bundle minified before, with its map beside it) is
            // still described by that map, back to its real sources: the new one would stop at the bundle
            const kept = content === source && fs.existsSync(inputPath + '.map');
            if (kept) fs.copyFileSync(inputPath + '.map', outputPath + '.map');
            else fs.writeFileSync(outputPath + '.map', JSON.stringify(sourceMap));
        }
    }

    return {
        originalSize,
        outputSize: content.length,
        hasSourceMap: !!sourceMap,
        evalOpts,
        parseError: broken
    };
}

/**
 * Process a single HTML file.
 */
function processHtmlFile(inputPath, outputPath, options) {
    let content = fs.readFileSync(inputPath, 'utf-8');
    const originalSize = content.length;

    // A page is written as it is: only its scripts are read, for the eval(opt()) warning
    const evalOpts = [];
    for (const m of content.matchAll(/(<script(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*>)([^]*?)<\/script(?=[\s/>])/gi)) {
        const before = content.slice(0, m.index + m[1].length).split('\n').length - 1;
        try { if (isJavaScript(m[1])) evalOpts.push(...evalOptLines(m[2]).map(line => line + before)); } catch { /* not JavaScript */ }
    }

    if (!options.dryRun) {
        const outputDir = path.dirname(outputPath);
        if (!fs.existsSync(outputDir)) {
            fs.mkdirSync(outputDir, { recursive: true });
        }
        fs.writeFileSync(outputPath, content);
    }

    return {
        originalSize,
        outputSize: content.length,
        hasSourceMap: false,
        evalOpts
    };
}

/**
 * Process a single CSS file.
 */
function processCssFile(inputPath, outputPath, options) {
    let content = fs.readFileSync(inputPath, 'utf-8');
    const originalSize = content.length;

    if (options.minify) {
        content = minifyCSS(content);
    }

    if (!options.dryRun) {
        const outputDir = path.dirname(outputPath);
        if (!fs.existsSync(outputDir)) {
            fs.mkdirSync(outputDir, { recursive: true });
        }
        fs.writeFileSync(outputPath, content);
    }

    return {
        originalSize,
        outputSize: content.length,
        hasSourceMap: false
    };
}

/**
 * Copy a file without processing.
 */
function copyFile(inputPath, outputPath, options) {
    if (!options.dryRun) {
        const outputDir = path.dirname(outputPath);
        if (!fs.existsSync(outputDir)) {
            fs.mkdirSync(outputDir, { recursive: true });
        }
        fs.copyFileSync(inputPath, outputPath);
    }

    const stats = fs.statSync(inputPath);
    return {
        originalSize: stats.size,
        outputSize: stats.size,
        hasSourceMap: false
    };
}

/**
 * Walk a directory recursively and return all file paths.
 */
function walkDirectory(dir, baseDir = dir) {
    const files = [];
    const entries = fs.readdirSync(dir, { withFileTypes: true });

    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);

        if (entry.isDirectory()) {
            // Skip hidden directories and node_modules
            if (entry.name.startsWith('.') || entry.name === 'node_modules') {
                continue;
            }
            files.push(...walkDirectory(fullPath, baseDir));
        } else if (entry.isFile()) {
            const relativePath = path.relative(baseDir, fullPath);
            files.push(relativePath);
        }
    }

    return files;
}

// =============================================================================
// Main Entry Point
// =============================================================================

/**
 * Lint-only mode: check files for issues without transforming.
 */
function runLintOnly(inputDir, options) {
    console.log(`VDX Optimizer - Lint Mode\n`);
    console.log(`Checking: ${inputDir}\n`);

    const files = walkDirectory(inputDir);
    let errorCount = 0;
    let templateWarnCount = 0;
    let filesWithErrors = 0;
    let checked = 0;

    // Template lint pass 1: component registry over ALL js files (tags and
    // component shapes may be referenced across files)
    const registryFiles = [];
    for (const relativePath of files) {
        const ext = path.extname(relativePath).toLowerCase();
        if (ext !== '.js' && ext !== '.mjs') continue;
        registryFiles.push({
            path: relativePath,
            content: fs.readFileSync(path.join(inputDir, relativePath), 'utf-8'),
            notText: notUtf8(path.join(inputDir, relativePath)),
        });
    }
    const templateRegistry = buildTemplateRegistry(registryFiles);
    if (options.emitRegistry) {
        fs.writeFileSync(options.emitRegistry, JSON.stringify(serializeRegistry(templateRegistry), null, 2) + '\n');
        console.log(`Component registry written to ${options.emitRegistry}\n`);
    }

    for (const relativePath of files) {
        const ext = path.extname(relativePath).toLowerCase();
        if (ext !== '.js' && ext !== '.mjs') continue;

        const inputPath = path.join(inputDir, relativePath);
        const content = fs.readFileSync(inputPath, 'utf-8');

        // A file the tokenizer refuses gets one t0-scan finding from lintTemplates below;
        // nothing else is run on it
        const refused = !!(templateRegistry.scans.get(relativePath) || {}).error;

        let issues = [];
        if (!options.templatesOnly && !refused) {
            issues = options.disable.has(CAPTURE) ? [] : lintCapturedNames(content);
            issues = issues.concat(lintClassComponentFields(content, relativePath));
            issues = issues.concat(lintLinkedConstructorWrites(content, relativePath));
            if (!options.disable.has(LINKED_MARKER)) issues = issues.concat(lintLinkedMarkers(content));
        }
        // tests/ trees are skipped by default - they contain deliberate errors. The checks above do
        // read them, so a refusal there is reported unless only the template lint runs.
        const templateLinted = options.includeTests || !isTemplateLintExcluded(relativePath);
        if (templateLinted || !options.templatesOnly) checked++;
        if (templateLinted || (refused && !options.templatesOnly)) {
            issues = issues.concat(lintTemplates(content, relativePath, templateRegistry, {
                disable: options.disable,
            }));
        } else if (refused) {
            console.error(`Warning: ${relativePath} could not be tokenized - it is excluded from the checks, but its components are missing from the registry`);
        }

        // warns and infos are advisory and never affect exit codes, unless --fail-on names their
        // check; no severity is an error
        const level = (i) => options.failOn.has(i.checkId) ? 'error' : i.severity || 'error';
        const errors = issues.filter(i => level(i) === 'error');
        const warns = issues.filter(i => level(i) === 'warn');
        const infos = options.verbose ? issues.filter(i => level(i) === 'info') : [];

        if (errors.length + warns.length + infos.length > 0) {
            if (errors.length > 0) filesWithErrors++;
            console.log(`\x1b[33m${relativePath}\x1b[0m`);  // Yellow filename

            const idTag = (issue) => issue.checkId ? `[${issue.checkId}] ` : '';
            for (const issue of errors) {
                console.log(`  \x1b[31m✗\x1b[0m Line ${issue.line}: ${idTag(issue)}${issue.message}`);
            }
            for (const issue of warns) {
                console.log(`  \x1b[33m⚠\x1b[0m Line ${issue.line}: ${idTag(issue)}${issue.message}`);
            }
            for (const issue of infos) {
                console.log(`  \x1b[90mℹ Line ${issue.line}: ${idTag(issue)}${issue.message}\x1b[0m`);
            }
            console.log('');

            errorCount += errors.length;
            templateWarnCount += warns.length;
        }
    }

    // As template-lint.js: a run that checked nothing is not a pass
    if (checked === 0) {
        console.error(`Error: no lintable files found in ${inputDir} - nothing was checked`);
        return 1;
    }

    if (templateWarnCount > 0) {
        console.log(`\x1b[33m⚠ ${templateWarnCount} warning(s) - advisory, no effect on exit code\x1b[0m\n`);
    }

    const what = options.templatesOnly ? 'template binding issue' : 'issue';
    if (errorCount === 0) {
        console.log(`\x1b[32m✓ No ${what}s found${templateWarnCount > 0 ? ' that fail the run' : ''}\x1b[0m\n`);
        return 0;
    }
    console.log(`\x1b[31m✗ Found ${errorCount} ${what}(s)\x1b[0m`);
    console.log(`\n  Total: ${errorCount} issue(s) in ${filesWithErrors} file(s)\n`);
    return 2;
}

function main() {
    const options = parseArgs();

    // Handle lint-only mode
    if (options.lintOnly) {
        if (!options.input) {
            console.error('Error: --input is required');
            console.error('Run with --help for usage information');
            process.exit(1);
        }

        const inputDir = path.resolve(options.input);
        if (!fs.existsSync(inputDir)) {
            console.error(`Error: Input directory not found: ${inputDir}`);
            process.exit(1);
        }

        const exitCode = runLintOnly(inputDir, options);
        process.exit(exitCode);
    }

    // Normal optimization mode
    if (!options.input || !options.output) {
        console.error('Error: --input and --output are required');
        console.error('Run with --help for usage information');
        process.exit(1);
    }

    const inputDir = path.resolve(options.input);
    const outputDir = path.resolve(options.output);

    if (!fs.existsSync(inputDir)) {
        console.error(`Error: Input directory not found: ${inputDir}`);
        process.exit(1);
    }

    if (inputDir === outputDir) {
        console.error('Error: Input and output directories cannot be the same');
        console.error('The optimizer always copies files, never modifies in place');
        process.exit(1);
    }

    console.log('VDX Optimizer\n');
    console.log(`Input:  ${inputDir}`);
    console.log(`Output: ${outputDir}`);
    console.log(`Minify: ${options.minify ? 'Yes' : 'No'}`);
    if (options.sourcemap) console.log(`Source maps: Yes`);
    if (options.dryRun) console.log(`Dry run: Yes (no files will be written)`);
    console.log('');

    // Get all files
    const files = walkDirectory(inputDir);
    console.log(`Found ${files.length} files to process\n`);

    let jsCount = 0, htmlCount = 0, otherCount = 0;
    let totalOriginal = 0, totalOutput = 0;
    const brokenFiles = [];
    const refusedFiles = [];
    const evalOpts = [];

    const isExcludedPath = (p) => options.exclude.some(prefix => p === prefix || p.startsWith(prefix + path.sep));
    // With -s the build writes a.js.map itself: one in the input describes other code, and copied after
    // (the directory lists a.js first) it took the place of the one a.js points to
    const written = new Set(files.filter(f => options.sourcemap && /\.m?js$/i.test(f) && !isExcludedPath(f)).map(f => f + '.map'));

    for (const relativePath of files) {
        const inputPath = path.join(inputDir, relativePath);
        const outputPath = path.join(outputDir, relativePath);
        const ext = path.extname(relativePath).toLowerCase();
        if (written.has(relativePath)) {
            if (options.verbose) console.log(`  Not copied: ${relativePath} (the build writes this map)`);
            continue;
        }

        let result;

        // Excluded paths are copied verbatim (no optimization, no minification)
        if (isExcludedPath(relativePath)) {
            result = copyFile(inputPath, outputPath, options);
            otherCount++;
            if (options.verbose) {
                console.log(`  Copy (excluded): ${relativePath}`);
            }
            totalOriginal += result.originalSize;
            totalOutput += result.outputSize;
            continue;
        }

        const notText = /^\.(?:m?js|css|html?)$/.test(ext) && notUtf8(inputPath);
        if (notText) {
            refusedFiles.push({ path: relativePath, why: notText });
            continue;
        }

        if (ext === '.js' || ext === '.mjs') {
            try {
                result = processJsFile(inputPath, outputPath, options);
            } catch (e) {
                if (!(e instanceof TokenizeError)) throw e;
                // Refused, never guessed at: nothing is written for this file
                refusedFiles.push({ path: relativePath, why: e.message });
                jsCount++;
                continue;
            }
            jsCount++;
            if (result.parseError) brokenFiles.push({ path: relativePath, why: result.parseError });
            if (options.verbose) {
                const saved = result.originalSize - result.outputSize;
                const percent = result.originalSize > 0 ? Math.round((saved / result.originalSize) * 100) : 0;
                console.log(`  JS: ${relativePath} (${percent}% saved${result.hasSourceMap ? ' +map' : ''})`);
            }
        } else if (ext === '.html' || ext === '.htm') {
            result = processHtmlFile(inputPath, outputPath, options);
            htmlCount++;
            if (options.verbose) {
                console.log(`  HTML: ${relativePath}`);
            }
        } else if (ext === '.css') {
            result = processCssFile(inputPath, outputPath, options);
            // Count as "other" for now, could add cssCount if needed
            otherCount++;
            if (options.verbose) {
                const saved = result.originalSize - result.outputSize;
                const percent = result.originalSize > 0 ? Math.round((saved / result.originalSize) * 100) : 0;
                console.log(`  CSS: ${relativePath} (${percent}% saved)`);
            }
        } else {
            result = copyFile(inputPath, outputPath, options);
            otherCount++;
            if (options.verbose) {
                console.log(`  Copy: ${relativePath}`);
            }
        }

        for (const line of result.evalOpts || []) evalOpts.push(`${relativePath}: line ${line}`);
        totalOriginal += result.originalSize;
        totalOutput += result.outputSize;
    }

    console.log('\n=== Summary ===');
    console.log(`JavaScript files: ${jsCount}`);
    console.log(`HTML files: ${htmlCount}`);
    console.log(`Other files: ${otherCount}`);
    console.log(`Total input size: ${(totalOriginal / 1024).toFixed(2)} KB`);
    console.log(`Total output size: ${(totalOutput / 1024).toFixed(2)} KB`);
    if (totalOriginal > 0) {
        const saved = totalOriginal - totalOutput;
        const percent = Math.round((saved / totalOriginal) * 100);
        console.log(`Size reduction: ${(saved / 1024).toFixed(2)} KB (${percent}%)`);
    }

    if (evalOpts.length > 0) {
        console.log(`\n\x1b[33m\u26a0 ${evalOpts.length} eval(opt()) left as written; the page needs 'unsafe-eval' in its CSP:\x1b[0m`);
        for (const where of evalOpts) console.log(`    - ${where}`);
        console.log('   opt() is deprecated: VDX\'s tools/scripts/remove-opt.mjs takes it out of the source.');
    }

    if (refusedFiles.length > 0) {
        console.log(`\n\x1b[31m\u274c ${refusedFiles.length} file(s) refused, nothing written for them:\x1b[0m`);
        for (const { path: filePath, why } of refusedFiles) console.log(`    - ${filePath}: ${why}`);
        if (brokenFiles.length === 0) { console.log(''); process.exit(1); }
    }

    // Output a browser would refuse at load: never report success over it
    if (brokenFiles.length > 0) {
        console.log(`\n\x1b[31m❌ ${brokenFiles.length} output file(s) do not parse, and were not written:\x1b[0m`);
        for (const { path: filePath, why } of brokenFiles) console.log(`    - ${filePath}: ${why}`);
        console.log('   If the source itself parses, this is a minifier bug: exclude the file, and report it.\n');
        process.exit(1);
    }

    console.log(`\n${options.dryRun ? 'Dry run complete (no files written)' : 'Done!'}\n`);
}

main();
