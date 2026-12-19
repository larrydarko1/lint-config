/**
 * The `larry` CLI, run as a child process in invented repositories, the way a project's
 * script runs it. The gates here are secrets and licences: both read only the temp repo,
 * so a whole run stays fast and offline. Every other gate is skipped with a reason. A run
 * at a terminal is driven through `runGates`, with streams that stand in for one.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';

import { runGates, summarise } from '../src/cli/check.ts';
import { loadConfig } from '../src/cli/load-config.ts';
import { isRequired, unknownOptionProblems } from '../src/cli/options.ts';
import { assumedDatabase } from '../src/eslint/database.ts';
import { gatesFor } from '../src/gates/registry.ts';
import { FAMILY_CHOICES } from './presets/stated-root.js';

const LARRY = path.resolve(import.meta.dirname, '../src/cli/larry.ts');
const CONFIG_MODULE = pathToFileURL(path.resolve(import.meta.dirname, '../src/config.ts')).href;
// eslint-disable-next-line no-control-regex -- the escape codes a terminal draws with are what is stripped.
const ESCAPES = /\u001b\[[\d;?]*[A-Za-z]/g;
const LOCKFILE = JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'app' } } });

/** A git repo holding `files`, with an empty lockfile unless `files` brings one. */
const repo = (t, files) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'larry-cli-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    execFileSync('git', ['init', '-q'], { cwd: root });
    for (const [rel, body] of Object.entries({ 'package-lock.json': LOCKFILE, ...files })) {
        fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), body);
    }
    return root;
};

/** A larry.config.js that default-exports `config`. */
const configFile = (config) => ({ 'larry.config.js': `export default ${JSON.stringify(config)};\n` });

const larry = (cwd, ...args) => {
    // Plain, as a pipe sees it: at a terminal, node --test sets FORCE_COLOR for the files it runs.
    const { status, stdout, stderr } = spawnSync(process.execPath, [LARRY, ...args], {
        cwd,
        encoding: 'utf8',
        env: { ...process.env, FORCE_COLOR: undefined },
    });
    return { code: status, out: stdout, err: stderr };
};

/** The gates a config must name, each skipped: the least `gates` the types accept. */
const required = (family, styling, database = assumedDatabase(family)) =>
    Object.fromEntries(
        gatesFor(family, styling, database)
            .filter((name) => isRequired(name, database))
            .map((name) => [name, { skip: `${name} is not what this test reads` }]),
    );

/** A full-stack project's settings, but for its database. */
const FULLSTACK_WITHOUT_DATABASE = { family: 'fullstack', ...FAMILY_CHOICES.fullstack, database: undefined };

/** A library config that skips every gate but secrets and licences. */
const LIBRARY = {
    family: 'library',
    gates: {
        ...Object.fromEntries(
            gatesFor('library')
                .filter((name) => name !== 'secrets' && name !== 'licenses')
                .map((name) => [name, { skip: `${name} reads tools this suite does not set up` }]),
        ),
        licenses: { distribution: 'closed' },
    },
};

// ── Usage ────────────────────────────────────────────────────────────────────

test('help and version exit 0; no command, an unknown one or an unknown option exit 2', (t) => {
    const root = repo(t, configFile(LIBRARY));
    assert.match(larry(root, '--help').out, /^Usage: larry check \[gate…\]/);
    assert.equal(larry(root, '--help').code, 0);
    const version = larry(root, '--version');
    assert.equal(version.code, 0);
    assert.match(version.out, /^\d+\.\d+\.\d+/);

    assert.equal(larry(root).code, 2);
    const unknown = larry(root, 'lint');
    assert.equal(unknown.code, 2);
    assert.match(unknown.err, /unknown command "lint"/);
    const flag = larry(root, 'check', '--fast');
    assert.equal(flag.code, 2);
    assert.match(flag.err, /unknown option --fast/);
});

// ── The config ───────────────────────────────────────────────────────────────

test('no config is a usage error, not a pass', (t) => {
    const result = larry(repo(t, {}), 'check');
    assert.equal(result.code, 2);
    assert.match(result.err, /no larry\.config\.ts or larry\.config\.js in /);
});

test('every problem in the config is listed at once, and nothing runs', (t) => {
    const result = larry(
        repo(
            t,
            configFile({
                family: 'library',
                gates: {
                    secret: {},
                    i18n: {},
                    audit: { skip: '' },
                    refactoring: { skip: 'covered elsewhere', markerFiles: [] },
                    pipeline: 'off',
                },
            }),
        ),
        'check',
    );
    assert.equal(result.code, 2);
    assert.match(result.err, /"secret" is not a gate\. library projects run: audit, /);
    assert.match(result.err, /"i18n" is not a gate library projects run/);
    assert.match(result.err, /"audit" is skipped without a reason/);
    assert.match(result.err, /"refactoring" is skipped and given options/);
    assert.match(result.err, /"pipeline" must be the gate's options, or \{ skip/);
    assert.equal(result.out, '');
});

test('a gate that needs options is named, if only to skip it; one with defaults may be left out', (t) => {
    const { licenses: _licenses, contrast: _contrast, ...rest } = required('spa');
    const missing = larry(repo(t, configFile({ family: 'spa', ...FAMILY_CHOICES.spa, gates: rest })), 'check');
    assert.equal(missing.code, 2);
    assert.match(
        missing.err,
        /"contrast", "licenses" need options only this project can give: name each in gates, with their options or \{ skip: 'why this project does not run it' \}\./,
    );
    assert.equal(missing.out, '');

    assert.ok(!isRequired('changelog'));
    const named = larry(
        repo(t, configFile({ family: 'spa', ...FAMILY_CHOICES.spa, gates: required('spa') })),
        'check',
        'changelog',
    );
    assert.doesNotMatch(named.err, /need options only this project can give/);
});

test('a family that does not exist is a usage error', (t) => {
    const result = larry(repo(t, configFile({ family: 'cli', gates: {} })), 'check');
    assert.equal(result.code, 2);
    assert.match(result.err, /family is "cli", not one of api, /);
});

test('a base config names its versioning and Node major, and no other family may', (t) => {
    const missing = larry(repo(t, configFile({ family: 'base', gates: {} })), 'check');
    assert.equal(missing.code, 2);
    assert.match(
        missing.err,
        /a base project names how its releases are numbered: versioning: 'semver' or 'calver'\. semver/,
    );
    assert.match(
        missing.err,
        /a base project names the Node major it is written for: nodeMajor: 26 or 24\. 26, the newest LTS, unless it is a package: then 24/,
    );
    const unknown = larry(
        repo(t, configFile({ family: 'base', versioning: 'romver', nodeMajor: 22, gates: {} })),
        'check',
    );
    assert.match(unknown.err, /versioning: 'semver' or 'calver', not "romver"/);
    assert.match(unknown.err, /nodeMajor: 26 or 24, not 22\./);

    const fixed = larry(repo(t, configFile({ ...LIBRARY, versioning: 'calver', nodeMajor: 26 })), 'check');
    assert.equal(fixed.code, 2);
    assert.match(fixed.err, /versioning is for the base family\. A library project's releases are numbered by semver/);
    assert.match(
        fixed.err,
        /nodeMajor is for the base family\. A library project is written for Node 24, which its family fixes: remove the line\./,
    );
    assert.equal(fixed.out, '');
});

test('an app names its frontend, the framework must be one larry knows, and a family without a frontend names none', (t) => {
    const unknown = larry(
        repo(t, configFile({ family: 'spa', ...FAMILY_CHOICES.spa, frontend: 'svelte', gates: {} })),
        'check',
    );
    assert.equal(unknown.code, 2);
    assert.match(unknown.err, /frontend is 'vue', 'react' or 'angular', not "svelte"\./);

    const library = larry(repo(t, configFile({ ...LIBRARY, frontend: 'react' })), 'check');
    assert.equal(library.code, 2);
    assert.match(
        library.err,
        /frontend is for a family that ships one: electron, fullstack, spa, tauri, or a base project that has one\. A library project has none: remove the line\./,
    );
});

test("the loaded config carries the app's frontend, null without one, and a base project's when it names one", async (t) => {
    const frontend = async (config) => (await loadConfig(repo(t, configFile(config)))).frontend;
    assert.equal(await frontend({ family: 'spa', ...FAMILY_CHOICES.spa, gates: required('spa') }), 'vue');
    assert.equal(
        await frontend({
            family: 'electron',
            ...FAMILY_CHOICES.electron,
            frontend: 'react',
            gates: required('electron'),
        }),
        'react',
    );
    assert.equal(
        await frontend({
            family: 'fullstack',
            ...FAMILY_CHOICES.fullstack,
            frontend: 'vue',
            gates: required('fullstack'),
        }),
        'vue',
    );
    assert.equal(await frontend(LIBRARY), null);
    assert.equal(await frontend({ family: 'api', ...FAMILY_CHOICES.api, gates: required('api') }), null);
    const base = { family: 'base', versioning: 'semver', nodeMajor: 26, gates: required('base', null) };
    assert.equal(await frontend(base), null);
    assert.equal(
        await frontend({ ...base, frontend: 'react', styling: 'scss', gates: required('base', 'scss') }),
        'react',
    );
});

test('an app that names no frontend, styling or database is refused, each named once with what to write', (t) => {
    const config = { family: 'spa', gates: required('spa') };
    const result = larry(repo(t, configFile(config)), 'check');
    assert.equal(result.code, 2);
    const problems = result.err.split('\n').filter((line) => line.startsWith('  • '));
    assert.deepEqual(problems, [
        "  • spa projects name the framework their frontend is built with: frontend: 'vue', 'react' or 'angular'.",
        "  • spa projects name what they store their data in: database: 'supabase' or 'none'.",
    ]);
    const noStyling = larry(repo(t, configFile({ ...config, frontend: 'vue', database: 'none' })), 'check');
    assert.match(noStyling.err, /a project with a frontend names how it is styled: styling: 'scss' or 'tailwind'\./);
    assert.doesNotMatch(noStyling.err, /would never be read/);
});

test("the loaded config carries the app's styling, and only a project with a frontend names one", async (t) => {
    const styling = async (config) => (await loadConfig(repo(t, configFile(config)))).styling;
    assert.equal(await styling({ family: 'spa', ...FAMILY_CHOICES.spa, gates: required('spa') }), 'scss');
    assert.equal(
        await styling({
            family: 'tauri',
            ...FAMILY_CHOICES.tauri,
            styling: 'tailwind',
            gates: required('tauri', 'tailwind'),
        }),
        'tailwind',
    );
    assert.equal(await styling(LIBRARY), null);
    const base = { family: 'base', versioning: 'semver', nodeMajor: 26, gates: required('base', null) };
    assert.equal(await styling(base), null);
    assert.equal(
        await styling({ ...base, frontend: 'react', styling: 'tailwind', gates: required('base', 'tailwind') }),
        'tailwind',
    );

    const problems = (config) => larry(repo(t, configFile(config)), 'check').err;
    assert.match(
        problems({ family: 'spa', ...FAMILY_CHOICES.spa, styling: 'css', gates: {} }),
        /styling is 'scss' or 'tailwind', not "css"\./,
    );
    assert.match(
        problems({ ...LIBRARY, styling: 'scss' }),
        /styling is for a family that ships a frontend: electron, fullstack, spa, tauri\. A library project has none: remove the line\./,
    );
    assert.match(
        problems({ ...base, styling: 'tailwind' }),
        /styling is for the frontend a base project names: add `frontend`, or remove the line\./,
    );
    assert.match(
        problems({ ...base, frontend: 'react' }),
        /a project with a frontend names how it is styled: styling: 'scss' or 'tailwind'\./,
    );
});

test("a Tailwind app doesn't run the SCSS gate, and configuring it says why", (t) => {
    assert.ok(gatesFor('spa').includes('scss-standards'));
    assert.ok(!gatesFor('spa', 'tailwind').includes('scss-standards'));
    assert.deepEqual(gatesFor('library'), gatesFor('library', null));

    const config = {
        family: 'spa',
        ...FAMILY_CHOICES.spa,
        styling: 'tailwind',
        gates: { 'scss-standards': { styles: 'src/styles' } },
    };
    const result = larry(repo(t, configFile(config)), 'check');
    assert.equal(result.code, 2);
    assert.match(
        result.err,
        /"scss-standards" is for a frontend styled with scss, and this one is styled with tailwind, so its options would never be read\./,
    );
});

test('the loaded config carries the database a family stores its data in, which it names', async (t) => {
    const database = async (config) => (await loadConfig(repo(t, configFile(config)))).database;
    assert.equal(await database({ family: 'api', ...FAMILY_CHOICES.api, gates: required('api') }), 'mongo');
    assert.equal(
        await database({
            family: 'fullstack',
            ...FAMILY_CHOICES.fullstack,
            database: 'mongo',
            gates: required('fullstack'),
        }),
        'mongo',
    );
    assert.equal(
        await database({ family: 'api', ...FAMILY_CHOICES.api, database: 'none', gates: required('api', null, null) }),
        null,
    );
    assert.equal(await database({ family: 'spa', ...FAMILY_CHOICES.spa, gates: required('spa') }), null);
    assert.equal(
        await database({
            family: 'spa',
            ...FAMILY_CHOICES.spa,
            database: 'supabase',
            gates: required('spa', undefined, 'supabase'),
        }),
        'supabase',
    );

    const problems = (config) => larry(repo(t, configFile(config)), 'check').err;
    assert.match(
        problems({ family: 'api', ...FAMILY_CHOICES.api, database: 'sqlite', gates: {} }),
        /database is 'mongo', 'postgres' or 'none', not "sqlite"\./,
    );
    assert.match(
        problems({ family: 'spa', ...FAMILY_CHOICES.spa, database: 'mongo', gates: required('spa') }),
        /in spa projects, database is 'supabase' or 'none', not "mongo"\./,
    );
    assert.match(
        problems({ family: 'api', ...FAMILY_CHOICES.api, database: 'supabase', gates: required('api') }),
        /in api projects, database is 'mongo', 'postgres' or 'none', not "supabase"\./,
    );
    const base = { family: 'base', versioning: 'semver', nodeMajor: 26, gates: required('base', null) };
    assert.match(problems({ ...base, database: 'none' }), /base projects have none: remove the line\./);
    const unnamed = problems({ ...FULLSTACK_WITHOUT_DATABASE, gates: required('fullstack') });
    assert.match(
        unnamed,
        /fullstack projects name what they store their data in: database: 'mongo', 'postgres' or 'none'\./,
    );
    assert.doesNotMatch(unnamed, /would never be read/);
});

test("the loaded config carries the backend's architecture, which only a full-stack project may make hexagonal", async (t) => {
    const architecture = async (config) => (await loadConfig(repo(t, configFile(config)))).architecture;
    assert.equal(await architecture({ family: 'api', ...FAMILY_CHOICES.api, gates: required('api') }), 'layered');
    assert.equal(
        await architecture({
            family: 'fullstack',
            ...FAMILY_CHOICES.fullstack,
            architecture: 'hexagonal',
            gates: required('fullstack'),
        }),
        'hexagonal',
    );
    assert.equal(await architecture({ family: 'spa', ...FAMILY_CHOICES.spa, gates: required('spa') }), null);

    const problems = (config) => larry(repo(t, configFile(config)), 'check').err;
    assert.match(
        problems({ family: 'api', ...FAMILY_CHOICES.api, architecture: 'hexagonal', gates: required('api') }),
        /in api projects, architecture is 'layered', not "hexagonal"\. A hexagonal core is a package of its own/,
    );
    assert.match(
        problems({
            family: 'fullstack',
            ...FAMILY_CHOICES.fullstack,
            architecture: 'onion',
            gates: required('fullstack'),
        }),
        /in fullstack projects, architecture is 'layered' or 'hexagonal', not "onion"\./,
    );
    assert.match(
        problems({ family: 'spa', ...FAMILY_CHOICES.spa, architecture: 'layered', gates: required('spa') }),
        /architecture is for a family with a backend: api, fullstack\. A spa project has none: remove the line\./,
    );
    assert.match(
        problems({ family: 'api', database: 'mongo', gates: required('api') }),
        /api projects name how their backend is built: architecture: 'layered'\./,
    );
});

test("a backend with no database doesn't run db-drift, and configuring it says why", (t) => {
    assert.ok(gatesFor('api').includes('db-drift'));
    assert.ok(!gatesFor('api', null, null).includes('db-drift'));
    assert.ok(gatesFor('api', null, null).includes('security-drift'), 'only the database gate goes');

    const config = {
        family: 'api',
        ...FAMILY_CHOICES.api,
        database: 'none',
        gates: { 'db-drift': { skip: 'no database yet' } },
    };
    const result = larry(repo(t, configFile(config)), 'check');
    assert.equal(result.code, 2);
    assert.match(
        result.err,
        /"db-drift" checks the project's database, and this one's database is none, so its options would never be read\./,
    );
});

test('a setting larry check cannot read refuses no gate for it: the setting alone is named', (t) => {
    for (const config of [
        {
            family: 'spa',
            ...FAMILY_CHOICES.spa,
            frontend: 'svelte',
            gates: { 'scss-standards': { skip: 'styled elsewhere' } },
        },
        {
            family: 'spa',
            ...FAMILY_CHOICES.spa,
            styling: 'less',
            gates: { 'scss-standards': { skip: 'styled elsewhere' } },
        },
        {
            family: 'api',
            ...FAMILY_CHOICES.api,
            database: 'mysql',
            gates: { 'db-drift': { skip: 'no migrations yet' } },
        },
        {
            family: 'spa',
            ...FAMILY_CHOICES.spa,
            database: 'firebase',
            gates: { 'db-drift': { skip: 'no migrations yet' } },
        },
    ]) {
        const result = larry(repo(t, configFile(config)), 'check');
        assert.equal(result.code, 2);
        assert.doesNotMatch(result.err, /would never be read/, JSON.stringify(config));
    }
});

test("an spa with no database doesn't run db-drift either, and configuring it says why", (t) => {
    const config = {
        family: 'spa',
        ...FAMILY_CHOICES.spa,
        database: 'none',
        gates: { 'db-drift': { skip: 'no database yet' } },
    };
    const result = larry(repo(t, configFile(config)), 'check');
    assert.equal(result.code, 2);
    assert.match(
        result.err,
        /"db-drift" checks the project's database, and this one's database is none, so its options would never be read\./,
    );
});

test("an option only another database's rules read stops the run, though the gate takes it", (t) => {
    const check = (database, gate, options) => {
        const stored = database === 'none' ? null : database;
        const gates = { ...required('api', null, stored), [gate]: options };
        return larry(repo(t, configFile({ family: 'api', ...FAMILY_CHOICES.api, database, gates })), 'check');
    };

    const postgres = check('postgres', 'db-drift', { manifest: 'src/db/manifest.ts' });
    assert.equal(postgres.code, 2);
    assert.match(postgres.err, /"db-drift"\.manifest is not read with `database: 'postgres'`/);
    assert.match(
        check('mongo', 'db-drift', { dbModules: [] }).err,
        /"db-drift"\.dbModules is not read with `database: 'mongo'`/,
    );
    assert.match(
        check('none', 'security-drift', { regexDirs: [] }).err,
        /"security-drift"\.regexDirs is not read with `database: 'none'`/,
    );

    // An option the project's database takes is the gate's to judge, not this check's.
    assert.doesNotMatch(check('mongo', 'db-drift', { manifest: 'src/db/manifest.ts' }).err, /is not read with/);
});

test('an option the gate does not take stops the run, and names what it takes', (t) => {
    const stale = { ...LIBRARY, gates: { ...LIBRARY.gates, secrets: { allowlist: [], scanDirs: ['src'] } } };
    const result = larry(repo(t, configFile(stale)), 'check');
    assert.equal(result.code, 2);
    assert.match(
        result.err,
        /"secrets" has no option `scanDirs`: it was removed, or is misspelt\. "secrets" takes `allowlist`\./,
    );
    assert.equal(result.out, '');
});

test('each option name gets one problem: a rename keeps its own, and root, skip and the facts say why', () => {
    const renames = [{ gate: 'refactoring', from: 'markers', to: 'linted', since: '9.1.0' }];
    assert.deepEqual(unknownOptionProblems('refactoring', { linted: [], markers: [], tracker: 'todo.md' }, renames), [
        '"refactoring" has no option `tracker`: it was removed, or is misspelt. "refactoring" takes `claudeCode`, `ignore`, `linted`, `skipFiles`.',
    ]);
    assert.deepEqual(unknownOptionProblems('audit', { skip: true }), [
        '"audit".skip skips the gate, and takes the reason: { skip: \'why this project does not run it\' }.',
    ]);
    assert.deepEqual(unknownOptionProblems('publish', { strict: true }), [
        '"publish" has no option `strict`: it was removed, or is misspelt. "publish" takes no options.',
    ]);
    assert.deepEqual(unknownOptionProblems('changelog', { root: '.', versioning: 'semver' }), [
        '"changelog".root can\'t be set: a gate runs on the folder larry.config.ts is in.',
        '"changelog".versioning can\'t be set: the family numbers its releases, or a base config\'s top-level `versioning`.',
    ]);
    assert.deepEqual(unknownOptionProblems('package-json', { nodeMajor: 26 }), [
        '"package-json".nodeMajor can\'t be set: the family fixes the Node major, or a base config\'s top-level `nodeMajor`.',
    ]);
    assert.deepEqual(unknownOptionProblems('contrast', { styling: 'tailwind' }), [
        '"contrast".styling can\'t be set: the config\'s top-level `styling` names it for every gate.',
    ]);
    assert.deepEqual(unknownOptionProblems('html-standards', { indexHtml: 'index.html', frontend: 'react' }), [
        '"html-standards".frontend can\'t be set: the config\'s top-level `frontend` names the framework for every gate.',
    ]);
    assert.deepEqual(unknownOptionProblems('metrics', { architecture: 'hexagonal' }), [
        '"metrics".architecture can\'t be set: the config\'s top-level `architecture` names it for every gate.',
    ]);
    assert.deepEqual(unknownOptionProblems('secrets', { allowlist: [] }), []);
});

test('an option that moved out of larry.config.ts says where it went', () => {
    assert.deepEqual(unknownOptionProblems('electron-security', { sanitizers: [] }), [
        '"electron-security".sanitizers moved to ESLint, which checks the renderer’s HTML sinks now: pass the same list to electronStandards() as `security.sanitizers` in eslint.config.js.',
    ]);
    assert.deepEqual(unknownOptionProblems('security-drift', { frontendDirs: ['frontend/src'] }), [
        '"security-drift".frontendDirs moved to ESLint, which checks the frontend’s HTML sinks now, on the paths fullstackStandards() already has. `npx larry upgrade` deletes the line.',
    ]);
    assert.deepEqual(unknownOptionProblems('db-drift', { drainOrder: { file: 'worker/src/index.ts', stages: [] } }), [
        '"db-drift".drainOrder moved to each process in `services`, as `drain`: move its `stages` into the service whose `entry` is its `file`, and give every other service its own.',
    ]);
    // The gates' own `frontend: false` said there was no client here; the family says so now.
    for (const gate of ['error-handling/fullstack', 'ws-standards']) {
        assert.deepEqual(unknownOptionProblems(gate, { frontend: false }), [
            `"${gate}".frontend moved to the family, which says whether the frontend is in the repository: a fullstack project’s is, an api project’s is not. \`npx larry upgrade\` deletes the line.`,
        ]);
    }
});

test("refactoring's files to leave unread are set from the config, and `skip` is their old name", (t) => {
    const files = { 'scripts/generated.yml': '# TODO: regenerate\n' };
    const withRefactoring = (options) => configFile({ ...LIBRARY, gates: { ...LIBRARY.gates, refactoring: options } });

    assert.equal(larry(repo(t, { ...withRefactoring({}), ...files }), 'check', 'refactoring').code, 1);
    const skipped = larry(
        repo(t, { ...withRefactoring({ skipFiles: ['generated.yml'] }), ...files }),
        'check',
        'refactoring',
    );
    assert.equal(skipped.code, 0, skipped.out);

    const old = larry(repo(t, { ...withRefactoring({ skip: ['generated.yml'] }), ...files }), 'check');
    assert.equal(old.code, 2);
    assert.match(old.err, /"refactoring"\.skip is called `skipFiles` since 0\.3\.0\. `npx larry upgrade` renames it\./);
    assert.doesNotMatch(old.err, /skipped without a reason/);
});

test("the loaded config carries the family's scheme, or the one a base project names", async (t) => {
    const scheme = async (config) => (await loadConfig(repo(t, configFile(config)))).versioning;
    assert.equal(await scheme(LIBRARY), 'semver');
    assert.equal(await scheme({ family: 'tauri', ...FAMILY_CHOICES.tauri, gates: required('tauri') }), 'semver');
    assert.equal(await scheme({ family: 'spa', ...FAMILY_CHOICES.spa, gates: required('spa') }), 'calver');
    assert.equal(
        await scheme({ family: 'fullstack', ...FAMILY_CHOICES.fullstack, gates: required('fullstack') }),
        'calver',
    );
    assert.equal(
        await scheme({ family: 'base', versioning: 'calver', nodeMajor: 26, gates: required('base', null) }),
        'calver',
    );
});

test("the loaded config carries the family's Node major, or the one a base project names", async (t) => {
    const major = async (config) => (await loadConfig(repo(t, configFile(config)))).nodeMajor;
    assert.equal(await major(LIBRARY), 24);
    assert.equal(await major({ family: 'electron', ...FAMILY_CHOICES.electron, gates: required('electron') }), 24);
    assert.equal(await major({ family: 'spa', ...FAMILY_CHOICES.spa, gates: required('spa') }), 26);
    assert.equal(await major({ family: 'api', ...FAMILY_CHOICES.api, gates: required('api') }), 26);
    assert.equal(
        await major({ family: 'base', versioning: 'semver', nodeMajor: 24, gates: required('base', null) }),
        24,
    );
});

test('larry check gives the changelog gate the scheme from the config', (t) => {
    const changelog = (link) =>
        `# Changelog\n\nThe format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [it](${link}).\n\n## [Unreleased]\n`;
    const files = { 'CHANGELOG.md': changelog('https://calver.org/') };

    const runsChangelog = { ...LIBRARY, gates: { ...LIBRARY.gates, changelog: {} } };
    const library = larry(repo(t, { ...configFile(runsChangelog), ...files }), 'check', 'changelog');
    assert.equal(library.code, 1);
    assert.match(
        library.err,
        /the intro names calendar versioning, but this project's releases are numbered by Semantic Versioning/,
    );

    const base = larry(
        repo(t, {
            ...configFile({ family: 'base', versioning: 'calver', nodeMajor: 26, gates: required('base', null) }),
            ...files,
        }),
        'check',
        'changelog',
    );
    assert.equal(base.code, 0, base.out);
    assert.match(base.out, /numbered by calendar versioning/);
});

test('larry check gives the package-json gate the Node major from the config', (t) => {
    const manifest = { name: 'app', version: '1.2.3', engines: { node: '>=26' }, private: true };
    const files = { 'package.json': `${JSON.stringify(manifest, null, 4)}\n` };

    const runsPackageJson = { ...LIBRARY, gates: { ...LIBRARY.gates, 'package-json': {} } };
    const library = larry(repo(t, { ...configFile(runsPackageJson), ...files }), 'check', 'package-json');
    assert.equal(library.code, 1);
    assert.match(library.err, /`engines\.node` is ">=26", not ">=24"/);

    const base = larry(
        repo(t, {
            ...configFile({ family: 'base', versioning: 'semver', nodeMajor: 26, gates: required('base', null) }),
            ...files,
        }),
        'check',
        'package-json',
    );
    assert.equal(base.code, 0, base.err);
    assert.match(base.out, /Node 26 in engines\.node and @types\/node/);
});

test('a TypeScript config is loaded with its types stripped, from any subdirectory', (t) => {
    const root = repo(t, {
        'larry.config.ts': [
            `import { defineConfig } from '${CONFIG_MODULE}';`,
            `const distribution: 'open' | 'closed' = 'open';`,
            `export default defineConfig({ family: 'spa', frontend: 'vue', styling: 'scss', database: 'none', gates: { ...${JSON.stringify(required('spa'))}, licenses: { distribution } } });`,
        ].join('\n'),
        'src/app.ts': 'export {};\n',
    });
    const result = larry(path.join(root, 'src'), 'check', 'licenses');
    assert.equal(result.code, 0, result.err);
    assert.match(result.out, /allowed in an open-source app/);
});

// ── Running gates ────────────────────────────────────────────────────────────

test('a whole run runs every gate of the family, prints why each skipped one is skipped, and exits 0', (t) => {
    const result = larry(repo(t, { ...configFile(LIBRARY), 'src/index.ts': 'export {};\n' }), 'check');
    assert.equal(result.code, 0, result.err);
    assert.match(result.out, /── licenses\n✓ Licences clean/);
    assert.match(result.out, /── secrets\n✓ No secrets/);
    assert.match(result.out, /── audit\n– skipped: audit reads tools this suite does not set up/);
    assert.match(result.out, /✓ larry check: 2 gates passed\. 12 gates skipped: audit, changelog, /);
});

test('NEGATIVE: one failing gate fails the run, and the gates after it still run', (t) => {
    const root = repo(t, { ...configFile(LIBRARY), '.env': 'A=1\n' });
    const result = larry(root, 'check', 'secrets', 'licenses');
    assert.equal(result.code, 1);
    assert.match(result.err, /✗ Secrets check failed/);
    assert.ok(
        result.out.indexOf('── licenses') < result.out.indexOf('── secrets'),
        'named gates run in registry order',
    );
    assert.match(result.out, /✗ larry check: 1 of 2 gates failed: secrets\./);
});

test('NEGATIVE: a gate that throws is a failure, reported with its stack, and the run goes on', (t) => {
    const config = { ...LIBRARY, gates: { ...LIBRARY.gates, licenses: { distribution: 'closed', allowlist: 'x' } } };
    const result = larry(repo(t, configFile(config)), 'check', 'licenses', 'secrets');
    assert.equal(result.code, 1);
    assert.match(result.err, /✗ licenses stopped with an error before it could report:\nTypeError: /);
    assert.match(result.out, /── secrets\n✓ No secrets/);
    assert.match(result.out, /failed: licenses\./);
});

/** A stream that stands in for a terminal, keeping everything written to it in `text`. */
const terminalStream = () => {
    const stream = new Writable({
        write(chunk, _encoding, done) {
            stream.text += String(chunk);
            done();
        },
    });
    return Object.assign(stream, { isTTY: true, text: '' });
};

/** What stays on the screen once `written` is drawn: each line as its last `\r` left it, without colour. */
const screen = (written) =>
    written
        .replace(ESCAPES, '')
        .split('\n')
        .map((line) => line.slice(line.lastIndexOf('\r') + 1))
        .join('\n');

test('at a terminal each gate turns a spinner that clears itself, leaving what a pipe gets', async (t) => {
    const root = repo(t, { ...configFile(LIBRARY), '.env': 'A=1\n' });
    const plain = larry(root, 'check', 'secrets', 'licenses', 'audit');

    // Each gate's process finds the repository from the working directory, as larry's does.
    const cwd = process.cwd();
    process.chdir(root);
    t.after(() => process.chdir(cwd));
    const stdout = terminalStream();
    const stderr = terminalStream();
    const run = await runGates(await loadConfig(root), ['audit', 'licenses', 'secrets'], {
        root,
        flags: [],
        stdout,
        stderr,
    });

    assert.deepEqual(run, { passed: ['licenses'], failed: ['secrets'], skipped: ['audit'] });
    const drawn = stdout.text.replace(ESCAPES, '');
    assert.match(drawn, /\r◒ licenses 2 of 3 \d+\.\ds/);
    assert.match(drawn, /\r◒ secrets 3 of 3 \d+\.\ds/);
    assert.doesNotMatch(drawn, /audit 1 of 3/, 'a skipped gate has nothing to wait for');
    const { text } = stdout;
    assert.ok(text.lastIndexOf('\u001b[?25h') > text.lastIndexOf('\u001b[?25l'), 'the cursor comes back');
    assert.equal(`${screen(stdout.text)}\n${summarise(run).replace(ESCAPES, '')}\n`, plain.out);
    assert.equal(stderr.text, plain.err);
});

test('naming a gate the family does not run is a usage error; naming a skipped one says so', (t) => {
    const root = repo(t, configFile(LIBRARY));
    const notRun = larry(root, 'check', 'i18n', 'docker');
    assert.equal(notRun.code, 2);
    assert.match(notRun.err, /"i18n", "docker" are not gates library projects run\. They run: audit, /);

    const skipped = larry(root, 'check', 'audit');
    assert.equal(skipped.code, 0);
    assert.match(skipped.out, /– skipped: audit reads tools/);
    assert.match(skipped.out, /✓ larry check: 0 gates passed\. 1 gate skipped: audit\./);
});
