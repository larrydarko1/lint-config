// This package's own gates, run by its own CLI from source: `npm run check`.
import { defineConfig } from './src/config.ts';
import { packageEntries } from './src/knip.ts';

export default defineConfig({
    family: 'library',
    gates: {
        // Waived, not overridden: npm ignores the overrides of an installed package, so one would only change this checkout.
        'audit': {
            allowlist: [
                {
                    id: 'GHSA-42h4-gpjh-8xhf',
                    package: 'domutils',
                    reason: 'postcss-html (2.0.1 is the newest) asks for htmlparser2 ^9, which asks for domutils ^3, and only 4.1.0 is fixed. removeSubsets() is never called: postcss-html uses the Parser and Tokenizer of htmlparser2, and neither imports domutils. Delete when postcss-html asks for htmlparser2 11 or newer.',
                    expires: '2027-03-06',
                },
                {
                    id: 'GHSA-67qx-9g9r-35qr',
                    package: 'domutils',
                    reason: 'postcss-html (2.0.1 is the newest) asks for htmlparser2 ^9, which asks for domutils ^3, and only 4.1.0 is fixed. getFeed() is never called: it reads RSS feeds, for the parseFeed() of htmlparser2, which postcss-html does not use. Delete when postcss-html asks for htmlparser2 11 or newer.',
                    expires: '2027-03-06',
                },
                {
                    id: 'GHSA-wp8c-jm64-5g84',
                    package: 'parse5',
                    reason: '@intlify/eslint-plugin-vue-i18n 4.5.1 asks for parse5 ^7, and only 8.1.1 is fixed. Never called: only its no-html-messages rule parses with it, and no config here turns that rule on. Delete when it asks for parse5 8.',
                    expires: '2027-03-06',
                },
            ],
        },
        'code-style': {
            scan: ['src', 'scripts', 'test'],
            casing: [{ files: /\.(?:ts|js)$/, style: 'kebab' }],
            // Over the softcap when this package first checked itself, plus the lines the brace rule added. Lower a number, never raise it.
            baseline: {
                'src/eslint/presets.ts': 401,
                'src/gates/api-standards.ts': 1582,
                'src/gates/docker.ts': 574,
                'src/gates/electron-security.ts': 451,
                'src/gates/error-handling/fullstack.ts': 428,
                'src/gates/extension-manifest.ts': 403,
                'src/gates/ipc-standards.ts': 485,
                'src/gates/lib/rust.ts': 439,
                'src/gates/metrics.ts': 653,
                'src/gates/pipeline.ts': 667,
                'src/gates/tauri-commands.ts': 520,
                'src/gates/tauri-security.ts': 439,
                'src/gates/testing.ts': 410,
                'src/gates/tsconfigs.ts': 519,
                'src/gates/ws-standards.ts': 533,
            },
        },
        'dead-code': { publicApi: packageEntries() },
        'declaration-order': { sourceRoots: ['src', 'scripts'] },
        // The suites repeat their fixtures on purpose, so they are not scanned.
        'duplication': {
            scan: ['src'],
            ceilings: {
                typescript: { limit: 1.7, note: 'Where the gates stood when this package first checked itself.' },
            },
            maxCloneTokens: 125,
        },
        // The source is public, but the projects that install this package may not be.
        'licenses': { distribution: 'closed' },
        'package-json': {
            rootRequired: [
                'name',
                'version',
                'description',
                'license',
                'author',
                'type',
                'files',
                'exports',
                'engines',
            ],
            exactFields: {
                dependencies:
                    "This package's lockfile never reaches the projects that install it, so an exact pin is the only way to give them all the same tools. See The toolchain in the README.",
            },
        },
        'refactoring': { claudeCode: true },
        'secrets': {
            allowlist: [
                {
                    file: 'test/gate-env-drift.test.js',
                    rule: 'private-key',
                    reason: 'A bare header with no key after it: the input that proves env-drift spots one in an example file.',
                },
            ],
        },
        'overrides': {
            allowlist: [
                {
                    package: 'glob',
                    reason: 'GHSA-3g3m-2fjr-6pw4, GHSA-c6wh-w8c3-cv3g: @intlify/eslint-plugin-vue-i18n 4.5.1 asks for glob ^10, fixed only in 14.0.6. Delete when it asks for a fixed glob.',
                    expires: '2027-03-06',
                },
            ],
        },
    },
});
