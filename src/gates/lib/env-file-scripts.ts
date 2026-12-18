/**
 * How a service's npm scripts load its env file with Node's `--env-file`. The flag counts only
 * where Node reads it: between `node` (or `tsx`, after `watch`) and the entry, in the command
 * that runs the entry, not one chained before or after it.
 */
import fs from 'node:fs';
import path from 'node:path';

type EnvFileUse = 'loads' | 'ignored' | 'none';

/** Node's flag, which tsx passes through: `--env-file=.env`, `--env-file .env`, or the `-if-exists` form. */
const ENV_FILE_FLAG = /(?:^|\s)--env-file(?:-if-exists)?(?:=|\s)/;

/** What joins commands in one npm script: `&&`, `||`, `;`, a pipe, or a background `&`. */
const SHELL_SEPARATOR = /&&|\|\||[;&|]/;

/** A script that names the flag anywhere, read or not. */
export const hasEnvFileFlag = (script: string): boolean => ENV_FILE_FLAG.test(script);

/**
 * `loads` when some script runs the entry with the flag where Node reads it, `ignored` when the
 * only ones that pass it put it where Node never does, null when none runs the entry with it.
 */
export function findEnvFileUse(scripts: readonly string[], entry: string): 'loads' | 'ignored' | null {
    const uses = scripts
        .flatMap((script) => script.split(SHELL_SEPARATOR))
        .map((command) => toEnvFileUse(command, entry));
    if (uses.includes('loads')) return 'loads';
    return uses.includes('ignored') ? 'ignored' : null;
}

/** The package.json nearest above a file, where npm runs its service's scripts from; null if none up to the root. */
export function findNearestManifest(root: string, file: string): string | null {
    for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
        const rel = path.join(dir, 'package.json');
        if (fs.existsSync(path.join(root, rel))) return rel;
        if (dir === '.' || dir === path.dirname(dir)) return null;
    }
}

function toEnvFileUse(command: string, entry: string): EnvFileUse {
    const tokens = command.trim().split(/\s+/);
    const at = tokens.findIndex((token) => token.replace(/^\.\//, '') === entry);
    if (at === -1 || !ENV_FILE_FLAG.test(command)) return 'none';

    const launcher = tokens.findIndex((token, i) => i < at && /^(?:node|tsx)$/.test(path.basename(token)));
    if (launcher === -1) return 'ignored';
    const options = tokens.slice(launcher + 1, at);
    // tsx reads `watch` as its command only in first place; anywhere else it is the file to run.
    const tsxWatchMisplaced =
        path.basename(tokens[launcher] ?? '') === 'tsx' && options.includes('watch') && options[0] !== 'watch';
    return !tsxWatchMisplaced && ENV_FILE_FLAG.test(options.join(' ')) ? 'loads' : 'ignored';
}
