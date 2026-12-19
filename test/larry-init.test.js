/**
 * `larry init`, run as a child process in invented repositories. What it writes must
 * pass the checks it wires up: Prettier, the pipeline gate, and larry.config.ts's own
 * types, for every family.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { FAMILIES } from '../src/eslint/presets.ts';
import { findChoices } from '../src/cli/choices.ts';
import { createTree } from '../src/cli/migrations/tree.ts';
import { inspectChangelog } from '../src/gates/changelog.ts';

const REPO = path.resolve(import.meta.dirname, '..');
const LARRY = path.join(REPO, 'src/cli/larry.ts');

/** A git repo holding `files`, with a package.json as `npm init -y` writes one unless `files` brings its own. */
const repo = (t, files = {}) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'larry-init-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    execFileSync('git', ['init', '-q'], { cwd: root });
    const manifest = {
        name: 'app',
        version: '1.0.0',
        type: 'module',
        scripts: { test: 'echo "Error: no test specified" && exit 1' },
    };
    for (const [rel, body] of Object.entries({ 'package.json': JSON.stringify(manifest, null, 2), ...files })) {
        if (body === null) continue;
        fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), body);
    }
    return root;
};

const larry = (cwd, ...args) => {
    // Plain, as a pipe sees it: at a terminal, node --test sets FORCE_COLOR for the files it runs.
    const { status, stdout, stderr } = spawnSync(process.execPath, [LARRY, ...args], {
        cwd,
        encoding: 'utf8',
        env: { ...process.env, FORCE_COLOR: undefined },
    });
    return { code: status, out: stdout, err: stderr };
};

const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');

/** What init needs besides the distribution: the base family's runtime and versioning, and each choice the family leaves. */
const flagsFor = (family) =>
    ({
        base: ['--runtime', 'node', '--versioning', 'semver'],
        electron: ['--frontend', 'vue', '--styling', 'scss'],
        tauri: ['--frontend', 'vue', '--styling', 'scss'],
        spa: ['--frontend', 'vue', '--styling', 'scss', '--database', 'none'],
        api: ['--database', 'mongo'],
        fullstack: ['--frontend', 'vue', '--styling', 'scss', '--database', 'mongo', '--architecture', 'layered'],
    })[family] ?? [];

/** A family's flags with some of its choices made otherwise. */
const flagsWith = (family, choices) =>
    flagsFor(family).map((flag, at, flags) => choices[flags[at - 1]?.slice(2)] ?? flag);

/** larry.config.ts with its imports pointed at this checkout's source, so Node can load it from a temp repo. */
const loadable = (root) => {
    const file = path.join(root, 'larry.config.ts');
    const source = fs
        .readFileSync(file, 'utf8')
        .replace("'@larrydarko/lint-config/config'", `'${pathToFileURL(path.join(REPO, 'src/config.ts')).href}'`)
        .replace("'@larrydarko/lint-config/knip'", `'${pathToFileURL(path.join(REPO, 'src/knip.ts')).href}'`);
    fs.writeFileSync(file, source);
};

// ── Usage ────────────────────────────────────────────────────────────────────

test('init without a family, with an unknown one, or without a distribution is a usage error that writes nothing', (t) => {
    const root = repo(t);
    const usageErrors = [
        [],
        ['--distribution', 'open'],
        ['cli', '--distribution', 'open'],
        ['spa'],
        ['spa', '--distribution', 'proprietary'],
    ];
    for (const args of usageErrors) {
        const result = larry(root, 'init', ...args);
        assert.equal(result.code, 2, args.join(' '));
    }
    assert.match(larry(root, 'init').err, /init needs a family\. It is one of api, /);
    assert.match(larry(root, 'init', '--distribution', 'open').err, /init needs a family\. It is one of api, /);
    assert.match(larry(root, 'init', 'cli').err, /"cli" is not a family/);
    assert.match(larry(root, 'init', 'spa').err, /init needs --distribution open or --distribution closed/);
    assert.deepEqual(fs.readdirSync(root).sort(), ['.git', 'package.json']);
});

test('the base family needs --runtime, no other family takes it, and an unknown option is refused', (t) => {
    const root = repo(t);
    const base = larry(root, 'init', 'base', '--distribution', 'open');
    assert.equal(base.code, 2);
    assert.match(base.err, /the base family needs --runtime node, --runtime browser or --runtime both/);
    assert.equal(larry(root, 'init', 'base', '--distribution', 'open', '--runtime', 'deno').code, 2);

    const spa = larry(root, 'init', 'spa', '--distribution', 'open', '--runtime', 'node');
    assert.equal(spa.code, 2);
    assert.match(spa.err, /--runtime is for the base family; the spa family knows where its code runs/);
    const unnamed = larry(root, 'init', '--distribution', 'open', '--runtime', 'node');
    assert.equal(unnamed.code, 2);
    assert.match(unnamed.err, /--runtime is for the base family: name it, as in `larry init base --runtime node`/);

    const unknown = larry(root, 'init', 'spa', '--distribution', 'open', '--force');
    assert.equal(unknown.code, 2);
    assert.match(unknown.err, /unknown option --force/);
    assert.deepEqual(fs.readdirSync(root).sort(), ['.git', 'package.json']);
});

test('the base family needs --versioning, and every other family is told its scheme is fixed', (t) => {
    const root = repo(t);
    const base = larry(root, 'init', 'base', '--distribution', 'open', '--runtime', 'node');
    assert.equal(base.code, 2);
    assert.match(base.err, /the base family needs --versioning semver or --versioning calver/);
    assert.equal(
        larry(root, 'init', 'base', '--distribution', 'open', '--runtime', 'node', '--versioning', 'romver').code,
        2,
    );

    const tauri = larry(root, 'init', 'tauri', '--distribution', 'open', '--versioning', 'calver');
    assert.equal(tauri.code, 2);
    assert.match(tauri.err, /--versioning is for the base family; the tauri family's releases are numbered by semver/);
    const unnamed = larry(root, 'init', '--distribution', 'open', '--versioning', 'calver');
    assert.equal(unnamed.code, 2);
    assert.match(
        unnamed.err,
        /--versioning is for the base family: name it, as in `larry init base --versioning calver`/,
    );
    assert.deepEqual(fs.readdirSync(root).sort(), ['.git', 'package.json']);
});

test('a family with choices needs a flag for each, is told what the project shows, and nothing is written', (t) => {
    const manifest = JSON.stringify({
        name: 'app',
        type: 'module',
        dependencies: { 'react': '19.0.0', '@supabase/supabase-js': '2.0.0' },
    });
    const root = repo(t, { 'package.json': manifest });
    const spa = larry(root, 'init', 'spa', '--distribution', 'closed');
    assert.equal(spa.code, 2);
    assert.match(spa.err, /the spa family has choices init won't guess, so it needs a flag for each:/);
    assert.match(
        spa.err,
        /--frontend vue, react or angular: the framework its frontend is built with\. The project depends on react\./,
    );
    assert.match(spa.err, /--styling scss or tailwind: how its frontend is styled\.\n/);
    assert.match(
        spa.err,
        /--database supabase or none: what it stores its data in\. The project depends on @supabase\/supabase-js\./,
    );

    // A choice the command line states is not listed again.
    const stated = larry(root, 'init', 'spa', '--distribution', 'closed', '--frontend', 'react', '--styling', 'scss');
    assert.equal(stated.code, 2);
    assert.doesNotMatch(stated.err.split('\n\nUsage:')[0], /--frontend|--styling/);
    assert.match(stated.err, /--database supabase or none/);

    const api = larry(root, 'init', 'api', '--distribution', 'closed');
    assert.equal(api.code, 2);
    assert.match(api.err, /--database mongo, postgres or none/);
    assert.doesNotMatch(
        api.err.split('\n\nUsage:')[0],
        /--architecture/,
        'an api has one architecture, so nothing to choose',
    );
    assert.deepEqual(fs.readdirSync(root).sort(), ['.git', 'package.json']);
});

test('a choice flag is refused without a family, in a family without that choice, or with a value the family lacks', (t) => {
    const root = repo(t);
    const refusals = [
        [
            ['--distribution', 'open', '--frontend', 'react'],
            /--frontend is a family's choice: name the family, as in `larry init <family> --frontend react`/,
        ],
        [
            ['library', '--distribution', 'open', '--database', 'mongo'],
            /the library family has no database to choose: leave out --database\./,
        ],
        [
            ['api', '--distribution', 'open', '--styling', 'scss'],
            /the api family has no styling to choose: leave out --styling\./,
        ],
        [
            ['spa', '--distribution', 'open', ...flagsWith('spa', { database: 'mongo' })],
            /in the spa family, --database is supabase or none, not "mongo"\./,
        ],
        [
            ['api', '--distribution', 'open', '--database', 'mongo', '--architecture', 'hexagonal'],
            /in the api family, --architecture is layered, not "hexagonal"\./,
        ],
    ];
    for (const [args, message] of refusals) {
        const result = larry(root, 'init', ...args);
        assert.equal(result.code, 2, args.join(' '));
        assert.match(result.err, message);
    }
    assert.deepEqual(fs.readdirSync(root).sort(), ['.git', 'package.json']);
});

test("the changelog init writes names the family's scheme, and a base project's config names its own", (t) => {
    const spa = repo(t);
    assert.equal(larry(spa, 'init', 'spa', '--distribution', 'closed', ...flagsFor('spa')).code, 0);
    assert.match(read(spa, 'CHANGELOG.md'), /\[calendar versioning\]\(https:\/\/calver\.org\/\)/);
    assert.doesNotMatch(read(spa, 'larry.config.ts'), /versioning/);

    const library = repo(t);
    assert.equal(larry(library, 'init', 'library', '--distribution', 'open').code, 0);
    assert.match(
        read(library, 'CHANGELOG.md'),
        /\[Semantic Versioning\]\(https:\/\/semver\.org\/spec\/v2\.0\.0\.html\)/,
    );

    const base = repo(t);
    assert.equal(
        larry(base, 'init', 'base', '--distribution', 'open', '--runtime', 'node', '--versioning', 'calver').code,
        0,
    );
    assert.match(read(base, 'larry.config.ts'), /family: 'base',\n {4}versioning: 'calver',\n {4}nodeMajor: 26,/);
    assert.match(read(base, 'CHANGELOG.md'), /calver\.org/);
});

test('a calendar-versioned project whose package.json says 1.0.0 is told to start at 0.0.0', (t) => {
    const root = repo(t);
    const result = larry(root, 'init', 'fullstack', '--distribution', 'closed', ...flagsFor('fullstack'));
    assert.equal(result.code, 0, result.err);
    assert.match(result.out, /package\.json's version is 1\.0\.0, .* set it to 0\.0\.0 until the first release/);
    assert.doesNotMatch(
        larry(repo(t), 'init', 'library', '--distribution', 'open').out,
        /0\.0\.0 until the first release/,
    );
});

test('init with no package.json says to run npm init', (t) => {
    const result = larry(repo(t, { 'package.json': null }), 'init', 'library', '--distribution', 'open');
    assert.equal(result.code, 2);
    assert.match(result.err, /there is no package\.json in .*Run `npm init` first/);
});

// ── A fresh project ──────────────────────────────────────────────────────────

test('a fresh spa gets every config file, the hooks, CI and the scripts, and says what is left', (t) => {
    const root = repo(t, { 'src/main.ts': 'export {};\n', 'test/main.test.ts': 'export {};\n' });
    const result = larry(root, 'init', 'spa', '--distribution=closed', ...flagsFor('spa'));
    assert.equal(result.code, 0, result.err);

    for (const file of [
        'larry.config.ts',
        'eslint.config.js',
        'prettier.config.js',
        'commitlint.config.js',
        'lint-staged.config.js',
        'knip.config.js',
        '.stylelintrc.mjs',
        '.jscpd.json',
        '.prettierignore',
        '.gitignore',
        'CHANGELOG.md',
        '.husky/pre-commit',
        '.husky/commit-msg',
        '.github/workflows/ci.yml',
    ]) {
        assert.ok(fs.existsSync(path.join(root, file)), file);
        assert.match(result.out, new RegExp(`^\\+ ${file.replaceAll('.', '\\.')}$`, 'm'));
    }
    assert.equal(fs.statSync(path.join(root, '.husky/pre-commit')).mode & 0o111, 0o111, 'hooks are executable');
    assert.deepEqual(
        inspectChangelog({ root, versioning: 'calver' }),
        { problems: [], releases: 0 },
        'the changelog it writes passes its gate',
    );

    const config = read(root, 'larry.config.ts');
    assert.match(config, /family: 'spa'/);
    assert.match(config, /'code-style': \{ scan: \['src', 'test'\] \}/);
    assert.match(config, /'duplication': \{ scan: \['src'\], ceilings: \{ typescript: 2, vue: 2 \} \}/);
    assert.match(config, /'licenses': \{ distribution: 'closed' \}/);
    assert.match(config, /'i18n': \{ skip: 'Not set up yet: needs `localeDir` and `configFile`\.' \}/);
    assert.match(
        read(root, 'eslint.config.js'),
        /import \{ spaStandards \} from '@larrydarko\/lint-config\/eslint\/spa';/,
    );
    assert.match(read(root, 'lint-staged.config.js'), /lintStaged\(\{ stylelint: true \}\)/);

    const manifest = JSON.parse(read(root, 'package.json'));
    assert.deepEqual(manifest.scripts, {
        'test': 'echo "Error: no test specified" && exit 1',
        'prepare': 'husky',
        'lint': 'eslint .',
        'format:check': 'prettier --check .',
        'check': 'larry check',
        'ci:check': 'npm run lint && npm run format:check && npm run check',
    });
    assert.deepEqual(manifest.engines, { node: '>=26' });
    assert.match(read(root, '.github/workflows/ci.yml'), /node-version: 26\n/);
    assert.deepEqual(
        Object.keys(manifest),
        ['name', 'version', 'type', 'scripts', 'engines'],
        'the canonical field order',
    );

    assert.match(
        result.out,
        /skips 5 gates that need paths only this project knows: contrast, html-standards, i18n, scss-standards, testing\./,
    );
    assert.match(result.out, /Run `npm install`, so `prepare` installs the git hooks, then `npx larry doctor`/);
    assert.doesNotMatch(result.out, /type": "module"/);
});

test('a base project gets the folders init found written out, since the family assumes none', (t) => {
    const root = repo(t, { 'src/index.ts': 'export {};\n', 'tests/index.test.ts': '', 'scripts/release.ts': '' });
    const result = larry(root, 'init', 'base', '--distribution=open', '--runtime=node', '--versioning=semver');
    assert.equal(result.code, 0, result.err);

    const eslint = read(root, 'eslint.config.js');
    assert.match(eslint, /import \{ baseStandards \} from '@larrydarko\/lint-config\/eslint\/base';/);
    assert.match(eslint, /preset: 'base',/);
    assert.match(eslint, /source: \['src\/\*\*\/\*\.ts', 'scripts\/\*\*\/\*\.ts'\],/);
    assert.match(eslint, /tests: \['tests\/\*\*\/\*\.ts'\],/);
    assert.match(eslint, /browser: \[\],/);
    assert.match(eslint, /node: \['src\/\*\*\/\*\.ts', 'scripts\/\*\*\/\*\.ts', 'tests\/\*\*\/\*\.ts'\],/);
    assert.doesNotMatch(eslint, /nodeAndBrowser/);
    assert.match(result.out, /eslint\.config\.js names the folders init found, since the base family assumes none/);

    const config = read(root, 'larry.config.ts');
    assert.match(config, /family: 'base'/);
    assert.doesNotMatch(config, /skip:/, 'the base family runs only gates that need no project paths');
});

test("a base project's runtime decides which globals its source gets, and the scripts and tests stay in Node", (t) => {
    const browser = repo(t, { 'src/index.ts': 'export {};\n' });
    assert.equal(
        larry(browser, 'init', 'base', '--distribution', 'open', '--runtime', 'browser', '--versioning', 'semver').code,
        0,
    );
    assert.match(read(browser, 'eslint.config.js'), /browser: \['src\/\*\*\/\*\.ts'\],/);
    assert.match(read(browser, 'eslint.config.js'), /node: \['\*\*\/\*\.\{test,spec\}\.ts'\],/);

    const both = repo(t, { 'src/index.ts': 'export {};\n' });
    assert.equal(
        larry(both, 'init', 'base', '--distribution', 'open', '--runtime', 'both', '--versioning', 'semver').code,
        0,
    );
    assert.match(read(both, 'eslint.config.js'), /browser: \[\],/);
    assert.match(read(both, 'eslint.config.js'), /nodeAndBrowser: \['src\/\*\*\/\*\.ts'\],/);
});

test("the base project's eslint.config.js loads, and holds what it names to the repository", async (t) => {
    const root = repo(t, { 'src/index.ts': 'export {};\n', 'test/index.test.ts': '' });
    assert.equal(
        larry(root, 'init', 'base', '--distribution', 'open', '--runtime', 'node', '--versioning', 'semver').code,
        0,
    );
    const file = path.join(root, 'eslint.config.js');
    fs.writeFileSync(
        file,
        read(root, 'eslint.config.js')
            .replace(
                "'@larrydarko/lint-config/eslint'",
                `'${pathToFileURL(path.join(REPO, 'src/eslint/index.ts')).href}'`,
            )
            .replace(
                "'@larrydarko/lint-config/eslint/base'",
                `'${pathToFileURL(path.join(REPO, 'src/eslint/base/index.ts')).href}'`,
            ),
    );
    const { default: config } = await import(`${pathToFileURL(file).href}?loaded`);
    assert.ok(Array.isArray(config) && config.length > 10);

    fs.rmSync(path.join(root, 'test'), { recursive: true });
    await assert.rejects(
        import(`${pathToFileURL(file).href}?moved`),
        /names 'test' in tests, node, which does not exist/,
    );
});

test('the scripts CI runs include typecheck and test when the project has them', (t) => {
    const manifest = { name: 'lib', type: 'module', scripts: { typecheck: 'tsc', test: 'node --test' } };
    const root = repo(t, { 'package.json': JSON.stringify(manifest) });
    assert.equal(larry(root, 'init', 'library', '--distribution', 'open').code, 0);
    assert.equal(
        JSON.parse(read(root, 'package.json')).scripts['ci:check'],
        'npm run typecheck && npm run lint && npm run format:check && npm run test && npm run check',
    );
    const workflow = read(root, '.github/workflows/ci.yml');
    assert.match(
        workflow,
        /- run: npm ci\n\s+- run: npm run typecheck\n\s+- run: npm run lint\n\s+- run: npm run format:check\n\s+- run: npm run test\n\s+- run: npm run check\n$/,
    );

    const config = read(root, 'larry.config.ts');
    assert.match(config, /'dead-code': \{ publicApi: packageEntries\(\) \}/);
    assert.doesNotMatch(config, /skip/, 'a library needs nothing only it can name');
    assert.ok(!fs.existsSync(path.join(root, '.stylelintrc.mjs')), 'a library has no styles');
});

test('an extension builds into out/, ships an allowlist, and names its entry to knip and dead-code', (t) => {
    const root = repo(t, { 'src/extension.ts': 'export function activate(): void {}\n' });
    const result = larry(root, 'init', 'vs-extension', '--distribution', 'open');
    assert.equal(result.code, 0, result.err);
    assert.equal(read(root, '.vscodeignore'), '**\n!package.json\n!README.md\n!LICENSE\n!out/extension.cjs\n');
    assert.deepEqual(read(root, '.gitignore').split('\n'), [
        'node_modules',
        'out',
        '.vscode-test',
        '*.vsix',
        '.env',
        '',
    ]);
    assert.match(read(root, '.prettierignore'), /^out$/m);
    assert.match(read(root, 'knip.config.js'), /entry: \['src\/extension\.ts!'\]/);
    assert.match(read(root, 'larry.config.ts'), /'dead-code': \{ publicApi: \['src\/extension\.ts'\] \}/);
    assert.match(
        read(root, 'eslint.config.js'),
        /import \{ vsExtensionStandards \} from '@larrydarko\/lint-config\/eslint\/vs-extension';/,
    );
    assert.match(result.out, /Name the icon and anything else the extension reads at run time/);
    assert.ok(!fs.existsSync(path.join(root, '.stylelintrc.mjs')), 'an extension has no styles of its own');
});

test('package.json is written in the order the package-json gate holds it to, whatever order it came in', (t) => {
    // A scaffolder's template: `private` second, which the gate's order puts after `engines`.
    const template = {
        name: 'app',
        private: true,
        version: '0.0.0',
        type: 'module',
        customField: true,
        scripts: { dev: 'vite' },
        devDependencies: { vite: '^8.0.0' },
    };
    const root = repo(t, { 'package.json': JSON.stringify(template, null, 2) });
    const result = larry(root, 'init', 'spa', '--distribution=closed', ...flagsFor('spa'));
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(Object.keys(JSON.parse(read(root, 'package.json'))), [
        'name',
        'version',
        'type',
        'scripts',
        'devDependencies',
        'engines',
        'private',
        'customField',
    ]);
});

test("CI installs the project's Node major: the family's, or the one a base project's engines.node names", (t) => {
    const nodeOf = (root) => /node-version: (\d+)/.exec(read(root, '.github/workflows/ci.yml'))?.[1];
    const enginesOf = (root) => JSON.parse(read(root, 'package.json')).engines;
    const declaring = (node) =>
        repo(t, { 'package.json': JSON.stringify({ name: 'app', type: 'module', engines: { node } }) });

    const spa = declaring('>=25');
    const spaResult = larry(spa, 'init', 'spa', '--distribution', 'closed', ...flagsFor('spa'));
    assert.equal(spaResult.code, 0);
    assert.equal(nodeOf(spa), '26');
    assert.deepEqual(enginesOf(spa), { node: '>=25' }, 'a declared range is kept');
    assert.match(
        spaResult.out,
        /engines\.node is ">=25", but CI installs Node 26, the one spa projects are written for\. Set engines\.node to ">=26"/,
    );

    for (const family of ['electron', 'library', 'vs-extension']) {
        const root = repo(t);
        assert.equal(larry(root, 'init', family, '--distribution', 'open', ...flagsFor(family)).code, 0, family);
        assert.equal(nodeOf(root), '24', family);
        assert.deepEqual(enginesOf(root), { node: '>=24' }, family);
    }

    const base = (root) =>
        larry(root, 'init', 'base', '--distribution', 'open', '--runtime', 'node', '--versioning', 'semver');
    const previous = declaring('>=24.3.0');
    const previousResult = base(previous);
    assert.equal(previousResult.code, 0);
    assert.equal(nodeOf(previous), '24');
    assert.match(read(previous, 'larry.config.ts'), /nodeMajor: 24,/);
    assert.doesNotMatch(previousResult.out, /engines\.node/);

    const undeclared = repo(t);
    assert.equal(base(undeclared).code, 0);
    assert.equal(nodeOf(undeclared), '26');
    assert.deepEqual(enginesOf(undeclared), { node: '>=26' });

    const old = declaring('>=22');
    const oldResult = base(old);
    assert.equal(nodeOf(old), '26');
    assert.match(read(old, 'larry.config.ts'), /nodeMajor: 26,/);
    assert.match(
        oldResult.out,
        /engines\.node is ">=22", but CI installs Node 26, the `nodeMajor` larry\.config\.ts names/,
    );
});

test('a full-stack project scans its workspaces', (t) => {
    const manifest = { name: 'app', type: 'module', workspaces: ['web', 'api', 'packages/*'] };
    const root = repo(t, {
        'package.json': JSON.stringify(manifest),
        'web/src/main.ts': 'export {};\n',
        'api/src/index.ts': 'export {};\n',
    });
    assert.equal(larry(root, 'init', 'fullstack', '--distribution', 'closed', ...flagsFor('fullstack')).code, 0);
    assert.match(read(root, 'larry.config.ts'), /'code-style': \{ scan: \['web', 'api'\] \}/);
});

test('a React app names it in larry.config.ts, where ESLint reads it, and duplication reads its .tsx', (t) => {
    const spa = repo(t, { 'src/main.tsx': 'export {};\n' });
    assert.equal(
        larry(spa, 'init', 'spa', '--distribution', 'closed', ...flagsWith('spa', { frontend: 'react' })).code,
        0,
    );
    assert.doesNotMatch(read(spa, 'eslint.config.js'), /frontend/);
    assert.match(read(spa, 'larry.config.ts'), /^ {4}frontend: 'react',$/m);
    assert.match(read(spa, 'larry.config.ts'), /ceilings: \{ typescript: 2, tsx: 2 \}/);
    assert.deepEqual(JSON.parse(read(spa, '.jscpd.json')).format, ['typescript', 'tsx']);

    const fullstack = repo(t, {
        'package.json': JSON.stringify({ name: 'app', type: 'module', workspaces: ['frontend', 'api'] }),
    });
    assert.equal(
        larry(
            fullstack,
            'init',
            'fullstack',
            '--distribution',
            'closed',
            ...flagsWith('fullstack', { frontend: 'react' }),
        ).code,
        0,
    );
    assert.match(read(fullstack, 'larry.config.ts'), /^ {4}frontend: 'react',$/m);

    const vue = repo(t, { 'src/main.ts': 'export {};\n' });
    assert.equal(larry(vue, 'init', 'spa', '--distribution', 'closed', ...flagsFor('spa')).code, 0);
    assert.doesNotMatch(read(vue, 'eslint.config.js'), /frontend/);
    assert.match(read(vue, 'larry.config.ts'), /^ {4}frontend: 'vue',\n {4}styling: 'scss',$/m);
    assert.deepEqual(JSON.parse(read(vue, '.jscpd.json')).format, ['typescript', 'vue']);
});

test('an Angular app names it, and duplication reads its .html templates as markup', (t) => {
    const spa = repo(t, { 'src/main.ts': 'export {};\n' });
    assert.equal(
        larry(spa, 'init', 'spa', '--distribution', 'closed', ...flagsWith('spa', { frontend: 'angular' })).code,
        0,
    );
    assert.doesNotMatch(read(spa, 'eslint.config.js'), /frontend/);
    assert.match(read(spa, 'larry.config.ts'), /^ {4}frontend: 'angular',$/m);
    assert.match(read(spa, 'larry.config.ts'), /ceilings: \{ typescript: 2, markup: 2 \}/);
    assert.match(read(spa, 'larry.config.ts'), /`viteConfigs` \(`\[\]` in an Angular app\)/);
    assert.deepEqual(JSON.parse(read(spa, '.jscpd.json')).format, ['typescript', 'markup']);

    const fullstack = repo(t, {
        'package.json': JSON.stringify({ name: 'app', type: 'module', workspaces: ['frontend', 'api'] }),
    });
    assert.equal(
        larry(
            fullstack,
            'init',
            'fullstack',
            '--distribution',
            'closed',
            ...flagsWith('fullstack', { frontend: 'angular' }),
        ).code,
        0,
    );
    assert.match(read(fullstack, 'larry.config.ts'), /^ {4}frontend: 'angular',$/m);
});

test('the package.json without "type": "module" is reported, not changed', (t) => {
    const root = repo(t, { 'package.json': JSON.stringify({ name: 'app' }) });
    const result = larry(root, 'init', 'api', '--distribution', 'closed', ...flagsFor('api'));
    assert.equal(result.code, 0);
    assert.match(result.out, /package\.json has no `"type": "module"`/);
    assert.equal(JSON.parse(read(root, 'package.json')).type, undefined);
});

// ── What exists is kept ──────────────────────────────────────────────────────

test('a second run writes nothing, and a project file or script is never overwritten', (t) => {
    const ownEslint = "export default [{ rules: { 'no-var': 'error' } }];\n";
    const ownWorkflow = 'name: CI\non: push\njobs: {}\n';
    const manifest = { name: 'app', type: 'module', scripts: { 'lint': 'eslint src', 'ci:check': 'npm run lint' } };
    const root = repo(t, {
        'package.json': JSON.stringify(manifest),
        'eslint.config.js': ownEslint,
        '.github/workflows/ci.yml': ownWorkflow,
    });

    const first = larry(root, 'init', 'electron', '--distribution', 'closed', ...flagsFor('electron'));
    assert.equal(first.code, 0, first.err);
    assert.match(first.out, /^= eslint\.config\.js \(exists, left as it is\)$/m);
    assert.equal(read(root, 'eslint.config.js'), ownEslint);
    assert.equal(read(root, '.github/workflows/ci.yml'), ownWorkflow);
    const scripts = JSON.parse(read(root, 'package.json')).scripts;
    assert.equal(scripts.lint, 'eslint src');
    assert.equal(scripts['ci:check'], 'npm run lint');
    assert.equal(scripts.check, 'larry check');
    assert.match(first.out, /ci\.yml was there already: give it a step that runs `npm run check`/);
    assert.match(first.out, /had a `ci:check` already: chain `npm run check` into it/);

    const before = read(root, 'package.json');
    const second = larry(root, 'init', 'electron', '--distribution', 'open', ...flagsFor('electron'));
    assert.equal(second.code, 0);
    assert.match(second.out, /✓ larry init: electron, 0 files written\./);
    assert.doesNotMatch(second.out, /^\+/m);
    assert.equal(read(root, 'package.json'), before);
    assert.match(read(root, 'larry.config.ts'), /distribution: 'closed'/);
});

// ── What it writes passes what it wires up ───────────────────────────────────

test('every family: the files are formatted, the pipeline gate passes, and larry.config.ts loads', (t) => {
    const prettier = path.join(REPO, 'node_modules/prettier/bin/prettier.cjs');
    for (const family of FAMILIES) {
        const lockfile = JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'app' } } });
        const root = repo(t, { 'src/index.ts': 'export {};\n', 'package-lock.json': lockfile });
        assert.equal(larry(root, 'init', family, '--distribution', 'open', ...flagsFor(family)).code, 0, family);

        const format = spawnSync(
            process.execPath,
            [prettier, '--check', '.', '--config', path.join(REPO, 'prettier.config.js')],
            { cwd: root, encoding: 'utf8' },
        );
        assert.equal(format.status, 0, `${family}: ${format.stdout}${format.stderr}`);

        loadable(root);
        const result = larry(root, 'check', 'pipeline', 'licenses');
        assert.equal(result.code, 0, `${family}:\n${result.out}${result.err}`);
        assert.match(result.out, /`larry check` wired/);
    }
});

test('an app styled with Tailwind: its config, its Prettier and its Stylelint say so', (t) => {
    const spa = repo(t, { 'src/main.ts': 'export {};\n' });
    const { code, out } = larry(
        spa,
        'init',
        'spa',
        '--distribution',
        'closed',
        ...flagsWith('spa', { styling: 'tailwind' }),
    );
    assert.equal(code, 0);
    const config = read(spa, 'larry.config.ts');
    assert.match(config, /^ {4}styling: 'tailwind',$/m);
    assert.match(config, /'tailwind-standards': \{\s+skip:/);
    assert.doesNotMatch(config, /scss-standards/);
    assert.match(read(spa, 'prettier.config.js'), /tailwindPrettierConfig\('\.\/src\/styles\/index\.css'\)/);
    assert.match(read(spa, '.stylelintrc.mjs'), /stylelint\(\{ styling: 'tailwind' \}\)/);
    assert.match(out, /\.stylelintrc\.mjs sets only `styling`/);

    // A full-stack app's entry is in its frontend workspace.
    const fullstack = repo(t, {
        'package.json': JSON.stringify({ name: 'app', type: 'module', workspaces: ['frontend', 'api'] }),
    });
    assert.equal(
        larry(
            fullstack,
            'init',
            'fullstack',
            '--distribution',
            'closed',
            ...flagsWith('fullstack', { styling: 'tailwind' }),
        ).code,
        0,
    );
    assert.match(read(fullstack, 'prettier.config.js'), /'\.\/frontend\/src\/styles\/index\.css'/);
});

test("an api project names error-handling's paths itself: the defaults are the full-stack api/src/", (t) => {
    const api = repo(t);
    assert.equal(larry(api, 'init', 'api', '--distribution', 'closed', ...flagsFor('api')).code, 0);
    assert.match(read(api, 'larry.config.ts'), /'error-handling\/fullstack': \{\s+skip: '[^']*`apiDir`/);

    const workspaces = { name: 'app', type: 'module', workspaces: ['frontend', 'api'] };
    const fullstack = repo(t, { 'package.json': JSON.stringify(workspaces) });
    assert.equal(larry(fullstack, 'init', 'fullstack', '--distribution', 'closed', ...flagsFor('fullstack')).code, 0);
    assert.doesNotMatch(read(fullstack, 'larry.config.ts'), /'error-handling\/fullstack'/);
});

test('a backend that stores its data in Postgres: its config says so, db-drift asks for its files, and Prettier skips the generated types', (t) => {
    const api = repo(t);
    assert.equal(larry(api, 'init', 'api', '--distribution', 'closed', '--database', 'postgres').code, 0);
    const config = read(api, 'larry.config.ts');
    assert.match(config, /^ {4}database: 'postgres',$/m);
    assert.match(config, /'db-drift': \{\s+skip: '[^']*`dbModules`/);
    assert.doesNotMatch(config, /manifestSpecifier/);
    assert.match(read(api, '.prettierignore'), /^db\/types\.generated\.ts$/m);

    const fullstack = repo(t, {
        'package.json': JSON.stringify({ name: 'app', type: 'module', workspaces: ['frontend', 'api'] }),
    });
    assert.equal(
        larry(
            fullstack,
            'init',
            'fullstack',
            '--distribution',
            'closed',
            ...flagsWith('fullstack', { database: 'postgres' }),
        ).code,
        0,
    );
    assert.match(read(fullstack, 'larry.config.ts'), /^ {4}database: 'postgres',$/m);

    // An api project is layered, the one architecture it has, so it needs no flag for it.
    const mongo = repo(t);
    assert.equal(larry(mongo, 'init', 'api', '--distribution', 'closed', ...flagsFor('api')).code, 0);
    assert.match(read(mongo, 'larry.config.ts'), /^ {4}database: 'mongo',\n {4}architecture: 'layered',$/m);
    assert.match(read(mongo, 'larry.config.ts'), /'db-drift': \{\s+skip: '[^']*`manifestSpecifier`/);
    assert.doesNotMatch(read(mongo, '.prettierignore'), /generated/);
});

test('a hexagonal full-stack repo: its config says so, the adapters hold the generated types, and eslint.config.js loads', async (t) => {
    const root = repo(t, {
        'package.json': JSON.stringify({
            name: 'app',
            type: 'module',
            workspaces: ['packages/*', 'api', 'frontend'],
        }),
        'frontend/src/main.ts': 'export {};\n',
        'api/src/index.ts': 'export {};\n',
        'packages/shared/src/index.ts': 'export {};\n',
        'packages/core/src/index.ts': 'export {};\n',
        'packages/adapters/src/index.ts': 'export {};\n',
    });
    const hexagonal = flagsWith('fullstack', { database: 'postgres', architecture: 'hexagonal' });
    assert.equal(larry(root, 'init', 'fullstack', '--distribution', 'closed', ...hexagonal).code, 0);
    const config = read(root, 'larry.config.ts');
    assert.match(config, /^ {4}architecture: 'hexagonal',$/m);
    assert.match(config, /^ {4}database: 'postgres',$/m);
    assert.match(read(root, '.prettierignore'), /^packages\/adapters\/src\/postgres\/types\.generated\.ts$/m);
    assert.match(
        config,
        /'code-style': \{ scan: \['packages\/adapters', 'packages\/core', 'packages\/shared', 'api', 'frontend'\] \}/,
    );
    // There is no worker/, which the family assumes until told otherwise.
    assert.match(read(root, 'eslint.config.js'), /^ {4}workspaces: \{ services: \[\] \},$/m);

    loadable(root);
    const file = path.join(root, 'eslint.config.js');
    fs.writeFileSync(
        file,
        read(root, 'eslint.config.js')
            .replace(
                "'@larrydarko/lint-config/eslint'",
                `'${pathToFileURL(path.join(REPO, 'src/eslint/index.ts')).href}'`,
            )
            .replace(
                "'@larrydarko/lint-config/eslint/fullstack'",
                `'${pathToFileURL(path.join(REPO, 'src/eslint/fullstack/index.ts')).href}'`,
            ),
    );
    const { default: eslint } = await import(`${pathToFileURL(file).href}?hexagonal`);
    assert.ok(Array.isArray(eslint) && eslint.length > 10);

    // A layered repo with a worker keeps the family's roles and names none.
    const layered = repo(t, {
        'package.json': JSON.stringify({
            name: 'app',
            type: 'module',
            workspaces: ['frontend', 'api', 'worker', 'packages/*'],
        }),
        'frontend/src/main.ts': 'export {};\n',
        'api/src/index.ts': 'export {};\n',
        'worker/src/index.ts': 'export {};\n',
        'packages/shared/src/index.ts': 'export {};\n',
    });
    assert.equal(larry(layered, 'init', 'fullstack', '--distribution', 'closed', ...flagsFor('fullstack')).code, 0);
    assert.match(read(layered, 'larry.config.ts'), /^ {4}architecture: 'layered',$/m);
    assert.doesNotMatch(read(layered, 'eslint.config.js'), /workspaces: \{/);
});

test('an SPA that stores its data in Supabase: its config says so, db-drift needs nothing named, and Prettier skips what the CLI writes and Deno formats', (t) => {
    const spa = repo(t);
    assert.equal(
        larry(spa, 'init', 'spa', '--distribution', 'closed', ...flagsWith('spa', { database: 'supabase' })).code,
        0,
    );
    const config = read(spa, 'larry.config.ts');
    assert.match(config, /^ {4}database: 'supabase',$/m);
    assert.doesNotMatch(config, /'db-drift'/);
    const prettierignore = read(spa, '.prettierignore');
    assert.match(prettierignore, /^supabase\/types\/database\.generated\.ts$/m);
    assert.match(prettierignore, /^supabase\/functions$/m);

    const plain = repo(t);
    assert.equal(larry(plain, 'init', 'spa', '--distribution', 'closed', ...flagsFor('spa')).code, 0);
    assert.match(read(plain, 'larry.config.ts'), /^ {4}database: 'none',$/m);
});

test('every family, a React, an Angular and a Tailwind app, a Postgres API and a Supabase SPA: the larry.config.ts init writes type-checks, with no required gate left out', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'larry-init-types-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    for (const family of FAMILIES) {
        const root = repo(t, { 'src/index.ts': 'export {};\n' });
        assert.equal(larry(root, 'init', family, '--distribution', 'closed', ...flagsFor(family)).code, 0, family);
        fs.copyFileSync(path.join(root, 'larry.config.ts'), path.join(dir, `${family}.ts`));
    }
    const variants = {
        'spa-react': ['spa', { frontend: 'react' }],
        'spa-angular': ['spa', { frontend: 'angular' }],
        'spa-tailwind': ['spa', { styling: 'tailwind' }],
        'api-postgres': ['api', { database: 'postgres' }],
        'spa-supabase': ['spa', { database: 'supabase' }],
    };
    for (const [name, [family, choices]] of Object.entries(variants)) {
        const root = repo(t);
        assert.equal(
            larry(root, 'init', family, '--distribution', 'closed', ...flagsWith(family, choices)).code,
            0,
            name,
        );
        fs.copyFileSync(path.join(root, 'larry.config.ts'), path.join(dir, `${name}.ts`));
    }
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
    fs.writeFileSync(
        path.join(dir, 'tsconfig.json'),
        JSON.stringify({
            extends: path.join(REPO, 'tsconfig.json'),
            compilerOptions: {
                typeRoots: [path.join(REPO, 'node_modules/@types')],
                paths: {
                    '@larrydarko/lint-config/config': [path.join(REPO, 'src/config.ts')],
                    '@larrydarko/lint-config/knip': [path.join(REPO, 'src/knip.ts')],
                },
            },
            include: [
                ...FAMILIES.map((family) => `${family}.ts`),
                'spa-react.ts',
                'spa-angular.ts',
                'spa-tailwind.ts',
                'api-postgres.ts',
                'spa-supabase.ts',
            ],
        }),
    );
    const tsc = spawnSync(process.execPath, [path.join(REPO, 'node_modules/typescript/bin/tsc'), '-p', dir], {
        encoding: 'utf8',
    });
    assert.equal(tsc.status, 0, tsc.stdout);
});

// ── What init finds ──────────────────────────────────────────────────────────

test('what the project shows for each choice, and the family guess where nothing does', (t) => {
    const found = (family, files) => findChoices(createTree(repo(t, files)), family);
    const manifest = (dependencies) => JSON.stringify({ name: 'app', type: 'module', dependencies });

    assert.deepEqual(found('spa', {}), {
        frontend: { value: 'vue', shownBy: null },
        styling: { value: 'scss', shownBy: null },
        database: { value: 'none', shownBy: null },
    });
    assert.deepEqual(found('spa', { 'package.json': manifest({ vue: '3', sass: '1' }) }), {
        frontend: { value: 'vue', shownBy: 'depends on vue' },
        styling: { value: 'scss', shownBy: 'depends on sass' },
        database: { value: 'none', shownBy: null },
    });
    assert.deepEqual(
        found('spa', { 'package.json': manifest({ 'react': '19', 'tailwindcss': '4', '@supabase/supabase-js': '2' }) }),
        {
            frontend: { value: 'react', shownBy: 'depends on react' },
            styling: { value: 'tailwind', shownBy: 'depends on tailwindcss' },
            database: { value: 'supabase', shownBy: 'depends on @supabase/supabase-js' },
        },
    );
    assert.equal(found('tauri', { 'package.json': manifest({ '@angular/core': '21' }) }).frontend.value, 'angular');

    assert.deepEqual(found('api', {}), {
        database: { value: 'mongo', shownBy: null },
        architecture: { value: 'layered', shownBy: null },
    });
    assert.deepEqual(found('api', { 'package.json': manifest({ mongodb: '7' }) }).database, {
        value: 'mongo',
        shownBy: 'depends on mongodb',
    });
    assert.equal(found('api', { 'package.json': manifest({ pg: '8' }) }).database.value, 'postgres');
    // An api may only name mongo, postgres or none, so a Supabase client says nothing about its database.
    assert.deepEqual(found('api', { 'package.json': manifest({ '@supabase/supabase-js': '2' }) }).database, {
        value: 'mongo',
        shownBy: null,
    });

    const workspaces = {
        'package.json': JSON.stringify({ name: 'app', type: 'module', workspaces: ['packages/*', 'api', 'frontend'] }),
        'frontend/package.json': manifest({ react: '19' }),
        'packages/core/src/index.ts': 'export {};\n',
        'packages/adapters/package.json': manifest({ kysely: '0.28' }),
    };
    assert.deepEqual(found('fullstack', workspaces), {
        frontend: { value: 'react', shownBy: 'depends on react' },
        styling: { value: 'scss', shownBy: null },
        database: { value: 'postgres', shownBy: 'depends on kysely' },
        architecture: { value: 'hexagonal', shownBy: 'has packages/core/src' },
    });

    assert.deepEqual(found('library', { 'package.json': manifest({ react: '19', mongodb: '7' }) }), {});
});
