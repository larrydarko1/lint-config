/**
 * The i18n gate. Every check gets a negative test — a fixture that must FAIL —
 * as well as the positive one, because a gate that has quietly stopped firing
 * looks exactly like a gate that is passing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { inspectI18n } from '../src/gates/i18n.ts';

/** A valid createI18n file, so the option checks pass unless a test says otherwise. */
const GOOD_CONFIG = `
export const i18n = createI18n({
    legacy: false,
    escapeParameter: true,
    fallbackLocale: 'en',
});
`;

/**
 * Builds a throwaway repo with the given locale files and runs the gate over it.
 *
 * @param {Record<string, unknown | string>} locales Locale name → JSON value, or a raw
 *   string to write verbatim (for the unparseable-JSON case).
 * @param {object} [opts]
 * @param {string | null} [opts.config] createI18n source, or null to omit the file.
 * @param {Record<string, string>} [opts.configNotes]
 * @param {string[]} [opts.customLocales]
 * @param {'vue' | 'react'} [opts.frontend]
 * @param {Record<string, string | null>} [opts.files] More files at the root, by name; null omits one.
 * @returns {import('../src/gates/i18n.ts').I18nGateResult}
 */
const run = (locales, opts = {}) => {
    const { config = GOOD_CONFIG, configNotes, customLocales, frontend = 'vue', files = {} } = opts;
    const root = mkdtempSync(path.join(tmpdir(), 'lint-config-i18n-'));
    try {
        mkdirSync(path.join(root, 'locales'));
        for (const [name, value] of Object.entries(locales)) {
            const body = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
            writeFileSync(path.join(root, 'locales', `${name}.json`), body);
        }
        if (config !== null) writeFileSync(path.join(root, 'i18n.ts'), config);
        for (const [name, body] of Object.entries(files)) {
            if (body !== null) writeFileSync(path.join(root, name), body);
        }
        return inspectI18n({ root, localeDir: 'locales', configFile: 'i18n.ts', frontend, configNotes, customLocales });
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
};

test('locales that agree produce no errors', () => {
    const res = run({
        en: { greeting: 'Hello {name}', items: 'one item | {count} items', reasons: ['spam', 'abuse'] },
        it: { greeting: 'Ciao {name}', items: 'un elemento | {count} elementi', reasons: ['spam', 'abuso'] },
    });
    assert.equal(res.fatal, null);
    assert.deepEqual(res.errors, []);
    assert.deepEqual(res.locales.sort(), ['en', 'it']);
    // `reasons[]` is bookkeeping, not a translatable key, so it must not be counted.
    assert.equal(res.keyCount, 4);
});

test('NEGATIVE: a locale named with a region is reported', () => {
    const res = run({ 'en': { a: 'x' }, 'pt-BR': { a: 'y' } });
    assert.equal(res.errors.length, 1);
    assert.match(
        res.errors[0],
        /^\[pt-BR\] filename is not a language code \(`pt`, or `fil` for a language with no two-letter code\)/,
    );
});

test('a three-letter code names a language with no two-letter one, and a longer name is reported', () => {
    // new Intl.Locale('fil-PH').language is `fil`, so Filipino's file is selected
    assert.deepEqual(run({ en: { a: 'x' }, fil: { a: 'y' } }).errors, []);
    const res = run({ en: { a: 'x' }, english: { a: 'y' } });
    assert.match(res.errors.join('\n'), /^\[english\] filename is not a language code/);
});

test('customLocales lets a locale that is not a language code through', () => {
    const res = run({ en: { a: 'x' }, pirate: { a: 'y' } }, { customLocales: ['pirate'] });
    assert.deepEqual(res.errors, []);
});

test('NEGATIVE: a missing plural segment is reported', () => {
    const res = run({
        en: { items: 'one item | {count} items' },
        it: { items: '{count} elementi' },
    });
    assert.equal(res.errors.length, 1);
    assert.match(res.errors[0], /\[it\] items: 1 plural segment\(s\) ≠ en 2/);
});

test('NEGATIVE: a dropped placeholder is reported', () => {
    const res = run({
        en: { greeting: 'Hello {name}, you have {count} messages' },
        it: { greeting: 'Ciao {name}, hai dei messaggi' },
    });
    assert.equal(res.errors.length, 1);
    assert.match(res.errors[0], /placeholders \[\{name\}\] ≠ en \[\{count\},\{name\}\]/);
});

test("placeholders in a different order are NOT reported — word order is the translator's", () => {
    const res = run({
        en: { line: '{count} from {name}' },
        it: { line: 'da {name}: {count}' },
    });
    assert.deepEqual(res.errors, []);
});

test("the {'@'} literal is not treated as a placeholder", () => {
    const res = run({
        en: { email: "name{'@'}example.com" },
        it: { email: "nome{'@'}esempio.com" },
    });
    assert.deepEqual(res.errors, []);
});

test('NEGATIVE: an array of a different length is reported', () => {
    const res = run({
        en: { reasons: ['spam', 'abuse', 'other'] },
        it: { reasons: ['spam', 'abuso'] },
    });
    assert.ok(res.errors.some((e) => /\[it\] reasons: array length 2 ≠ en 3/.test(e)));
});

test('NEGATIVE: a string where the reference has an array is reported', () => {
    // v-for over a string iterates its characters, so this renders one <li> per letter.
    const res = run({
        en: { reasons: ['spam', 'abuse'] },
        it: { reasons: 'spam' },
    });
    assert.deepEqual(res.errors, ['[it] reasons: string where en has an array of 2']);
});

test('NEGATIVE: an array where the reference has a string is reported', () => {
    const res = run({
        en: { reason: 'spam' },
        it: { reason: ['spam', 'abuso'] },
    });
    assert.deepEqual(res.errors, ['[it] reason: array where en has a string']);
});

test('a key missing from another locale is left to the ESLint rule that owns it', () => {
    const res = run({
        en: { a: 'A', b: 'B' },
        it: { a: 'A' },
    });
    assert.deepEqual(res.errors, []);
});

test('NEGATIVE: each required createI18n option is reported when absent', () => {
    for (const [option, config] of [
        ['escapeParameter: true', `createI18n({ legacy: false, fallbackLocale: 'en' })`],
        ['legacy: false', `createI18n({ escapeParameter: true, fallbackLocale: 'en' })`],
        ['fallbackLocale', `createI18n({ legacy: false, escapeParameter: true })`],
    ]) {
        const res = run({ en: { a: 'A' } }, { config });
        assert.equal(res.errors.length, 1, `expected exactly one error for a missing ${option}`);
        assert.ok(res.errors[0].includes(option), `expected the error to name ${option}`);
    }
});

test('NEGATIVE: `legacy: true` does not satisfy the legacy check', () => {
    // The regex must match the VALUE, not just the key — matching `legacy:` would
    // pass a project that had explicitly opted into the mode the gate forbids.
    const res = run(
        { en: { a: 'A' } },
        { config: `createI18n({ legacy: true, escapeParameter: true, fallbackLocale: 'en' })` },
    );
    assert.ok(res.errors.some((e) => e.includes('legacy: false')));
});

test('configNotes are appended to the shared reason, not instead of it', () => {
    const res = run(
        { en: { a: 'A' } },
        {
            config: `createI18n({ legacy: false, fallbackLocale: 'en' })`,
            configNotes: { escapeParameter: 'The legal pages render messages with v-html.' },
        },
    );
    assert.match(res.errors[0], /SECURITY\./);
    assert.match(res.errors[0], /The legal pages render messages with v-html\.$/);
});

test('FATAL: unparseable JSON stops the gate rather than being counted as agreement', () => {
    const res = run({ en: { a: 'A' }, it: '{ "a": "A", }' });
    assert.match(res.fatal ?? '', /it\.json could not be read as JSON/);
    assert.deepEqual(res.errors, []);
});

test('FATAL: a missing reference locale stops the gate', () => {
    const res = run({ it: { a: 'A' } });
    assert.match(res.fatal ?? '', /Reference locale "en\.json" not found/);
});

test('FATAL: a moved createI18n file is reported, not silently skipped', () => {
    // Without this the option checks would vanish the day someone renames the file,
    // and the gate would keep printing ✓.
    const res = run({ en: { a: 'A' } }, { config: null });
    assert.match(res.fatal ?? '', /createI18n config not found at i18n\.ts/);
});

test('FATAL: a missing locale directory is reported', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'lint-config-i18n-'));
    try {
        const res = inspectI18n({ root, localeDir: 'nope', configFile: 'i18n.ts', frontend: 'vue' });
        assert.match(res.fatal ?? '', /Locale directory not found at nope/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('the reference locale is configurable and the messages follow it', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'lint-config-i18n-'));
    try {
        mkdirSync(path.join(root, 'locales'));
        writeFileSync(path.join(root, 'locales', 'it.json'), JSON.stringify({ items: 'uno | {count} due' }));
        writeFileSync(path.join(root, 'locales', 'en.json'), JSON.stringify({ items: '{count} items' }));
        writeFileSync(path.join(root, 'i18n.ts'), GOOD_CONFIG);
        const res = inspectI18n({
            root,
            localeDir: 'locales',
            configFile: 'i18n.ts',
            frontend: 'vue',
            reference: 'it',
        });
        assert.equal(res.errors.length, 1);
        assert.match(res.errors[0], /\[en\] items: 1 plural segment\(s\) ≠ it 2/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

// ── A React app: react-i18next, checked with i18next-cli ─────────────────────

/** An i18next setup with every option the gate requires. */
const GOOD_INIT = `
await i18next.use(initReactI18next).init({
    lng: navigator.language,
    fallbackLng: 'en',
    supportedLngs: ['en', 'it'],
    interpolation: { escapeValue: false },
});
`;

const CLI_CONFIG = `export default defineConfig({ locales: ['en', 'it'], lint: { checkTranslationPlaceholders: 'error' } });\n`;

/** i18next-cli's config, and a ci:check that runs both its checks through a script. */
const CLI_WIRED = {
    'i18next.config.ts': CLI_CONFIG,
    'package.json': JSON.stringify({
        scripts: {
            'i18n:check': 'i18next-cli extract --ci --dry-run && i18next-cli lint',
            'ci:check': 'npm run lint && npm run i18n:check',
        },
    }),
};

const runReact = (locales, opts = {}) =>
    run(locales, { config: GOOD_INIT, frontend: 'react', ...opts, files: { ...CLI_WIRED, ...opts.files } });

test("a React app's i18next placeholders, plural forms and region-named files are not vue-i18n's to judge", () => {
    const res = runReact({
        'en': { greeting: 'Hi {{name}}', items_one: '{{count}} item', items_other: '{{count}} items', or: 'a | b' },
        'it': {
            greeting: 'Ciao {{name}}',
            items_one: '{{count}} elemento',
            items_many: '{{count}} elementi',
            items_other: '{{count}} elementi',
            or: 'a o b',
        },
        // i18next matches pt-PT to it, so a region in the name is not a file no reader gets.
        'pt-BR': { greeting: 'Olá', items_one: 'um', items_other: 'vários', or: 'a ou b' },
    });
    assert.deepEqual(res.errors, []);
    assert.equal(res.fatal, null);
});

test('NEGATIVE: a React app still has its arrays compared', () => {
    const res = runReact({ en: { steps: ['a', 'b'] }, it: { steps: ['a'] } });
    assert.deepEqual(res.errors, ['[it] steps: array length 1 ≠ en 2']);
});

test('NEGATIVE: each required i18next option is reported when absent, and `escapeValue: true` is not false', () => {
    for (const [option, config] of [
        ['interpolation: { escapeValue: false }', `i18next.init({ fallbackLng: 'en', supportedLngs: ['en'] })`],
        [
            'interpolation: { escapeValue: false }',
            `i18next.init({ fallbackLng: 'en', supportedLngs: ['en'], interpolation: { escapeValue: true } })`,
        ],
        ['fallbackLng', `i18next.init({ supportedLngs: ['en'], interpolation: { escapeValue: false } })`],
        ['supportedLngs', `i18next.init({ fallbackLng: 'en', interpolation: { escapeValue: false } })`],
    ]) {
        const res = runReact({ en: { a: 'A' } }, { config });
        assert.equal(res.errors.length, 1, `${option}: ${res.errors.join('\n')}`);
        assert.ok(res.errors[0].startsWith(`[i18n.ts] i18next.init is missing \`${option}\` — `), res.errors[0]);
    }
});

test('NEGATIVE: i18next-cli needs a config whose placeholder check fails the run', () => {
    const missing = runReact({ en: { a: 'A' } }, { files: { 'i18next.config.ts': null } });
    assert.match(missing.errors.join('\n'), /\[i18next\.config\.ts\] not found/);

    const warns = runReact(
        { en: { a: 'A' } },
        { files: { 'i18next.config.ts': CLI_CONFIG.replace("'error'", "'warn'") } },
    );
    assert.match(
        warns.errors.join('\n'),
        /\[i18next\.config\.ts\] does not set `lint: \{ checkTranslationPlaceholders: 'error' \}`/,
    );

    // A config in JavaScript is found as well.
    const js = runReact({ en: { a: 'A' } }, { files: { 'i18next.config.ts': null, 'i18next.config.mjs': CLI_CONFIG } });
    assert.deepEqual(js.errors, []);
});

test('NEGATIVE: ci:check must run i18next-cli extract, checking only, and its lint', () => {
    const scripts = (runs) => ({ 'package.json': JSON.stringify({ scripts: { 'ci:check': runs } }) });
    const problems = (runs) => runReact({ en: { a: 'A' } }, { files: scripts(runs) }).errors.join('\n');

    assert.equal(problems('npx i18next-cli lint && i18next-cli extract --dry-run --ci'), '');
    // Without --dry-run it rewrites the locale files; without --ci a missing key passes.
    for (const extract of ['i18next-cli extract --ci', 'i18next-cli extract --dry-run', 'i18next-cli status']) {
        assert.match(
            problems(`i18next-cli lint && ${extract}`),
            /`ci:check` does not run `i18next-cli extract --ci --dry-run`, directly or through a script/,
            extract,
        );
    }
    // The flags belong to the extract command, not to the next one.
    assert.match(
        problems('i18next-cli extract && i18next-cli lint --ci --dry-run'),
        /does not run `i18next-cli extract --ci --dry-run`/,
    );
    assert.match(problems('i18next-cli extract --ci --dry-run'), /`ci:check` does not run `i18next-cli lint`/);

    const none = runReact({ en: { a: 'A' } }, { files: { 'package.json': null } });
    assert.equal(none.errors.length, 2);
});

/**
 * A full-stack app: react-i18next in the `frontend` workspace, i18next-cli's config and the
 * script running it in that workspace's package, and the root's ci:check running `ciCheck`.
 */
const runWorkspace = (ciCheck, files = {}) => {
    const root = mkdtempSync(path.join(tmpdir(), 'lint-config-i18n-ws-'));
    try {
        const all = {
            'package.json': JSON.stringify({ workspaces: ['frontend'], scripts: { 'ci:check': ciCheck } }),
            'frontend/package.json': JSON.stringify({
                name: '@app/frontend',
                scripts: { 'i18n:check': 'i18next-cli extract --ci --dry-run && i18next-cli lint' },
            }),
            'frontend/i18next.config.ts': CLI_CONFIG,
            'frontend/src/i18n/index.ts': GOOD_INIT,
            'frontend/src/i18n/locales/en.json': JSON.stringify({ a: 'A' }),
            ...files,
        };
        for (const [name, body] of Object.entries(all)) {
            if (body === null) continue;
            mkdirSync(path.join(root, path.dirname(name)), { recursive: true });
            writeFileSync(path.join(root, name), body);
        }
        return inspectI18n({
            root,
            localeDir: 'frontend/src/i18n/locales',
            configFile: 'frontend/src/i18n/index.ts',
            frontend: 'react',
        }).errors;
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
};

test("a full-stack app's i18next-cli config sits beside its frontend's package.json, run through the workspace", () => {
    assert.deepEqual(runWorkspace('npm run lint && npm -w frontend run i18n:check'), []);
    // npm -w takes the package's name as well as its folder.
    assert.deepEqual(runWorkspace('npm -w @app/frontend run i18n:check'), []);

    assert.match(
        runWorkspace('npm -w frontend run i18n:check', {
            'frontend/i18next.config.ts': null,
            'i18next.config.ts': CLI_CONFIG,
        }).join('\n'),
        /^\[frontend\/i18next\.config\.ts\] not found/,
    );
    assert.match(
        runWorkspace('npm -w frontend run i18n:check', {
            'frontend/i18next.config.ts': CLI_CONFIG.replace("'error'", "'warn'"),
        }).join('\n'),
        /^\[frontend\/i18next\.config\.ts\] does not set/,
    );
    // The script is the frontend's: the root has none of that name, and no workspace is named api.
    for (const ciCheck of ['npm run i18n:check', 'npm -w api run i18n:check']) {
        assert.equal(runWorkspace(ciCheck).length, 2, ciCheck);
    }
});

test("FATAL: a React app's moved i18next setup is reported by its own name", () => {
    const res = runReact({ en: { a: 'A' } }, { config: null });
    assert.match(res.fatal ?? '', /i18next\.init config not found at i18n\.ts/);
});

test('a Vue app is not asked for i18next-cli', () => {
    const res = run({ en: { a: 'A' } });
    assert.deepEqual(res.errors, []);
});

// ── An Angular app: Transloco with ICU messages, checked with transloco-keys-manager ──

/** A provideTransloco call with every option the gate requires. */
const GOOD_TRANSLOCO = `
provideTransloco({
    config: {
        availableLangs: ['en', 'it'],
        fallbackLang: 'en',
        missingHandler: { useFallbackTranslation: true },
        reRenderOnLangChange: true,
    },
});
`;

/** The keys manager's config, and a ci:check that runs it through a script. */
const TKM_WIRED = {
    'transloco.config.ts': "export default { rootTranslationsPath: 'locales/', langs: ['en', 'it'] };\n",
    'package.json': JSON.stringify({
        scripts: {
            'i18n:check': 'transloco-keys-manager find --emit-error-on-extra-keys',
            'ci:check': 'npm run lint && npm run i18n:check',
        },
    }),
};

const runAngular = (locales, opts = {}) =>
    run(locales, { config: GOOD_TRANSLOCO, frontend: 'angular', ...opts, files: { ...TKM_WIRED, ...opts.files } });

test("an Angular app's ICU plurals and Transloco params agree, and vue-i18n's `|` is not judged", () => {
    const res = runAngular({
        en: { items: '{count, plural, one {# item} other {# items}}', hi: 'Hi {{ name }}', or: 'a | b' },
        // Italian has `many`, so it may use it; word order is the translator's.
        it: {
            items: '{count, plural, one {# elemento} many {# elementi} other {# elementi}}',
            hi: 'Ciao {{name}}',
            or: 'a o b',
        },
    });
    assert.deepEqual(res.errors, []);
    assert.equal(res.fatal, null);
});

test('NEGATIVE: an ICU message that does not parse is reported, in the reference locale too', () => {
    const res = runAngular({ en: { items: '{count, plural, one {# item} other {# items}' }, it: { items: 'x' } });
    assert.match(res.errors.join('\n'), /^\[en\] items: not a valid ICU message, so it throws when it renders — /m);
});

test('NEGATIVE: a plural form the language does not have is reported', () => {
    // English has no `few`.
    const res = runAngular({ en: { items: '{count, plural, one {#} few {#} other {#}}' } });
    assert.deepEqual(res.errors, [
        '[en] items: `{count, plural, …}` has `few`, a plural form en does not have, so it never shows.',
    ]);
});

test('an exact-number case is not a plural form, and an ordinal is held to the ordinal forms', () => {
    const res = runAngular({
        en: {
            items: '{count, plural, =0 {none} one {#} other {#}}',
            place: '{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}',
        },
    });
    assert.deepEqual(res.errors, []);
});

test('NEGATIVE: a placeholder intl-messageformat cannot read is reported, though Transloco alone would fill it', () => {
    // The transpiler hands `{{user.name}}` over as `{user.name}`, and an ICU argument name has no dot.
    const res = runAngular({ en: { hi: 'Hi {{ user.name }}' } });
    assert.match(res.errors.join('\n'), /^\[en\] hi: not a valid ICU message, so it throws when it renders — /m);
});

test('NEGATIVE: a placeholder between ICU quotes is reported', () => {
    const res = runAngular({ en: { hi: "Say '{{name}}' twice" } });
    assert.deepEqual(res.errors, [
        "[en] hi: `{{name}}` sits between ICU quotes ('…'), so it shows as written and its value never does.",
    ]);
});

test('NEGATIVE: a choice without `other` is reported', () => {
    const res = runAngular({ en: { role: '{role, select, admin {Admin} user {User}}' } });
    assert.deepEqual(res.errors, [
        '[en] role: `{role, select, …}` has no `other` — intl-messageformat throws when it renders.',
    ]);
});

test('NEGATIVE: a dropped Transloco param or ICU argument is reported against the reference', () => {
    const res = runAngular({
        en: { hi: 'Hi {{name}}', items: '{count, plural, one {#} other {#}}' },
        it: { hi: 'Ciao', items: '{n, plural, one {#} other {#}}' },
    });
    assert.deepEqual(res.errors, ['[it] hi: placeholders [] ≠ en [name]', '[it] items: placeholders [n] ≠ en [count]']);
});

test('NEGATIVE: a locale named with a region is reported, as for Vue', () => {
    const res = runAngular({ 'en': { a: 'A' }, 'pt-BR': { a: 'A' } });
    assert.match(res.errors.join('\n'), /^\[pt-BR\] filename is not a language code/);
});

test('NEGATIVE: each required provideTransloco option is reported when absent', () => {
    for (const [option, line] of [
        ['availableLangs', "availableLangs: ['en', 'it'],"],
        ['fallbackLang', "fallbackLang: 'en',"],
        ['missingHandler: { useFallbackTranslation: true }', 'missingHandler: { useFallbackTranslation: true },'],
        ['reRenderOnLangChange: true', 'reRenderOnLangChange: true,'],
    ]) {
        const res = runAngular({ en: { a: 'A' } }, { config: GOOD_TRANSLOCO.replace(line, '') });
        assert.deepEqual(
            res.errors.map((e) => e.split(' — ')[0]),
            [`[i18n.ts] provideTransloco is missing \`${option}\``],
            option,
        );
    }
});

test('NEGATIVE: transloco-keys-manager needs its config, and ci:check must run it failing on extra keys', () => {
    const missing = runAngular({ en: { a: 'A' } }, { files: { 'transloco.config.ts': null } });
    assert.match(missing.errors.join('\n'), /^\[transloco\.config\.ts\] not found/);
    const json = runAngular(
        { en: { a: 'A' } },
        { files: { 'transloco.config.ts': null, 'transloco.config.json': '{}' } },
    );
    assert.deepEqual(json.errors, []);

    const scripts = (runs) => ({ 'package.json': JSON.stringify({ scripts: { 'ci:check': runs } }) });
    const problems = (runs) => runAngular({ en: { a: 'A' } }, { files: scripts(runs) }).errors.join('\n');
    assert.equal(problems('npx transloco-keys-manager find --emit-error-on-extra-keys'), '');
    for (const runs of ['transloco-keys-manager find', 'transloco-keys-manager extract --emit-error-on-extra-keys']) {
        assert.match(
            problems(runs),
            /`ci:check` does not run `transloco-keys-manager find --emit-error-on-extra-keys`/,
            runs,
        );
    }
});

test("FATAL: an Angular app's moved Transloco setup is reported by its own name", () => {
    const res = runAngular({ en: { a: 'A' } }, { config: null });
    assert.match(res.fatal ?? '', /provideTransloco config not found at i18n\.ts/);
});
