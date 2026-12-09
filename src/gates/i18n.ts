/**
 * Cross-locale consistency, which the ESLint rules cannot see:
 * –––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––
 *   0. Locale filenames      — a bare language code (`pt` or `fil`, not `pt-BR`).
 *   1. Plural-segment parity — the same number of `|` segments in every locale.
 *   2. Placeholder parity    — the same set of {named} tokens (order may differ).
 *   3. Array-length parity   — the same length, and never an array in one locale
 *                              and a string in another.
 *   4. Setup options         — createI18n's `escapeParameter`, `legacy` and
 *                              `fallbackLocale`; i18next's `escapeValue`,
 *                              `fallbackLng` and `supportedLngs`.
 *   5. i18next-cli           — a React app's config fails on a dropped placeholder,
 *                              and `ci:check` runs its `extract` and `lint`.
 * Rules 0 to 2 are vue-i18n's: a React app skips them, since i18next matches a
 * region to the file for its language, and i18next-cli's `lint` compares its
 * `{{name}}` placeholders and plural forms. Missing and unused keys are left to
 * the @intlify ESLint rules in a Vue app, and to `i18next-cli extract` in a React one.
 */
import fs from 'node:fs';
import path from 'node:path';

import type { Frontend } from '../eslint/frontend.ts';
import { runsCommand, workspaceScripts } from './lib/gate-wiring.ts';
import { readJson, recordAt, stringAt } from './lib/json.ts';
import { REPO_ROOT } from './lib/repo-root.ts';

export type I18nGateOptions = {
    /** Locale folder, relative to `root`. */
    localeDir: string;
    /** The file that sets the library up, relative to `root`: vue-i18n's `createI18n`, or i18next's `init`. */
    configFile: string;
    /** The app's framework, from larry.config.ts: a Vue app uses vue-i18n, a React app react-i18next. */
    frontend: Frontend;
    /** The locale every other one is compared against. Defaults to `'en'`. */
    reference?: string;
    /** Repository root. Defaults to the calling repo's root. */
    root?: string;
    /** Extra sentence per required option, keyed by its name: `escapeParameter`, `escapeValue`, … */
    configNotes?: Record<string, string>;
    /** Locale names that are not language codes but are meant to be there, like a joke locale. */
    customLocales?: string[];
};

type I18nGateResult = {
    errors: string[];
    locales: string[];
    keyCount: number;
    /** Set when the gate could not run at all, as opposed to finding disagreements. */
    fatal: string | null;
};

/** An option the setup file must set, and why. */
type RequiredOption = { key: string; what: string; re: RegExp; why: string };

/**
 * The vue-i18n options every project must set, with the reason each one matters.
 * A project adds its own specifics through `configNotes` rather than restating these.
 */
const VUE_I18N_OPTIONS: RequiredOption[] = [
    {
        key: 'escapeParameter',
        what: 'escapeParameter: true',
        re: /escapeParameter:\s*true/,
        why:
            'SECURITY. Interpolation params are values from outside the dictionary — usernames, file paths, ' +
            'error text. With escapeParameter off, a param containing markup is interpolated unescaped, so any ' +
            'message rendered with v-html becomes an XSS sink.',
    },
    {
        key: 'legacy',
        what: 'legacy: false',
        re: /legacy:\s*false/,
        why:
            'Composition API mode. The legacy (Options API) mode installs a different, global `$t` and silently ' +
            'changes how `useI18n()` resolves scope.',
    },
    {
        key: 'fallbackLocale',
        what: 'fallbackLocale',
        re: /fallbackLocale:/,
        why: 'Without a fallback, a key missing from the active locale renders as the raw key path to the user.',
    },
];

/** The i18next options every React app must set, as `VUE_I18N_OPTIONS` are for Vue. */
const I18NEXT_OPTIONS: RequiredOption[] = [
    {
        key: 'escapeValue',
        what: 'interpolation: { escapeValue: false }',
        re: /escapeValue:\s*false/,
        why:
            'React escapes every string it renders, so i18next escaping the params first shows the user `&amp;` for `&`. ' +
            'A translation reaches the page as markup only through dangerouslySetInnerHTML, which larry/no-unsanitized-html checks.',
    },
    {
        key: 'fallbackLng',
        what: 'fallbackLng',
        re: /fallbackLng:/,
        why: 'Without a fallback, a key missing from the active language renders as the raw key path to the user.',
    },
    {
        key: 'supportedLngs',
        what: 'supportedLngs',
        re: /supportedLngs:/,
        why:
            "It holds i18next's language to the ones the app ships: `it-IT` becomes `it`, and one the app lacks becomes the fallback. " +
            'Without it a German browser leaves the language at `de-DE` with no German text, and whatever reads `i18next.language`, a date format, is told the page is German.',
    },
];

/** Per framework: the call that sets the library up, and what it must be given. */
const SETUPS: Record<Frontend, { call: string; options: RequiredOption[] }> = {
    vue: { call: 'createI18n', options: VUE_I18N_OPTIONS },
    react: { call: 'i18next.init', options: I18NEXT_OPTIONS },
};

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

/**
 * ISO 639: two letters, or three for a language with none (`fil`). A Vue app picks its locale
 * from `new Intl.Locale(navigator.language).language`, which never carries a region, so a
 * region-named file is never selected.
 */
const LOCALE_CODE = /^[a-z]{2,3}$/;

/**
 * Run the gate and return what it found, without printing or exiting.
 *
 * @param options.localeDir Locale folder, relative to `root`.
 * @param options.configFile The file that sets the library up, relative to `root`.
 * @param options.frontend The app's framework, which decides the library and so the rules.
 * @param [options.reference='en'] The locale every other one is compared against.
 * @param [options.root] Repository root. Defaults to the caller's repo.
 * @param [options.configNotes] Extra sentence per required option, keyed by its name,
 *   appended to the shared reason.
 * @param [options.customLocales] Locale names allowed although they are not language codes.
 * @returns `fatal` is set when the gate could not run at all (missing folder, unparseable file).
 */
export function inspectI18n(options: I18nGateOptions): I18nGateResult {
    const {
        localeDir,
        configFile,
        frontend,
        reference = 'en',
        root = REPO_ROOT,
        configNotes = {},
        customLocales = [],
    } = options;
    const vue = frontend === 'vue';
    const setup = SETUPS[frontend];

    const localePath = path.resolve(root, localeDir);
    const configPath = path.resolve(root, configFile);
    const fatal = (message: string): I18nGateResult => ({ errors: [], locales: [], keyCount: 0, fatal: message });

    if (!fs.existsSync(localePath)) {
        return fatal(`Locale directory not found at ${localeDir} — update the gate's localeDir.`);
    }

    const locales = fs
        .readdirSync(localePath)
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.replace(/\.json$/, ''));

    if (!locales.includes(reference)) return fatal(`Reference locale "${reference}.json" not found in ${localeDir}`);

    const flat: Record<string, Record<string, string>> = {};
    for (const loc of locales) {
        try {
            flat[loc] = flatten(JSON.parse(fs.readFileSync(path.join(localePath, `${loc}.json`), 'utf8')));
        } catch (err) {
            return fatal(`${loc}.json could not be read as JSON — ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    const ref = flat[reference] ?? {};
    const errors: string[] = [];

    // ── 0. Locale filenames ─────────────────────────────────────────────────────
    for (const loc of vue ? locales : []) {
        if (!LOCALE_CODE.test(loc) && !customLocales.includes(loc)) {
            errors.push(
                `[${loc}] filename is not a language code (\`pt\`, or \`fil\` for a language with no two-letter code) — the locale is picked from the language part of the browser's locale, which never carries a region, so this file is never selected. Rename it, or list it in \`customLocales\` if it is not a language.`,
            );
        }
    }

    // ── 1–3. Cross-locale value-shape parity against the reference locale ────────
    for (const loc of locales.filter((l) => l !== reference)) {
        const cur = flat[loc] ?? {};
        for (const [key, refVal] of Object.entries(ref)) {
            errors.push(...shapeMismatches({ loc, key, refVal, cur, reference, vue }));
        }
    }

    // ── 4. Setup options ────────────────────────────────────────────────────────
    if (!fs.existsSync(configPath)) {
        return fatal(`${setup.call} config not found at ${configFile} — update the gate's configFile.`);
    }
    const source = fs.readFileSync(configPath, 'utf8');
    for (const { key, what, re, why } of setup.options) {
        if (!re.test(source)) {
            const note = configNotes[key];
            errors.push(
                `[${configFile}] ${setup.call} is missing \`${what}\` — ${why}${note === undefined ? '' : ` ${note}`}`,
            );
        }
    }

    // ── 5. i18next-cli ──────────────────────────────────────────────────────────
    if (!vue) errors.push(...cliProblems(root, configFile));

    const keyCount = Object.keys(ref).filter((k) => !k.endsWith('[]')).length;
    return { errors, locales, keyCount, fatal: null };
}

/** The gate as a project runs it: inspect, print, and set the exit code. */
export function checkI18n(options: I18nGateOptions): void {
    const { errors, locales, keyCount, fatal } = inspectI18n(options);

    if (fatal !== null) {
        console.error(`✗ ${fatal}`);
        process.exitCode = 1;
        return;
    }

    if (errors.length > 0) {
        console.error(`✗ i18n check failed — ${errors.length} problem(s):\n`);
        for (const e of errors) console.error(`  ${e}`);
        console.error(
            `\nLocales checked: ${locales.join(', ')} (${keyCount} keys, ${options.reference ?? 'en'} = reference)`,
        );
        process.exitCode = 1;
        return;
    }

    const checked =
        options.frontend === 'vue'
            ? 'plural/placeholder/array shapes consistent, createI18n options intact'
            : 'array shapes consistent, i18next.init options intact, i18next-cli in ci:check';
    console.log(`✓ i18n check passed — ${locales.length} locales, ${keyCount} keys, ${checked}.`);
}

/** One locale file as a flat map of key path → value. Arrays also get a `key[]` entry holding their length. */
function flatten(root: unknown): Record<string, string> {
    const out: Record<string, string> = {};
    const visit = (node: unknown, prefix: string): void => {
        if (Array.isArray(node)) {
            out[`${prefix}[]`] = `__array:${node.length}`;
            node.forEach((v, i) => {
                visit(v, `${prefix}[${i}]`);
            });
        } else if (node !== null && typeof node === 'object') {
            for (const [k, v] of Object.entries(node)) visit(v, prefix === '' ? k : `${prefix}.${k}`);
        } else if (typeof node === 'string') {
            out[prefix] = node;
        }
    };
    visit(root, '');
    return out;
}

/**
 * The set of {named} tokens in a message, sorted so order differences don't register.
 * `{'@'}` is vue-i18n's escape for a literal @, not an interpolation.
 */
function placeholders(str: string): string[] {
    return [...new Set((str.match(/\{[^}]+\}/g) ?? []).filter((t) => t !== "{'@'}"))].sort();
}

function pluralSegments(str: string): number {
    return str.split('|').length;
}

/**
 * Rules 1–3 for one key of one locale: the value has the reference's shape, and in a Vue app
 * its plural segments and placeholders.
 */
function shapeMismatches(compared: {
    loc: string;
    key: string;
    refVal: string;
    cur: Record<string, string>;
    reference: string;
    vue: boolean;
}): string[] {
    const { loc, key, refVal, cur, reference, vue } = compared;
    const curVal = cur[key];

    if (refVal.startsWith('__array:')) {
        const base = key.slice(0, -2);
        const refLength = refVal.split(':')[1];
        if (curVal === undefined) {
            return typeof cur[base] === 'string'
                ? [`[${loc}] ${base}: string where ${reference} has an array of ${refLength}`]
                : [];
        }
        return curVal === refVal
            ? []
            : [`[${loc}] ${base}: array length ${curVal.split(':')[1]} ≠ ${reference} ${refLength}`];
    }

    // Absent keys are ESLint's; an array/string mismatch is not caught anywhere else.
    if (curVal === undefined) {
        return cur[`${key}[]`] === undefined ? [] : [`[${loc}] ${key}: array where ${reference} has a string`];
    }
    if (!vue) return [];

    const errors: string[] = [];
    const rp = pluralSegments(refVal);
    const cp = pluralSegments(curVal);
    if (rp !== cp) errors.push(`[${loc}] ${key}: ${cp} plural segment(s) ≠ ${reference} ${rp} — "${curVal}"`);

    const rph = placeholders(refVal).join(',');
    const cph = placeholders(curVal).join(',');
    if (rph !== cph) errors.push(`[${loc}] ${key}: placeholders [${cph}] ≠ ${reference} [${rph}]`);
    return errors;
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
    const manifest = path.join(root, 'package.json');
    const scripts = fs.existsSync(manifest) ? recordAt(readJson(manifest), 'scripts') : {};
    const ciCheck = stringAt(scripts, 'ci:check') ?? '';
    const workspaces = workspaceScripts(root);
    for (const { what, re, why } of CLI_RUNS) {
        if (!runsCommand(ciCheck, scripts, re, workspaces)) {
            errors.push(`[package.json] \`ci:check\` does not run \`${what}\`, directly or through a script — ${why}`);
        }
    }
    return errors;
}
