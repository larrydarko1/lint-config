/**
 * A project root holding only a larry.config.ts, for a test that asks `larry()` for a config
 * without a project to lint. `larry()` reads the family's choices from there, and with no
 * package.json beside it, checks nothing else. ESLint matches `files` against its own `cwd`,
 * so a test may keep resolving paths under a root of its own.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** What each family names, at the values most of its projects do. */
export const FAMILY_CHOICES = {
    'api': { database: 'mongo', architecture: 'layered' },
    'base': {},
    'electron': { frontend: 'vue', styling: 'scss' },
    'fullstack': { frontend: 'vue', styling: 'scss', database: 'mongo', architecture: 'layered' },
    'library': {},
    'spa': { frontend: 'vue', styling: 'scss', database: 'none' },
    'tauri': { frontend: 'vue', styling: 'scss' },
    'vs-extension': {},
};

/** One root per family and choices, made on first use and removed when the process exits. */
const roots = new Map();

process.on('exit', () => {
    for (const root of roots.values()) rmSync(root, { recursive: true, force: true });
});

/**
 * @param preset The family, which the config names.
 * @param choices Values to name instead of the family's; `undefined` leaves the line out.
 * @returns The root's absolute path.
 */
export function statedRoot(preset, choices = {}) {
    // Entries, so a choice left out as `undefined` keys a root of its own.
    const key = JSON.stringify([preset, Object.entries(choices)]);
    if (!roots.has(key)) {
        const root = mkdtempSync(path.join(os.tmpdir(), `lint-config-${preset}-`));
        writeStatedConfig(root, preset, choices);
        roots.set(key, root);
    }
    return roots.get(key);
}

/**
 * The larry.config.ts a project of `preset` keeps, naming its family's choices.
 * @param choices Values to name instead of the family's; `undefined` leaves the line out.
 */
export function statedConfig(preset, choices = {}) {
    const stated = Object.entries({ ...FAMILY_CHOICES[preset], ...choices }).filter(([, value]) => value !== undefined);
    const lines = [`family: '${preset}'`, ...stated.map(([name, value]) => `${name}: '${value}'`)];
    return `export default {\n${lines.map((line) => `    ${line},\n`).join('')}};\n`;
}

/** Writes {@link statedConfig} into `root`. */
export function writeStatedConfig(root, preset, choices = {}) {
    writeFileSync(path.join(root, 'larry.config.ts'), statedConfig(preset, choices));
}
