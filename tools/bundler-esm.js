#!/usr/bin/env node
/**
 * The bundler of this framework's own lib/ into dist/
 *
 * - Discovers all dependencies from an entry file
 * - Builds dependency graph with import/export tracking
 * - Performs tree shaking to remove unused exports
 * - Handles circular dependencies
 * - Outputs a single bundle with only the entry file's exports
 *
 * It is NOT a general bundler: it finds imports, exports and declarations by pattern, which holds
 * for lib/ as it is written and not for JavaScript at large. Known not to work, and not used by
 * lib/: an entry that exports nothing, a module that exports nothing and is imported for its effect,
 * an imported const under another name, `import (…)` written with a space, a top-level declaration
 * nothing uses whose initialiser has an effect (it is shaken out), a line of a template's text that
 * reads like an import or holds only spaces. It refuses a bundle that does not parse; tests/node/dist-check.mjs and the
 * suite's run through the real bundle say the rest. An application is built with optimize.js, which
 * leaves modules as they are.
 *
 * Usage:
 *   node tools/bundler-esm.js --entry ./lib/framework.js --output ./dist/framework.js
 *   node tools/bundler-esm.js -e ./lib/framework.js -o ./dist/framework.js
 *
 * Options:
 *   --entry, -e    Entry file (required)
 *   --output, -o   Output file (required)
 *   --verbose, -v  Show detailed output
 *   --no-comments  Strip all comments (default: keep licenses)
 */

import fs from 'fs';

/**
 * A bundle that does not parse must never reach dist/. Concatenating modules
 * turns two top-level `const X` in different files into a SyntaxError that no
 * suite in this repo sees - they run lib/ - and that every downstream page
 * hits at load. Refuse loudly, with a non-zero exit.
 */
function assertParses(content, file) {
    const why = parseError(content, file);
    if (!why) return;
    console.error(`\n✗ refusing to write ${file}: it does not parse\n  ${why}`);
    process.exit(1);
}
import path from 'path';
import { fileURLToPath } from 'url';
import { maskStringsAndComments } from './template-lint.js';
import { minify, minifyEmbedded, TokenizeError } from './js-tokens.js';
import { parseError, notUtf8 } from './parse-check.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** A source file's text. One that is not UTF-8 would be written back with its bytes lost: refused. */
function readSource(file) {
    const notText = notUtf8(file);
    if (notText) {
        console.error(`\n✗ refusing ${file}: ${notText}`);
        process.exit(1);
    }
    return fs.readFileSync(file, 'utf-8');
}

// Parse CLI arguments
function parseArgs() {
    const args = process.argv.slice(2);
    const options = {
        entry: null,
        output: null,
        verbose: false,
        keepComments: true,
        compact: false,
        tabs: false,
        sourcemap: false
    };

    for (let i = 0; i < args.length; i++) {
        switch (args[i]) {
            case '--entry':
            case '-e':
                options.entry = args[++i];
                break;
            case '--output':
            case '-o':
                options.output = args[++i];
                break;
            case '--verbose':
            case '-v':
                options.verbose = true;
                break;
            case '--no-comments':
                options.keepComments = false;
                break;
            case '--compact':
            case '-c':
                options.compact = true;
                options.keepComments = false;  // Compact implies no comments
                break;
            case '--tabs':
            case '-t':
                options.tabs = true;
                break;
            case '--sourcemap':
            case '-s':
                options.sourcemap = true;
                options.compact = true;  // Source maps imply compact
                options.keepComments = true;  // Keep comments for minifier to strip (for source map accuracy)
                break;
            case '--help':
            case '-h':
                console.log(`
ESM Bundler with Tree Shaking

Usage:
  node bundler-esm.js                              # Default: bundle all (framework, router, utils)
  node bundler-esm.js -e <file> -o <file> [opts]   # One of the framework's entry files

For the framework's own lib/, not for an application: build that with optimize.js.

Default mode (no arguments):
  Generates minified bundles in dist/ with source maps:
    framework.js + framework.js.map   (tree-shaken, minified)
    router.js + router.js.map         (minified)
    utils.js + utils.js.map           (minified)

  Source maps contain embedded readable source for debugging.
  Just swap lib/ files with dist/ files to distribute your app.

Options:
  --entry, -e     Entry file (for custom single-file mode)
  --output, -o    Output file (for custom single-file mode)
  --verbose, -v   Show detailed output
  --no-comments   Strip all comments (default: keep licenses)
  --tabs, -t      Convert indentation to tabs (smaller, still debuggable)
  --compact, -c   Minify output (strip comments, squash whitespace)
  --sourcemap, -s Minify with source map (.map file alongside output)
  --help, -h      Show this help
`);
                process.exit(0);
        }
    }

    // Entry and output are optional - if not provided, use default mode
    return options;
}

class ModuleInfo {
    constructor(filePath) {
        this.filePath = filePath;
        this.content = '';
        this.imports = [];      // { source, specifiers: [{imported, local}], namespace, default }
        this.exports = [];      // { name, alias, isDefault, isReExport, reExportSource }
        this.dependencies = new Set();
        this.usedExports = new Set();  // Which exports are actually used
        this.usedImports = new Set();  // Which imports are actually used
    }
}

/**
 * Parse import statements from code
 * Handles:
 * - import foo from './bar.js'
 * - import { a, b } from './bar.js'
 * - import { a as b } from './bar.js'
 * - import * as foo from './bar.js'
 * - import './bar.js' (side effects)
 * - import foo, { bar } from './baz.js' (default + named)
 */
function parseImports(code) {
    const imports = [];

    // More comprehensive regex that handles default + named imports
    const importRegex = /import\s+(?:(\w+)\s*,\s*)?(?:(?:{([^}]+)}|\*\s+as\s+(\w+))\s+from\s+)?(?:(\w+)\s+from\s+)?['"]([^'"]+)['"]/g;

    let match;
    while ((match = importRegex.exec(code)) !== null) {
        const [, defaultWithNamed, namedImports, namespaceImport, defaultOnly, source] = match;

        const importInfo = {
            source,
            specifiers: [],
            namespace: null,
            default: null,
            fullMatch: match[0]
        };

        // Default import (either standalone or with named)
        if (defaultWithNamed) {
            importInfo.default = defaultWithNamed;
        } else if (defaultOnly) {
            importInfo.default = defaultOnly;
        }

        if (namespaceImport) {
            importInfo.namespace = namespaceImport;
        }

        if (namedImports) {
            // Parse named imports: { a, b as c, d }
            const specs = namedImports.split(',').map(s => s.trim()).filter(s => s);
            for (const spec of specs) {
                const asMatch = spec.match(/(\w+)\s+as\s+(\w+)/);
                if (asMatch) {
                    importInfo.specifiers.push({
                        imported: asMatch[1],
                        local: asMatch[2]
                    });
                } else {
                    importInfo.specifiers.push({
                        imported: spec,
                        local: spec
                    });
                }
            }
        }

        imports.push(importInfo);
    }

    return imports;
}

/**
 * Parse export statements from code
 * Handles:
 * - export function foo() {}
 * - export const bar = 1
 * - export { a, b }
 * - export { a as b }
 * - export default foo
 * - export { foo } from './bar.js' (re-export)
 * - export * from './bar.js' (re-export all)
 */
function parseExports(code) {
    const exports = [];

    // export function/const/let/var/class/async function
    const declarationRegex = /export\s+(?:async\s+)?(function|const|let|var|class)\s+(\w+)/g;
    let match;
    while ((match = declarationRegex.exec(code)) !== null) {
        exports.push({
            name: match[2],
            alias: null,
            isDefault: false,
            isReExport: false,
            reExportSource: null
        });
    }

    // export { a, b as c } from './source.js' (re-export)
    const reExportRegex = /export\s+{([^}]+)}\s+from\s+['"]([^'"]+)['"]/g;
    while ((match = reExportRegex.exec(code)) !== null) {
        const specs = match[1].split(',').map(s => s.trim()).filter(s => s);
        const source = match[2];
        for (const spec of specs) {
            const asMatch = spec.match(/(\w+)\s+as\s+(\w+)/);
            if (asMatch) {
                exports.push({
                    name: asMatch[1],
                    alias: asMatch[2],
                    isDefault: false,
                    isReExport: true,
                    reExportSource: source
                });
            } else {
                exports.push({
                    name: spec,
                    alias: null,
                    isDefault: false,
                    isReExport: true,
                    reExportSource: source
                });
            }
        }
    }

    // export * from './source.js' (re-export all)
    const reExportAllRegex = /export\s+\*\s+from\s+['"]([^'"]+)['"]/g;
    while ((match = reExportAllRegex.exec(code)) !== null) {
        exports.push({
            name: '*',
            alias: null,
            isDefault: false,
            isReExport: true,
            reExportSource: match[1]
        });
    }

    // export { a, b as c } (named export, not re-export)
    const namedExportRegex = /export\s+{([^}]+)}(?!\s+from)/g;
    while ((match = namedExportRegex.exec(code)) !== null) {
        const specs = match[1].split(',').map(s => s.trim()).filter(s => s);
        for (const spec of specs) {
            const asMatch = spec.match(/(\w+)\s+as\s+(\w+)/);
            if (asMatch) {
                exports.push({
                    name: asMatch[1],
                    alias: asMatch[2],
                    isDefault: false,
                    isReExport: false,
                    reExportSource: null
                });
            } else {
                exports.push({
                    name: spec,
                    alias: null,
                    isDefault: false,
                    isReExport: false,
                    reExportSource: null
                });
            }
        }
    }

    // export default
    const defaultExportRegex = /export\s+default\s+(\w+)/;
    const defaultMatch = code.match(defaultExportRegex);
    if (defaultMatch) {
        exports.push({
            name: defaultMatch[1],
            alias: null,
            isDefault: true,
            isReExport: false,
            reExportSource: null
        });
    }

    return exports;
}

/**
 * Resolve relative import path to absolute file path
 */
function resolveImportPath(fromFile, importSource, baseDir) {
    if (!importSource.startsWith('.')) {
        return null; // External module, not in our bundle
    }

    const fromDir = path.dirname(fromFile);
    const resolved = path.resolve(fromDir, importSource);

    // Return path relative to base directory
    return path.relative(baseDir, resolved);
}

/**
 * Discover all dependencies recursively from entry file
 */
function discoverDependencies(entryFile, baseDir, verbose) {
    const discovered = new Map();  // filePath -> ModuleInfo
    const queue = [entryFile];
    const seen = new Set();

    while (queue.length > 0) {
        const filePath = queue.shift();

        if (seen.has(filePath)) continue;
        seen.add(filePath);

        const absolutePath = path.resolve(baseDir, filePath);

        if (!fs.existsSync(absolutePath)) {
            console.warn(`  ⚠ File not found: ${filePath}`);
            continue;
        }

        const module = new ModuleInfo(filePath);
        module.content = readSource(absolutePath);
        // Scan code, not prose. A JSDoc `@example` line reading `import { x }
        // from './y.js'` is not a dependency, but both scanners are regexes
        // over the whole file, so it used to become one - and a phantom edge
        // to a REAL sibling silently reorders the bundle, which is the only
        // thing a concatenator guarantees. Comments are blanked in place
        // (length and newlines preserved), string CONTENTS are not: the module
        // specifier being read is itself a string.
        let scanned;
        try {
            scanned = maskStringsAndComments(module.content, { keepStringContents: true });
        } catch (e) {
            if (e instanceof TokenizeError) e.file = filePath;
            throw e;
        }
        module.imports = parseImports(scanned);
        module.exports = parseExports(scanned);

        if (verbose) {
            console.log(`  ${filePath}`);
            console.log(`    Imports: ${module.imports.length}, Exports: ${module.exports.length}`);
        }

        // Add dependencies to queue
        for (const imp of module.imports) {
            const depPath = resolveImportPath(absolutePath, imp.source, baseDir);
            if (depPath) {
                module.dependencies.add(depPath);
                if (!seen.has(depPath)) {
                    queue.push(depPath);
                }
            }
        }

        // Handle re-export sources
        for (const exp of module.exports) {
            if (exp.isReExport && exp.reExportSource) {
                const depPath = resolveImportPath(absolutePath, exp.reExportSource, baseDir);
                if (depPath) {
                    module.dependencies.add(depPath);
                    if (!seen.has(depPath)) {
                        queue.push(depPath);
                    }
                }
            }
        }

        discovered.set(filePath, module);
    }

    return discovered;
}

/**
 * Mark exports as used starting from entry file exports
 * This implements tree shaking by tracking what's actually imported
 */
function markUsedExports(modules, entryFile, baseDir, verbose) {
    const entryModule = modules.get(entryFile);
    if (!entryModule) return;

    // Start with all exports from entry file as used
    for (const exp of entryModule.exports) {
        entryModule.usedExports.add(exp.alias || exp.name);
    }

    // Propagate usage through the dependency graph
    let changed = true;
    while (changed) {
        changed = false;

        for (const [filePath, module] of modules) {
            // For each used export, find what it depends on
            for (const usedExportName of module.usedExports) {
                // Find the export
                const exp = module.exports.find(e =>
                    (e.alias || e.name) === usedExportName || e.name === usedExportName
                );

                if (!exp) continue;

                // If it's a re-export, mark the source as used
                if (exp.isReExport && exp.reExportSource) {
                    const depPath = resolveImportPath(
                        path.resolve(baseDir, filePath),
                        exp.reExportSource,
                        baseDir
                    );

                    if (depPath && modules.has(depPath)) {
                        const depModule = modules.get(depPath);
                        const exportName = exp.name === '*' ? '*' : exp.name;

                        if (exportName === '*') {
                            // Mark all exports from source as used
                            for (const depExp of depModule.exports) {
                                if (!depModule.usedExports.has(depExp.alias || depExp.name)) {
                                    depModule.usedExports.add(depExp.alias || depExp.name);
                                    changed = true;
                                }
                            }
                        } else if (!depModule.usedExports.has(exportName)) {
                            depModule.usedExports.add(exportName);
                            changed = true;
                        }
                    }
                }
            }

            // Mark imports as used if they're needed by used code
            // For simplicity, if a module has any used exports, consider all its imports used
            if (module.usedExports.size > 0) {
                for (const imp of module.imports) {
                    const depPath = resolveImportPath(
                        path.resolve(baseDir, filePath),
                        imp.source,
                        baseDir
                    );

                    if (!depPath || !modules.has(depPath)) continue;

                    const depModule = modules.get(depPath);

                    // Mark the specific imports as used
                    if (imp.namespace) {
                        // Namespace import - mark all exports as used
                        for (const depExp of depModule.exports) {
                            if (!depModule.usedExports.has(depExp.alias || depExp.name)) {
                                depModule.usedExports.add(depExp.alias || depExp.name);
                                changed = true;
                            }
                        }
                    }

                    if (imp.default) {
                        // Default import
                        const defaultExp = depModule.exports.find(e => e.isDefault);
                        if (defaultExp && !depModule.usedExports.has(defaultExp.name)) {
                            depModule.usedExports.add(defaultExp.name);
                            changed = true;
                        }
                    }

                    for (const spec of imp.specifiers) {
                        if (!depModule.usedExports.has(spec.imported)) {
                            depModule.usedExports.add(spec.imported);
                            changed = true;
                        }
                    }

                    // Side-effect import (no default, no namespace, no specifiers)
                    // Include all exports from the module
                    if (!imp.default && !imp.namespace && imp.specifiers.length === 0) {
                        for (const depExp of depModule.exports) {
                            const exportName = depExp.alias || depExp.name;
                            if (!depModule.usedExports.has(exportName)) {
                                depModule.usedExports.add(exportName);
                                changed = true;
                            }
                        }
                    }
                }
            }
        }
    }

    if (verbose) {
        console.log('\nUsed exports per module:');
        for (const [filePath, module] of modules) {
            if (module.usedExports.size > 0) {
                console.log(`  ${path.basename(filePath)}: ${[...module.usedExports].join(', ')}`);
            }
        }
    }
}

/**
 * Topological sort of modules based on dependencies
 * Handles circular dependencies gracefully
 */
function topologicalSort(modules, verbose) {
    const sorted = [];
    const visited = new Set();
    const visiting = new Set();

    function visit(filePath) {
        if (visited.has(filePath)) return;

        if (visiting.has(filePath)) {
            if (verbose) {
                console.log(`  ⚠ Circular dependency: ${path.basename(filePath)}`);
            }
            return;
        }

        visiting.add(filePath);
        const module = modules.get(filePath);

        if (module) {
            for (const dep of module.dependencies) {
                if (modules.has(dep)) {
                    visit(dep);
                }
            }
        }

        visiting.delete(filePath);
        visited.add(filePath);
        sorted.push(filePath);
    }

    for (const filePath of modules.keys()) {
        visit(filePath);
    }

    return sorted;
}

/**
 * Remove import and export statements from code
 */
function stripImportsExports(code) {
    let result = '';
    let i = 0;
    const len = code.length;

    while (i < len) {
        // Preserve comments verbatim: their contents must NEVER be scanned for
        // import/export keywords. A JSDoc line such as
        //   *  import - reactivity.js must not import from template-renderer. */
        // was matching the keyword check below, which then deleted from "import"
        // to end-of-line - taking the comment's closing */ with it. The comment
        // became unterminated and swallowed the declaration on the next line
        // (e.g. `let nextRenderFlushHook = null;`), producing a ReferenceError in
        // the shipped bundle. Copy comments through untouched instead.
        if (code[i] === '/' && code[i + 1] === '/') {
            const start = i;
            while (i < len && code[i] !== '\n') i++;
            result += code.substring(start, i);
            continue;
        }
        if (code[i] === '/' && code[i + 1] === '*') {
            const start = i;
            i += 2;
            while (i < len && !(code[i] === '*' && code[i + 1] === '/')) i++;
            i = Math.min(len, i + 2); // include the closing */
            result += code.substring(start, i);
            continue;
        }

        // Check for 'import' keyword
        if (code.substring(i, i + 6) === 'import' &&
            (i === 0 || /\s/.test(code[i - 1])) &&
            (i + 6 >= len || /\s/.test(code[i + 6]))) {

            i += 6;

            // Skip entire import statement
            let braceDepth = 0;
            while (i < len) {
                if (code[i] === '{') braceDepth++;
                if (code[i] === '}') braceDepth--;
                if (braceDepth === 0 && code[i] === ';') {
                    i++;
                    break;
                }
                // Handle import without semicolon (end of line)
                if (braceDepth === 0 && code[i] === '\n') {
                    break;
                }
                i++;
            }

            while (i < len && /[\s]/.test(code[i])) i++;
            continue;
        }

        // Check for 'export' keyword
        if (code.substring(i, i + 6) === 'export' &&
            (i === 0 || /\s/.test(code[i - 1])) &&
            (i + 6 >= len || /\s/.test(code[i + 6]))) {

            i += 6;
            while (i < len && /\s/.test(code[i])) i++;

            // export { ... } from '...' or export { ... }
            if (code[i] === '{') {
                let braceDepth = 1;
                i++;

                while (i < len && braceDepth > 0) {
                    if (code[i] === '{') braceDepth++;
                    if (code[i] === '}') braceDepth--;
                    i++;
                }

                while (i < len && code[i] !== ';' && code[i] !== '\n') i++;
                if (code[i] === ';') i++;

                while (i < len && /[\s]/.test(code[i])) i++;
                continue;
            }

            // export * from '...'
            if (code[i] === '*') {
                while (i < len && code[i] !== ';' && code[i] !== '\n') i++;
                if (code[i] === ';') i++;
                while (i < len && /[\s]/.test(code[i])) i++;
                continue;
            }

            // export default
            if (code.substring(i, i + 7) === 'default') {
                i += 7;
                while (i < len && /\s/.test(code[i])) i++;
            }

            continue;
        }

        result += code[i];
        i++;
    }

    return result;
}

/**
 * Strip comments but keep licenses
 */
function stripComments(code, keepLicenses = true) {
    let result = '';
    let i = 0;
    const len = code.length;

    while (i < len) {
        // Regex literals
        if (code[i] === '/') {
            let j = i - 1;
            while (j >= 0 && /\s/.test(code[j])) j--;

            const prevChar = j >= 0 ? code[j] : '';
            const isLikelyRegex = j < 0 ||
                                '=([{,;!&|?:\n'.includes(prevChar) ||
                                code.substring(Math.max(0, j - 5), j + 1).match(/return$/);

            if (isLikelyRegex && code[i + 1] !== '/' && code[i + 1] !== '*') {
                result += code[i];
                i++;

                while (i < len) {
                    if (code[i] === '\\' && i + 1 < len) {
                        result += code[i] + code[i + 1];
                        i += 2;
                    } else if (code[i] === '/') {
                        result += code[i];
                        i++;
                        while (i < len && /[gimsuvy]/.test(code[i])) {
                            result += code[i];
                            i++;
                        }
                        break;
                    } else {
                        result += code[i];
                        i++;
                    }
                }
                continue;
            }
        }

        // Single-line comment
        if (code[i] === '/' && code[i + 1] === '/') {
            i += 2;
            while (i < len && code[i] !== '\n') i++;
            if (i < len) {
                result += '\n';
                i++;
            }
            continue;
        }

        // Multi-line comment
        if (code[i] === '/' && code[i + 1] === '*') {
            i += 2;
            let commentText = '';

            while (i < len - 1) {
                if (code[i] === '*' && code[i + 1] === '/') break;
                commentText += code[i];
                i++;
            }

            const isLicense = keepLicenses && (
                commentText.includes('@license') ||
                commentText.includes('Copyright') ||
                commentText.includes('(c)') ||
                commentText.includes('MIT') ||
                commentText.includes('Apache')
            );

            if (isLicense) {
                result += '/*' + commentText + '*/';
            }

            i += 2;
            continue;
        }

        // String literals
        if (code[i] === '"' || code[i] === "'") {
            const quote = code[i];
            result += code[i];
            i++;

            while (i < len) {
                if (code[i] === '\\' && i + 1 < len) {
                    result += code[i] + code[i + 1];
                    i += 2;
                } else if (code[i] === quote) {
                    result += code[i];
                    i++;
                    break;
                } else {
                    result += code[i];
                    i++;
                }
            }
            continue;
        }

        // Template literals
        if (code[i] === '`') {
            result += code[i];
            i++;

            while (i < len) {
                if (code[i] === '\\' && i + 1 < len) {
                    result += code[i] + code[i + 1];
                    i += 2;
                } else if (code[i] === '$' && i + 1 < len && code[i + 1] === '{') {
                    result += code[i] + code[i + 1];
                    i += 2;

                    let braceDepth = 1;
                    while (i < len && braceDepth > 0) {
                        if (code[i] === '"' || code[i] === "'" || code[i] === '`') {
                            const quote = code[i];
                            result += code[i];
                            i++;

                            while (i < len) {
                                if (code[i] === '\\' && i + 1 < len) {
                                    result += code[i] + code[i + 1];
                                    i += 2;
                                } else if (code[i] === quote) {
                                    result += code[i];
                                    i++;
                                    break;
                                } else {
                                    result += code[i];
                                    i++;
                                }
                            }
                            continue;
                        }

                        if (code[i] === '{') braceDepth++;
                        if (code[i] === '}') braceDepth--;

                        result += code[i];
                        i++;
                    }
                } else if (code[i] === '`') {
                    result += code[i];
                    i++;
                    break;
                } else {
                    result += code[i];
                    i++;
                }
            }
            continue;
        }

        result += code[i];
        i++;
    }

    return result;
}

/**
 * Extract top-level declarations from code
 * Returns array of { name, code, startIndex, endIndex }
 */
function extractDeclarations(code) {
    const declarations = [];

    // Match function declarations
    const funcRegex = /^((?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\([^)]*\)\s*\{)/gm;
    let match;

    while ((match = funcRegex.exec(code)) !== null) {
        const name = match[2];
        const startIndex = match.index;
        const endIndex = findBlockEnd(code, match.index + match[1].length - 1);
        if (endIndex > startIndex) {
            declarations.push({
                name,
                code: code.substring(startIndex, endIndex),
                startIndex,
                endIndex,
                type: 'function'
            });
        }
    }

    // Match class declarations
    const classRegex = /^(class\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:extends\s+[A-Za-z_$][A-Za-z0-9_$.]*)?\s*\{)/gm;
    while ((match = classRegex.exec(code)) !== null) {
        const name = match[2];
        const startIndex = match.index;
        const endIndex = findBlockEnd(code, match.index + match[1].length - 1);
        if (endIndex > startIndex) {
            declarations.push({
                name,
                code: code.substring(startIndex, endIndex),
                startIndex,
                endIndex,
                type: 'class'
            });
        }
    }

    // Match const/let/var declarations (simple single-line or until semicolon)
    const varRegex = /^(const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=/gm;
    while ((match = varRegex.exec(code)) !== null) {
        const name = match[2];
        const startIndex = match.index;
        // Find the end - either semicolon or end of object/array/function
        let endIndex = findDeclarationEnd(code, startIndex);
        if (endIndex > startIndex) {
            declarations.push({
                name,
                code: code.substring(startIndex, endIndex),
                startIndex,
                endIndex,
                type: 'variable'
            });
        }
    }

    // Sort by startIndex to maintain order
    declarations.sort((a, b) => a.startIndex - b.startIndex);

    return declarations;
}

/**
 * Find the end of a block (matching closing brace)
 */
function findBlockEnd(code, openBraceIndex) {
    let depth = 1;
    let i = openBraceIndex + 1;
    const len = code.length;

    while (i < len && depth > 0) {
        const char = code[i];

        // Skip strings
        if (char === '"' || char === "'" || char === '`') {
            i = skipString(code, i);
            continue;
        }

        // Skip comments
        if (char === '/' && code[i + 1] === '/') {
            while (i < len && code[i] !== '\n') i++;
            i++;
            continue;
        }
        if (char === '/' && code[i + 1] === '*') {
            i += 2;
            while (i < len - 1 && !(code[i] === '*' && code[i + 1] === '/')) i++;
            i += 2;
            continue;
        }

        if (char === '{') depth++;
        if (char === '}') depth--;
        i++;
    }

    return i;
}

/**
 * Find the end of a variable declaration
 */
function findDeclarationEnd(code, startIndex) {
    let i = startIndex;
    const len = code.length;
    let depth = 0;
    let sawArrow = false;

    while (i < len) {
        const char = code[i];

        // Skip strings
        if (char === '"' || char === "'" || char === '`') {
            i = skipString(code, i);
            continue;
        }

        // Skip comments
        if (char === '/' && code[i + 1] === '/') {
            while (i < len && code[i] !== '\n') i++;
            continue;
        }
        if (char === '/' && code[i + 1] === '*') {
            i += 2;
            while (i < len - 1 && !(code[i] === '*' && code[i + 1] === '/')) i++;
            i += 2;
            continue;
        }

        // Track braces/brackets/parens for objects, arrays, arrow functions
        if (char === '{' || char === '[' || char === '(') depth++;
        if (char === '}' || char === ']' || char === ')') depth--;

        // Detect arrow function
        if (char === '=' && code[i + 1] === '>') {
            sawArrow = true;
            i += 2;
            continue;
        }

        // End at semicolon when depth is 0
        if (depth === 0 && char === ';') {
            return i + 1;
        }

        // End at newline when depth is 0 (unless we're in an arrow function body)
        if (depth === 0 && char === '\n' && i > startIndex + 10) {
            // Check if next non-whitespace is a new declaration or statement
            let j = i + 1;
            while (j < len && (code[j] === ' ' || code[j] === '\t')) j++;

            // If we saw an arrow and the next line continues the expression, keep going
            if (sawArrow) {
                // Arrow function implicit return - continue until we hit a semicolon or a clear break
                // Skip over the expression
                i++;
                continue;
            }

            if (j < len && /[a-zA-Z_$})\]]/.test(code[j])) {
                // Likely end of declaration
                return i;
            }
        }

        i++;
    }

    return len;
}

/**
 * Skip past a string literal
 */
function skipString(code, startIndex) {
    const quote = code[startIndex];
    let i = startIndex + 1;
    const len = code.length;

    while (i < len) {
        if (code[i] === '\\' && i + 1 < len) {
            i += 2;
            continue;
        }
        if (code[i] === quote) {
            if (quote === '`') {
                return i + 1;
            }
            return i + 1;
        }
        // Handle template literal interpolation
        if (quote === '`' && code[i] === '$' && code[i + 1] === '{') {
            i += 2;
            let depth = 1;
            while (i < len && depth > 0) {
                if (code[i] === '{') depth++;
                if (code[i] === '}') depth--;
                if (code[i] === '"' || code[i] === "'" || code[i] === '`') {
                    i = skipString(code, i);
                    continue;
                }
                i++;
            }
            continue;
        }
        i++;
    }

    return len;
}

/**
 * Find all identifier references in a code block
 * Uses simple word boundary matching - may have false positives but that's OK
 */
function findReferences(code, allNames) {
    const refs = new Set();

    for (const name of allNames) {
        // Match word boundaries - \b doesn't work well with $ in names
        const regex = new RegExp(`(?<![A-Za-z0-9_$])${escapeRegex(name)}(?![A-Za-z0-9_$])`, 'g');
        if (regex.test(code)) {
            refs.add(name);
        }
    }

    return refs;
}

/**
 * Escape special regex characters
 */
function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Perform function-level tree shaking on code
 * Returns code with unused declarations removed
 */
function treeshakeCode(code, usedExports, verbose) {
    const declarations = extractDeclarations(code);

    if (declarations.length === 0) {
        return code;
    }

    // Build name -> declaration map
    const declMap = new Map();
    for (const decl of declarations) {
        declMap.set(decl.name, decl);
    }

    const allNames = new Set(declMap.keys());

    // Build reference graph
    const references = new Map();
    for (const decl of declarations) {
        const refs = findReferences(decl.code, allNames);
        refs.delete(decl.name); // Remove self-reference
        references.set(decl.name, refs);
    }

    // Find code outside declarations (top-level statements)
    // Remove all declaration code from the full code to get only top-level statements
    let topLevelCode = code;
    const sortedByEnd = [...declarations].sort((a, b) => b.startIndex - a.startIndex);
    for (const decl of sortedByEnd) {
        topLevelCode = topLevelCode.substring(0, decl.startIndex) + topLevelCode.substring(decl.endIndex);
    }
    const topLevelRefs = findReferences(topLevelCode, allNames);

    // Start with used exports and transitively find all needed declarations
    const needed = new Set();

    // Add exports and their transitive dependencies
    for (const exportName of usedExports) {
        if (declMap.has(exportName)) {
            addTransitiveDeps(exportName, needed, references, declMap);
        }
    }

    // Add anything referenced at top level
    for (const ref of topLevelRefs) {
        if (declMap.has(ref)) {
            addTransitiveDeps(ref, needed, references, declMap);
        }
    }

    // If nothing was identified as needed, keep everything (conservative)
    if (needed.size === 0 && declarations.length > 0) {
        return code;
    }

    // Remove unused declarations
    let result = code;
    const removed = [];

    // Sort declarations by startIndex descending to remove from end first
    const sortedDecls = [...declarations].sort((a, b) => b.startIndex - a.startIndex);

    for (const decl of sortedDecls) {
        if (!needed.has(decl.name)) {
            removed.push(decl.name);
            result = result.substring(0, decl.startIndex) + result.substring(decl.endIndex);
        }
    }

    if (verbose && removed.length > 0) {
        console.log(`    Removed: ${removed.join(', ')}`);
    }

    return result;
}

/**
 * Recursively add transitive dependencies
 */
function addTransitiveDeps(name, needed, references, declMap) {
    if (needed.has(name)) return;
    if (!declMap.has(name)) return;

    needed.add(name);

    const refs = references.get(name);
    if (refs) {
        for (const ref of refs) {
            addTransitiveDeps(ref, needed, references, declMap);
        }
    }
}

/**
 * VLQ encoding for source maps
 */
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
 * Minify code and optionally generate source map
 * @param {string} code - Source code to minify
 * @param {boolean} generateMap - Whether to generate source map
 * @param {Array} fileMap - Optional array of {file, startLine, endLine, content} for multi-file source maps
 * @returns {{code: string, map?: object}} - Minified code and optional source map
 */
function minifyCode(code, generateMap = false, fileMap = null) {
    let result = '';
    let i = 0;

    // Source map tracking
    let srcLine = 0, srcCol = 0;
    let outLine = 0, outCol = 0;
    let prevSrcLine = 0, prevSrcCol = 0, prevOutCol = 0;
    let prevSrcIndex = 0;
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

    // Multi-file tracking
    let currentFileIndex = -1;
    let currentFileStartLine = 0;

    // Build source file lookup if fileMap provided
    // Returns -1 if line is not in any tracked file (e.g., header, aliases)
    function getSourceIndex(line) {
        if (!fileMap || fileMap.length === 0) return 0;

        for (let idx = 0; idx < fileMap.length; idx++) {
            const f = fileMap[idx];
            if (line >= f.startLine && line < f.endLine) {
                if (idx !== currentFileIndex) {
                    currentFileIndex = idx;
                    currentFileStartLine = f.startLine;
                }
                return idx;
            }
        }
        return -1;  // Not in any tracked file
    }

    function addMapping(name = null) {
        if (!generateMap) return;

        const srcIndex = fileMap ? getSourceIndex(srcLine) : 0;

        // Skip mapping for lines not in any tracked file (header, aliases, etc.)
        if (srcIndex === -1) return;

        // Calculate line relative to current file's start
        const relativeLine = srcLine - currentFileStartLine;

        // Build VLQ mapping - 4 segments without name, 5 segments with name
        let mapping = vlqEncode(outCol - prevOutCol) +
            vlqEncode(srcIndex - prevSrcIndex) +
            vlqEncode(relativeLine - prevSrcLine) +
            vlqEncode(srcCol - prevSrcCol);

        // Add 5th segment for identifier name
        if (name !== null) {
            const nameIdx = getNameIndex(name);
            mapping += vlqEncode(nameIdx - prevNameIdx);
            prevNameIdx = nameIdx;
        }

        currentLineMappings.push(mapping);
        prevOutCol = outCol;
        prevSrcIndex = srcIndex;
        prevSrcLine = relativeLine;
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

    // Add initial mapping
    addMapping();

    // What is a string, a comment, a regex or a line break is tools/js-tokens.js's answer;
    // this function only keeps the source map.
    minify(code, {
        // by UTF-16 unit, not code point: that is what a source map column counts
        emit: (text) => { for (let k = 0; k < text.length; k++) emit(text[k]); },
        mark: generateMap ? (offset, name) => { seek(offset); addMapping(name); } : null,
    });

    // Finalize mappings
    if (generateMap && currentLineMappings.length > 0) {
        mappings.push(currentLineMappings.join(','));
    }

    const output = { code: result };

    if (generateMap) {
        if (fileMap && fileMap.length > 0) {
            // Multi-file source map
            output.map = {
                version: 3,
                sources: fileMap.map(f => f.file),
                sourcesContent: fileMap.map(f => f.content),
                names: namesArray,
                mappings: mappings.join(';')
            };
        } else {
            // Single-file source map (caller fills in sources)
            output.map = {
                version: 3,
                sources: [],
                sourcesContent: [code],
                names: namesArray,
                mappings: mappings.join(';')
            };
        }
    }

    return output;
}

/**
 * Resolve the actual local binding name for an export
 * Traces through re-exports to find the original binding
 */
function resolveExportBinding(exportName, sourceModule, modules, baseDir, visited = new Set()) {
    // Prevent infinite loops in circular re-exports
    const key = `${sourceModule.filePath}:${exportName}`;
    if (visited.has(key)) return exportName;
    visited.add(key);

    // Find the export in the source module
    const exp = sourceModule.exports.find(e =>
        e.alias === exportName || (!e.alias && e.name === exportName)
    );

    if (!exp) {
        // Not found - return original name
        return exportName;
    }

    // If this export is aliased (e.g., createElement as h), the actual binding is exp.name
    const actualName = exp.name;

    // If it's a re-export, trace further
    if (exp.isReExport && exp.reExportSource) {
        const depPath = resolveImportPath(
            path.resolve(baseDir, sourceModule.filePath),
            exp.reExportSource,
            baseDir
        );

        if (depPath && modules.has(depPath)) {
            const depModule = modules.get(depPath);
            return resolveExportBinding(actualName, depModule, modules, baseDir, visited);
        }
    }

    return actualName;
}

/**
 * Generate namespace object for namespace imports
 */
function generateNamespaceObject(module, namespaceName) {
    const exports = module.exports
        .filter(e => !e.isDefault && !e.isReExport)
        .map(e => `    ${e.alias || e.name}: ${e.name}`)
        .join(',\n');

    return `const ${namespaceName} = {\n${exports}\n};\n`;
}

/**
 * Generate the final bundle
 * Returns { bundle, fileMap } where fileMap tracks original file positions
 */
function generateBundle(modules, sortedFiles, entryFile, baseDir, keepComments, verbose, compact, tabs) {
    const entryModule = modules.get(entryFile);

    // Track file positions for source maps
    // Each entry: { file, startLine, endLine, content }
    const fileMap = [];
    let currentLine = 0;

    function countLines(str) {
        return (str.match(/\n/g) || []).length;
    }

    // Header - minimal in compact mode
    let bundle = compact
        ? `/*! ESM Bundle | ${new Date().toISOString().split('T')[0]} */\n`
        : `/**
 * ESM Bundle
 * Generated: ${new Date().toISOString()}
 * Entry: ${entryFile}
 */

`;
    currentLine += countLines(bundle);

    // Track defined names to detect duplicates
    const definedNames = new Map();

    // Collect all import aliases that need const declarations
    // Maps localName -> actualBindingName
    const importAliases = new Map();

    // First pass: collect import aliases from all modules
    for (const [filePath, module] of modules) {
        if (module.usedExports.size === 0 && filePath !== entryFile) {
            continue;
        }

        for (const imp of module.imports) {
            const depPath = resolveImportPath(
                path.resolve(baseDir, filePath),
                imp.source,
                baseDir
            );

            if (!depPath || !modules.has(depPath)) continue;
            const depModule = modules.get(depPath);

            // Handle named imports with aliases: import { foo as bar }
            for (const spec of imp.specifiers) {
                if (spec.local !== spec.imported) {
                    // Local name differs from imported name
                    // Resolve the actual binding name through the export chain
                    const actualBinding = resolveExportBinding(spec.imported, depModule, modules, baseDir);
                    if (actualBinding !== spec.local) {
                        importAliases.set(spec.local, actualBinding);
                    }
                } else {
                    // Same name, but might be an alias in the source module
                    // e.g., import { h } where h is exported as createElement as h
                    const actualBinding = resolveExportBinding(spec.imported, depModule, modules, baseDir);
                    if (actualBinding !== spec.imported) {
                        importAliases.set(spec.imported, actualBinding);
                    }
                }
            }
        }
    }

    // Generate alias declarations
    if (importAliases.size > 0 && !compact) {
        const aliasCode = `// Import aliases\n` +
            [...importAliases].map(([local, actual]) => `const ${local} = ${actual};`).join('\n') + `\n\n`;
        bundle += aliasCode;
        currentLine += countLines(aliasCode);
    } else if (importAliases.size > 0) {
        for (const [localName, actualBinding] of importAliases) {
            bundle += `const ${localName}=${actualBinding};`;
        }
    }

    // Process modules in dependency order
    for (const filePath of sortedFiles) {
        const module = modules.get(filePath);

        // Skip modules with no used exports (tree shaking)
        if (module.usedExports.size === 0 && filePath !== entryFile) {
            continue;
        }

        // Store original content for source map (before any processing)
        const originalContent = module.content;

        let code = module.content;

        // Don't strip comments here - they'll be stripped by minifyCode
        // This preserves comments in the source map's sourcesContent

        // Remove import/export statements
        code = stripImportsExports(code);

        // Function-level tree shaking
        code = treeshakeCode(code, module.usedExports, verbose);

        // Handle namespace imports
        for (const imp of module.imports) {
            if (imp.namespace) {
                const depPath = resolveImportPath(
                    path.resolve(baseDir, filePath),
                    imp.source,
                    baseDir
                );

                if (depPath && modules.has(depPath)) {
                    const depModule = modules.get(depPath);
                    code = generateNamespaceObject(depModule, imp.namespace) + code;
                }
            }
        }

        // Detect duplicate function declarations. Over the masked code: a
        // commented-out `function helper()` at column 0 matches this
        // ^-anchored regex too, and reported the file as a duplicate of
        // itself. A guard that cries wolf is how the real duplicate - the
        // one that made dist/ a SyntaxError - gets scrolled past.
        const declScan = maskStringsAndComments(code, { keepStringContents: true });
        const funcRegex = /^function\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm;
        let match;
        while ((match = funcRegex.exec(declScan)) !== null) {
            const funcName = match[1];
            if (definedNames.has(funcName)) {
                console.log(`  ⚠ Duplicate '${funcName}' in ${path.basename(filePath)} (first in ${path.basename(definedNames.get(funcName))})`);
            } else {
                definedNames.set(funcName, filePath);
            }
        }

        // Add section marker (skip in compact mode)
        if (!compact) {
            const basename = path.basename(filePath);
            const parentDir = path.basename(path.dirname(filePath));
            const label = parentDir && parentDir !== '.' ? `${parentDir}/${basename}` : basename;
            const marker = `\n// ============= ${label} =============\n`;
            bundle += marker;
            currentLine += countLines(marker);
        }

        // Track file position for source map
        const codeToAdd = code.trim() + '\n';
        const startLine = currentLine;
        fileMap.push({
            file: filePath,
            startLine: startLine,
            endLine: startLine + countLines(codeToAdd),
            content: codeToAdd  // Processed code (what's in the bundle) - lines must match!
        });

        bundle += codeToAdd;
        currentLine += countLines(codeToAdd);
    }

    // Collect public exports from entry file
    // Each export is {localBinding, publicName} where:
    // - localBinding is the actual variable/function name in the bundled code
    // - publicName is the name it should be exported as
    const publicExports = [];
    for (const exp of entryModule.exports) {
        if (exp.isReExport && exp.name === '*') {
            // Re-export all - include all exports from source
            const depPath = resolveImportPath(
                path.resolve(baseDir, entryFile),
                exp.reExportSource,
                baseDir
            );

            if (depPath && modules.has(depPath)) {
                const depModule = modules.get(depPath);
                for (const depExp of depModule.exports) {
                    if (!depExp.isDefault) {
                        // The public name is the alias (or name if no alias)
                        const publicName = depExp.alias || depExp.name;
                        // Trace to find the actual local binding
                        const localBinding = resolveExportBinding(publicName, depModule, modules, baseDir);
                        publicExports.push({ localBinding, publicName });
                    }
                }
            }
        } else if (exp.isReExport) {
            // Re-export: export { foo } from './source' or export { foo as bar } from './source'
            // The public name is exp.alias (if present) or exp.name
            const publicName = exp.alias || exp.name;

            // Trace through the re-export chain to find the actual local binding
            const depPath = resolveImportPath(
                path.resolve(baseDir, entryFile),
                exp.reExportSource,
                baseDir
            );

            if (depPath && modules.has(depPath)) {
                const depModule = modules.get(depPath);
                // Look up exp.name (what we're importing) in the source module
                const localBinding = resolveExportBinding(exp.name, depModule, modules, baseDir);
                publicExports.push({ localBinding, publicName });
            } else {
                // Fallback if source not found
                publicExports.push({ localBinding: exp.name, publicName });
            }
        } else {
            // Direct export - local binding is the name, public name is alias or name
            const publicName = exp.alias || exp.name;
            publicExports.push({ localBinding: exp.name, publicName });
        }
    }

    // Add public exports
    if (publicExports.length > 0) {
        // Deduplicate by the public name
        const seen = new Set();
        const uniqueExports = publicExports.filter(e => {
            if (seen.has(e.publicName)) return false;
            seen.add(e.publicName);
            return true;
        });

        if (!compact) {
            bundle += `\n// ============= Public API =============\n`;
            bundle += `export {\n`;
            for (const exp of uniqueExports) {
                if (exp.localBinding !== exp.publicName) {
                    // Aliased export: export { createElement as h }
                    bundle += `    ${exp.localBinding} as ${exp.publicName},\n`;
                } else {
                    bundle += `    ${exp.localBinding},\n`;
                }
            }
            bundle += `};\n`;
        } else {
            // Compact export format
            const exportParts = uniqueExports.map(exp => {
                if (exp.localBinding !== exp.publicName) {
                    return `${exp.localBinding} as ${exp.publicName}`;
                }
                return exp.localBinding;
            });
            bundle += `export{${exportParts.join(',')}};\n`;
        }
    }

    // Clean up whitespace - only remove trailing spaces from lines
    // Don't collapse multiple newlines as this would invalidate source map line numbers
    bundle = bundle.replace(/^[ \t]+$/gm, '');

    // Tabs mode: convert leading spaces to tabs (smaller but still debuggable)
    if (tabs && !compact) {
        bundle = bundle.replace(/^( {2})+/gm, m => '\t'.repeat(m.length / 2));
        // Also convert 4-space indents
        bundle = bundle.replace(/^(\t*)( {4})+/gm, (m, tabs, spaces) => {
            const tabCount = (tabs ? tabs.length : 0) + (m.length - (tabs ? tabs.length : 0)) / 4;
            return '\t'.repeat(tabCount);
        });
    }

    return { bundle, fileMap };
}

/**
 * Bundle a single entry file (custom mode)
 */
function bundleSingleFile(options) {
    const baseDir = process.cwd();
    const entryFile = path.relative(baseDir, path.resolve(baseDir, options.entry));
    const outputFile = path.resolve(baseDir, options.output);

    console.log('ESM Bundler with Tree Shaking\n');
    console.log(`Entry: ${entryFile}`);
    console.log(`Output: ${outputFile}\n`);

    // Discover dependencies
    console.log('Discovering dependencies...');
    const modules = discoverDependencies(entryFile, baseDir, options.verbose);
    console.log(`  Found ${modules.size} modules\n`);

    // Mark used exports (tree shaking)
    console.log('Analyzing exports...');
    markUsedExports(modules, entryFile, baseDir, options.verbose);

    // Count modules that will be included
    let includedCount = 0;
    for (const [filePath, module] of modules) {
        if (module.usedExports.size > 0 || filePath === entryFile) {
            includedCount++;
        }
    }
    console.log(`  ${includedCount} modules have used exports\n`);

    // Topological sort
    console.log('Sorting dependencies...');
    const sortedFiles = topologicalSort(modules, options.verbose);
    console.log(`  Sorted ${sortedFiles.length} modules\n`);

    // Generate bundle
    console.log('Generating bundle...');
    const { bundle, fileMap } = generateBundle(
        modules,
        sortedFiles,
        entryFile,
        baseDir,
        options.keepComments,
        options.verbose,
        options.compact,
        options.tabs
    );
    let bundleContent = bundle;

    // Minification (compact or sourcemap mode)
    let sourceMap = null;
    if (options.compact) {
        console.log('Minifying...');

        if (options.sourcemap) {
            // With a source map a `styles:` block stays as written
            const minified = minifyCode(bundleContent, true, fileMap);
            bundleContent = minified.code;
            sourceMap = minified.map;
            sourceMap.file = path.basename(outputFile);
            bundleContent += `\n//# sourceMappingURL=${path.basename(outputFile)}.map\n`;
        } else {
            bundleContent = minifyEmbedded(bundleContent);
            const minified = minifyCode(bundleContent, false, null);
            bundleContent = minified.code;
        }
    }

    // Ensure output directory exists
    const outputDir = path.dirname(outputFile);
    if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true });
    }

    // Write output
    assertParses(bundleContent, outputFile);
    fs.writeFileSync(outputFile, bundleContent);

    // Write source map if generated
    if (sourceMap) {
        const mapFile = outputFile + '.map';
        fs.writeFileSync(mapFile, JSON.stringify(sourceMap));
        console.log(`  Source map: ${mapFile}`);
    }

    console.log(`\n✓ Bundle created: ${outputFile}`);
    console.log(`  Size: ${(bundleContent.length / 1024).toFixed(2)} KB`);
    console.log('  Done!\n');
}

/**
 * Read the framework version from lib/framework.js's VERSION export -
 * the single source of truth for release stamping.
 * @param {string} baseDir - Repo root
 * @returns {string} Version string (e.g. "1.0.0")
 */
function getFrameworkVersion(baseDir) {
    const src = fs.readFileSync(path.join(baseDir, 'lib', 'framework.js'), 'utf-8');
    const m = src.match(/export const VERSION = '([^']+)'/);
    return m ? m[1] : '0.0.0';
}

/**
 * Prepend the release banner to minified bundle content. The banner is
 * exactly one line, so the source map stays valid by prefixing one ';'
 * (one empty line) to its mappings.
 * @param {string} content - Minified bundle content
 * @param {Object|null} map - Source map object (mutated: mappings shifted one line)
 * @param {string} bundleName - Short name for the banner (e.g. "framework")
 * @param {string} version - Version string
 * @returns {string} Content with banner prepended
 */
function addBanner(content, map, bundleName, version) {
    if (map && typeof map.mappings === 'string') {
        map.mappings = ';' + map.mappings;
    }
    return `/*! VDX ${bundleName} v${version} | MIT | https://vanilladx.dev | https://github.com/iwalton3/vdx-web */\n` + content;
}

/**
 * Every relative import left in dist/ must resolve inside dist/.
 *
 * router.js and utils.js are minified in place rather than bundled, so their
 * imports survive verbatim - only the sibling bundles are reachable at runtime,
 * never `./core/...`. Nothing else catches this: the test suites import lib/
 * sources, so a dist-only break stays invisible until an app that vendors dist/
 * fails to boot. `export { x } from './core/...'` in utils.js shipped exactly
 * that once.
 */
function verifyDistImports(distDir) {
    const bad = [];
    for (const file of fs.readdirSync(distDir)) {
        if (!file.endsWith('.js')) continue;
        const src = fs.readFileSync(path.join(distDir, file), 'utf-8');
        for (const m of src.matchAll(/(?:import|export)[^;'"]*from\s*['"](\.[^'"]+)['"]/g)) {
            if (!fs.existsSync(path.resolve(distDir, m[1]))) {
                bad.push(`${file} -> ${m[1]}`);
            }
        }
    }
    if (bad.length) {
        console.error('\n✗ dist/ has imports that do not resolve inside dist/:');
        for (const b of bad) console.error(`    ${b}`);
        console.error('  A vendored copy of dist/ would fail to load. Import from a sibling');
        console.error('  bundle instead of reaching into lib/core/.\n');
        process.exit(1);
    }
    console.log('\n  ✓ every relative import in dist/ resolves inside dist/');
}

/**
 * Process a simple file (router, utils) - minify with source map
 * @param {string} srcPath - Source file path
 * @param {string} destPath - Destination path (minified output)
 * @param {string} [version] - When set, stamp the release banner
 */
function processSimpleFile(srcPath, destPath, version) {
    // Read source file (keep original formatting for source map)
    const originalContent = readSource(srcPath);

    // Minify JS with source map, skipping embedded content minification
    // to ensure accurate position mapping. The source map will contain
    // the original source for debugging.
    const minified = minifyCode(originalContent, true);
    let minContent = minified.code;

    // Setup source map - sources points to a virtual readable file
    const sourceMap = minified.map;
    const baseName = path.basename(destPath);
    sourceMap.file = baseName;
    sourceMap.sources = [baseName];  // Source map references same filename (content embedded)
    sourceMap.sourcesContent = [originalContent];  // Embed original source

    // Add sourceMappingURL
    minContent += `\n//# sourceMappingURL=${baseName}.map\n`;

    // Stamp the release banner (shifts the source map by its one line)
    if (version) {
        minContent = addBanner(minContent, sourceMap, baseName.replace(/\.js$/, ''), version);
    }

    // Write minified file
    assertParses(minContent, destPath);
    fs.writeFileSync(destPath, minContent);

    // Write source map
    fs.writeFileSync(destPath + '.map', JSON.stringify(sourceMap));

    return {
        readable: originalContent.length,
        minified: minContent.length
    };
}

/**
 * Default mode: bundle all framework files
 * Outputs minified files with source maps (readable source embedded in map)
 */
function bundleAll(verbose) {
    const baseDir = process.cwd();
    const distDir = path.join(baseDir, 'dist');

    console.log('ESM Bundler - Default Mode\n');
    const version = getFrameworkVersion(baseDir);
    console.log(`Building all framework files (v${version})...\n`);

    // Ensure dist directory exists
    if (!fs.existsSync(distDir)) {
        fs.mkdirSync(distDir, { recursive: true });
    }

    // === 1. Bundle framework.js ===
    console.log('=== framework.js ===');
    const frameworkEntry = 'lib/framework.js';

    // Discover dependencies
    const modules = discoverDependencies(frameworkEntry, baseDir, verbose);
    console.log(`  Discovered ${modules.size} modules`);

    // Mark used exports (tree shaking)
    markUsedExports(modules, frameworkEntry, baseDir, verbose);

    // Topological sort
    const sortedFiles = topologicalSort(modules, verbose);

    // Generate readable bundle (with comments, section markers, no tabs for source map)
    const { bundle: frameworkReadable, fileMap } = generateBundle(
        modules,
        sortedFiles,
        frameworkEntry,
        baseDir,
        true,   // keepComments
        verbose,
        false,  // NOT compact (we want section markers)
        false   // no tabs (source map needs original formatting)
    );
    console.log(`  Readable: ${(frameworkReadable.length / 1024).toFixed(2)} KB`);
    console.log(`  Sources: ${fileMap.length} files`);

    // Minify with source map (pass fileMap for multi-file source map)
    const frameworkMinified = minifyCode(frameworkReadable, true, fileMap);
    let frameworkContent = frameworkMinified.code;

    // Setup source map - sources and sourcesContent already set from fileMap
    const frameworkMap = frameworkMinified.map;
    frameworkMap.file = 'framework.js';

    // Add sourceMappingURL
    frameworkContent += `\n//# sourceMappingURL=framework.js.map\n`;

    // Stamp the release banner (shifts the source map by its one line)
    frameworkContent = addBanner(frameworkContent, frameworkMap, 'framework', version);

    // Write minified bundle and source map
    const frameworkPath = path.join(distDir, 'framework.js');
    assertParses(frameworkContent, frameworkPath);
    fs.writeFileSync(frameworkPath, frameworkContent);
    fs.writeFileSync(frameworkPath + '.map', JSON.stringify(frameworkMap));
    console.log(`  ✓ framework.js (${(frameworkContent.length / 1024).toFixed(2)} KB) + .map`);

    // === 2. Process router.js ===
    console.log('\n=== router.js ===');
    const routerSizes = processSimpleFile(
        path.join(baseDir, 'lib', 'router.js'),
        path.join(distDir, 'router.js'),
        version
    );
    console.log(`  Readable: ${(routerSizes.readable / 1024).toFixed(2)} KB`);
    console.log(`  ✓ router.js (${(routerSizes.minified / 1024).toFixed(2)} KB) + .map`);

    // === 3. Process utils.js ===
    console.log('\n=== utils.js ===');
    const utilsSizes = processSimpleFile(
        path.join(baseDir, 'lib', 'utils.js'),
        path.join(distDir, 'utils.js'),
        version
    );
    console.log(`  Readable: ${(utilsSizes.readable / 1024).toFixed(2)} KB`);
    console.log(`  ✓ utils.js (${(utilsSizes.minified / 1024).toFixed(2)} KB) + .map`);

    // === 4. Process opt.js ===
    console.log('\n=== opt.js ===');
    const optSizes = processSimpleFile(
        path.join(baseDir, 'lib', 'opt.js'),
        path.join(distDir, 'opt.js'),
        version
    );
    console.log(`  Readable: ${(optSizes.readable / 1024).toFixed(2)} KB`);
    console.log(`  ✓ opt.js (${(optSizes.minified / 1024).toFixed(2)} KB) + .map`);

    // === 5. Process windowing.js ===
    console.log('\n=== windowing.js ===');
    const windowingSizes = processSimpleFile(
        path.join(baseDir, 'lib', 'windowing.js'),
        path.join(distDir, 'windowing.js'),
        version
    );
    console.log(`  ✓ windowing.js (${(windowingSizes.minified / 1024).toFixed(2)} KB) + .map`);

    // === 6. Process gestures.js ===
    console.log('\n=== gestures.js ===');
    const gesturesSizes = processSimpleFile(
        path.join(baseDir, 'lib', 'gestures.js'),
        path.join(distDir, 'gestures.js'),
        version
    );
    console.log(`  \u2713 gestures.js (${(gesturesSizes.minified / 1024).toFixed(2)} KB) + .map`);

    // === 7. Process overlay.js ===
    console.log('\n=== overlay.js ===');
    const overlaySizes = processSimpleFile(
        path.join(baseDir, 'lib', 'overlay.js'),
        path.join(distDir, 'overlay.js'),
        version
    );
    console.log(`  \u2713 overlay.js (${(overlaySizes.minified / 1024).toFixed(2)} KB) + .map`);

    // Summary
    console.log('\n=== Summary ===');
    console.log(`  Output directory: ${distDir}`);
    console.log('  Files generated:');
    console.log('    framework.js + framework.js.map');
    console.log('    router.js + router.js.map');
    console.log('    utils.js + utils.js.map');
    console.log('    opt.js + opt.js.map');
    console.log('    windowing.js + windowing.js.map');
    console.log('    gestures.js + gestures.js.map');
    console.log('    overlay.js + overlay.js.map');
    console.log('\n  Source maps contain embedded readable source for debugging.');

    verifyDistImports(distDir);

    console.log('\n✓ Done!\n');
}

/**
 * Main bundler entry point
 */
function main() {
    const options = parseArgs();

    // If no entry/output specified, run in default mode (bundle all)
    try {
        if (!options.entry || !options.output) {
            bundleAll(options.verbose);
        } else {
            bundleSingleFile(options);
        }
    } catch (e) {
        if (!(e instanceof TokenizeError)) throw e;
        // Refused, never guessed at: nothing is scanned or minified past an unterminated
        // string, template, comment or regex, or an unbalanced bracket
        console.error(`\u2717 refusing ${e.file || 'the bundle'}: it could not be tokenized (${e.message})`);
        process.exit(1);
    }
}

main();
