/**
 * What bundler-esm.js, optimize.js and the codemods ask of a file before they write one: is the source
 * UTF-8, and does the JavaScript that comes out parse?
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import vm from 'vm';
import { execFileSync } from 'child_process';

/**
 * Null when the file is UTF-8 text, else what is wrong with it. A browser reads a module as UTF-8 whatever
 * it is, and text read that way and written back loses every byte that is not.
 */
export function notUtf8(file) {
    const bytes = fs.readFileSync(file), back = Buffer.from(bytes.toString('utf8'));
    // UTF-16 without a mark is valid UTF-8, with a NUL in every other byte or so. A NUL here and there is
    // text: JavaScript allows one in a string.
    let nuls = 0;
    for (const b of bytes) if (b === 0) nuls++;
    let at = nuls * 4 >= bytes.length ? bytes.indexOf(0) : -1;
    if (!back.equals(bytes)) for (at = 0; back[at] === bytes[at]; at++);
    if (at === -1) return null;
    const line = bytes.subarray(0, at).toString('latin1').split('\n').length;
    return `line ${line} is not UTF-8 text. Convert the file first; from Windows "ANSI": iconv -f WINDOWS-1252 -t UTF-8 ${file} > converted`;
}

let probeId = 0;
/**
 * Null when `content` parses, else the parser's error line. Checked as a module: `node --check` on a .js path
 * reads CommonJS and has let comma-separated class members through that a module refuses. A file that fails
 * may be a classic script (a service worker, a legacy page script) and is tried as one, unless its name ends
 * in .mjs.
 */
export function parseError(content, name = '') {
    // in the OS temp dir: the output's own directory may not exist (--dry-run)
    const probe = path.join(os.tmpdir(), `vdx-parse-check-${process.pid}-${++probeId}.mjs`);
    fs.writeFileSync(probe, content);
    try {
        execFileSync(process.execPath, ['--check', probe], { stdio: 'pipe' });
        return null;
    } catch (e) {
        if (!/\.mjs$/i.test(name)) try { new vm.Script(content); return null; } catch { /* nor a script */ }
        return String(e.stderr || e.message).trim().split('\n').filter(l => /Error/.test(l)).join(' ') || 'does not parse';
    } finally {
        fs.unlinkSync(probe);
    }
}
