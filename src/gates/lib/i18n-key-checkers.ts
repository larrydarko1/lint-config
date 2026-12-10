/**
 * Rule 5 of the i18n gate: the key checker each library has, configured and run by
 * `ci:check`. A React app's i18next-cli, an Angular app's transloco-keys-manager; a Vue
 * app's keys are the @intlify ESLint rules', so it has none.
 */
import fs from 'node:fs';
import path from 'node:path';

import type { Frontend } from '../../eslint/frontend.ts';
import { runsCommand, workspaceScripts } from './gate-wiring.ts';
import { readJson, recordAt, stringAt } from './json.ts';

/** The names transloco-keys-manager looks for its config under, beside the app's package.json. */
export const TRANSLOCO_CONFIGS = [
    'transloco.config.ts',
    'transloco.config.js',
    'transloco.config.mjs',
    'transloco.config.cjs',
    'transloco.config.json',
];

/** The keys manager run an Angular app's `ci:check` makes, matched within one command. */
const TKM_RUNS = [
    {
        what: 'transloco-keys-manager find --emit-error-on-extra-keys',
        re: /\btransloco-keys-manager[^\S\n]+find\b(?=[^\n&|;]*[^\S\n]--emit-error-on-extra-keys\b)/,
        why: 'It compares the keys the code uses with every locale file and fails on a key missing from one; `--emit-error-on-extra-keys` makes a key no code uses any more a failure too, rather than a line in the output.',
    },
];

/** The names i18next-cli looks for its config under, beside the app's package.json. */
export const I18NEXT_CONFIGS = ['i18next.config.ts', 'i18next.config.js', 'i18next.config.mjs', 'i18next.config.cjs'];

/** On its default, `'warn'`, the placeholder check prints and passes. */
const PLACEHOLDERS_FAIL = /checkTranslationPlaceholders:\s*['"]error['"]/;

/** The i18next-cli runs a React app's `ci:check` makes, each matched within one command. */
const CLI_RUNS = [
    {
        what: 'i18next-cli extract --ci --dry-run',
        re: /\bi18next-cli[^\S\n]+extract\b(?=[^\n&|;]*[^\S\n]--ci\b)(?=[^\n&|;]*[^\S\n]--dry-run\b)/,
        why: 'It compares the keys the code uses with every locale file, and fails on a key missing from one or a key no code uses any more. `--ci` makes that a failure, and `--dry-run` leaves the files alone, so ci:check only checks.',
    },
    {
        what: 'i18next-cli lint',
        re: /\bi18next-cli[^\S\n]+lint\b/,
        why: "It fails on text written into a component rather than through `t()`, and, with `checkTranslationPlaceholders: 'error'`, on a translation whose `{{placeholders}}` differ from the primary language's.",
    },
];

/** Rule 5 for each framework's library. */
export function keyCheckerProblems(frontend: Frontend, root: string, configFile: string): string[] {
    if (frontend === 'react') return cliProblems(root, configFile);
    if (frontend === 'angular') return keysManagerProblems(root, configFile);
    return [];
}

/**
 * The folder of the package whose i18n `configFile` sets up: the nearest at or above it,
 * within the root, with a package.json. A full-stack app's frontend workspace, or the root.
 */
function appDir(root: string, configFile: string): string {
    const inside = path.relative(root, path.resolve(root, configFile));
    if (inside.startsWith('..') || path.isAbsolute(inside)) return '.';
    for (let dir = path.dirname(inside); dir !== '.'; dir = path.dirname(dir)) {
        if (fs.existsSync(path.join(root, dir, 'package.json'))) return dir;
    }
    return '.';
}

/** Rule 5 for an Angular app: the keys manager has its config, and `ci:check` runs it so extra keys fail. */
function keysManagerProblems(root: string, configFile: string): string[] {
    const errors: string[] = [];
    const app = appDir(root, configFile);
    const rel = (name: string): string => path.posix.join(app.split(path.sep).join('/'), name);
    if (!TRANSLOCO_CONFIGS.some((file) => fs.existsSync(path.join(root, app, file)))) {
        errors.push(
            `[${rel('transloco.config.ts')}] not found — transloco-keys-manager reads it for where the code (\`keysManager.input\`) and the locale files (\`rootTranslationsPath\`) are, and which languages (\`langs\`) to compare.`,
        );
    }
    errors.push(...ciCheckProblems(root, TKM_RUNS));
    return errors;
}

/** The runs `ci:check` must make, directly or through a script. */
function ciCheckProblems(root: string, runs: { what: string; re: RegExp; why: string }[]): string[] {
    const manifest = path.join(root, 'package.json');
    const scripts = fs.existsSync(manifest) ? recordAt(readJson(manifest), 'scripts') : {};
    const ciCheck = stringAt(scripts, 'ci:check') ?? '';
    const workspaces = workspaceScripts(root);
    return runs
        .filter(({ re }) => !runsCommand(ciCheck, scripts, re, workspaces))
        .map(
            ({ what, why }) =>
                `[package.json] \`ci:check\` does not run \`${what}\`, directly or through a script — ${why}`,
        );
}

/** Rule 5: i18next-cli's config fails on a dropped placeholder, and `ci:check` runs its two checks. */
function cliProblems(root: string, configFile: string): string[] {
    const errors: string[] = [];
    const app = appDir(root, configFile);
    const rel = (name: string): string => path.posix.join(app.split(path.sep).join('/'), name);
    const config = I18NEXT_CONFIGS.find((file) => fs.existsSync(path.join(root, app, file)));
    if (config === undefined) {
        errors.push(
            `[${rel('i18next.config.ts')}] not found — i18next-cli reads it for where the code and the locale files are, and it must set \`lint: { checkTranslationPlaceholders: 'error' }\`.`,
        );
    } else if (!PLACEHOLDERS_FAIL.test(fs.readFileSync(path.join(root, app, config), 'utf8'))) {
        errors.push(
            `[${rel(config)}] does not set \`lint: { checkTranslationPlaceholders: 'error' }\` — on its default, \`'warn'\`, a translation that drops or renames a \`{{placeholder}}\` prints a warning and \`i18next-cli lint\` still passes.`,
        );
    }
    errors.push(...ciCheckProblems(root, CLI_RUNS));
    return errors;
}
