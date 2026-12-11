import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { inspectTailwindStandards } from '../src/gates/tailwind-standards.ts';

/** A temp repo holding exactly the files a case needs; a null body leaves the file out. */
const tree = (t, files) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tailwind-gate-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    for (const [rel, body] of Object.entries(files)) {
        if (body === null) continue;
        fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), body);
    }
    return root;
};

const TOKENS = `@theme {
    /* only the project's colours */
    --color-*: initial;
    --color-bg: #000;
    --color-text: #fff;
    --font-sans: system-ui, sans-serif;
}
`;

const THEMES = `@layer base {
    :root {
        color-scheme: dark;
    }

    [data-theme='snow'] {
        color-scheme: light;
        --color-bg: #fff;
        --color-text: #000;
    }
}
`;

const BASE = `@layer base {
    body {
        background-color: var(--color-bg);
        font-family: var(--font-sans);
        padding: var(--spacing);
    }
}
`;

/** A Vue app that follows the standard, with a stand-in for the tailwindcss package. */
const VALID = {
    'package.json': '{ "name": "app", "devDependencies": { "tailwindcss": "4.3.5" } }',
    'node_modules/tailwindcss/package.json': '{ "name": "tailwindcss", "exports": { "./theme.css": "./theme.css" } }',
    'node_modules/tailwindcss/theme.css':
        '@theme default {\n    --color-red-500: red;\n    --spacing: 0.25rem;\n    --font-mono: monospace;\n}\n',
    '.prettierrc.json':
        '{ "plugins": ["prettier-plugin-tailwindcss"], "tailwindStylesheet": "./src/styles/index.css" }',
    'src/styles/index.css':
        "@import 'tailwindcss';\n@import './tokens.css';\n@import './themes.css';\n@import './base.css';\n",
    'src/styles/tokens.css': TOKENS,
    'src/styles/themes.css': THEMES,
    'src/styles/base.css': BASE,
    'src/main.ts': "import '@/styles/index.css';\n\nimport { createApp } from 'vue';\n",
    'vite.config.ts':
        "import tailwindcss from '@tailwindcss/vite';\nimport vue from '@vitejs/plugin-vue';\n\nexport default { plugins: [vue(), tailwindcss()] };\n",
    'src/App.vue':
        '<template><main class="bg-bg text-text" /></template>\n\n<style scoped>\n@reference "@/styles/index.css";\n\nmain {\n    font-family: var(--font-mono);\n}\n</style>\n',
};

const OPTIONS = {
    styles: 'src/styles',
    frontend: 'vue',
    src: 'src',
    mainScript: 'src/main.ts',
    viteConfigs: ['vite.config.ts'],
};

const run = async (t, overrides = {}, options = {}) =>
    inspectTailwindStandards({ root: tree(t, { ...VALID, ...overrides }), ...OPTIONS, ...options });

/** The `what` of each problem, so a case asserts on the finding, not its wording around it. */
const findings = (result) => result.problems.map(({ file, what }) => `${file}: ${what}`);

test('a project that follows the standard passes', async (t) => {
    const result = await run(t);
    assert.deepEqual(findings(result), []);
    assert.deepEqual(result.palettes, ['@theme', 'snow']);
    assert.equal(result.tokenCount, 2);
});

test('the entry imports Tailwind first, each theme file once, and nothing else', async (t) => {
    const result = await run(t, {
        'src/styles/index.css':
            "@import './tokens.css';\n@import 'tailwindcss';\n@import './base.css';\n@import './base.css';\n\nbody {\n    margin: 0;\n}\n",
    });
    assert.deepEqual(findings(result), [
        "src/styles/index.css: does not start with `@import 'tailwindcss'`",
        'src/styles/index.css: imports `./themes.css` nowhere',
        'src/styles/index.css: imports `./base.css` 2 times',
        'src/styles/index.css: holds a rule (`body`), not only imports',
    ]);
});

test('a missing entry or base file is named', async (t) => {
    const result = await run(t, { 'src/styles/base.css': null });
    assert.deepEqual(findings(result), ['src/styles/base.css: does not exist']);
});

test('Vite: main.ts imports the entry alone, and every config runs the plugin', async (t) => {
    const result = await run(t, {
        'src/main.ts': "import '@/styles/reset.css';\nimport '@/assets/extra.css';\n",
        'vite.config.ts': "import vue from '@vitejs/plugin-vue';\n\nexport default { plugins: [vue()] };\n",
    });
    assert.deepEqual(findings(result), [
        'src/main.ts: does not import `src/styles/index.css`',
        'src/main.ts: imports 2 stylesheets',
        'vite.config.ts: does not run `@tailwindcss/vite` in `plugins`',
    ]);
});

test('Angular: angular.json lists the entry alone and PostCSS runs Tailwind', async (t) => {
    const angularJson = (styles) =>
        JSON.stringify({ projects: { app: { architect: { build: { options: { styles } } } } } });
    const base = {
        'src/App.vue': null,
        'vite.config.ts': null,
        'src/main.ts': "import { bootstrapApplication } from '@angular/platform-browser';\n",
    };
    const options = { frontend: 'angular', viteConfigs: [] };

    const passing = await run(
        t,
        {
            ...base,
            'angular.json': angularJson(['src/styles/index.css']),
            '.postcssrc.json': '{ "plugins": { "@tailwindcss/postcss": {} } }',
        },
        options,
    );
    assert.deepEqual(findings(passing), []);

    const failing = await run(
        t,
        {
            ...base,
            'angular.json': angularJson(['src/styles/index.css', 'src/extra.css']),
            'src/main.ts': "import './styles/index.css';\n",
        },
        options,
    );
    assert.deepEqual(findings(failing), [
        'src/main.ts: imports a stylesheet',
        'angular.json: lists `src/styles/index.css`, `src/extra.css` in `styles`, not `src/styles/index.css` alone',
        '.postcssrc.json: does not exist',
    ]);
});

test('an Angular component stylesheet may be empty, and otherwise references the entry', async (t) => {
    const result = await run(
        t,
        {
            'src/App.vue': null,
            'vite.config.ts': null,
            'src/main.ts': '',
            'angular.json': JSON.stringify({
                projects: { app: { architect: { build: { options: { styles: ['src/styles/index.css'] } } } } },
            }),
            '.postcssrc.json': '{ "plugins": { "@tailwindcss/postcss": {} } }',
            'src/app/empty.css': '',
            'src/app/card.css': ':host {\n    display: block;\n}\n',
            'src/app/list.css': '@reference "../styles/index.css";\n\n:host {\n    display: grid;\n}\n',
        },
        { frontend: 'angular', viteConfigs: [] },
    );
    assert.deepEqual(findings(result), [
        'src/app/card.css: has styles that do not start with `@reference` to `src/styles/index.css`',
    ]);
});

test('no preprocessor is left: no Sass file, no Sass dependency, no lang in a style block', async (t) => {
    const result = await run(t, {
        'package.json': '{ "name": "app", "devDependencies": { "sass-embedded": "1.0.0", "tailwindcss": "4.3.5" } }',
        'src/styles/old.scss': '$x: 1px;\n',
        'src/Card.vue':
            '<template><div /></template>\n\n<style lang="scss">\n@reference "@/styles/index.css";\n</style>\n',
    });
    assert.deepEqual(findings(result), [
        'src/styles/old.scss: is a preprocessor stylesheet in a Tailwind project',
        'package.json: depends on `sass-embedded`',
        'src/Card.vue: has a `<style lang="scss">` block',
    ]);
});

test('tokens.css holds one @theme, and it resets the palette', async (t) => {
    const result = await run(t, {
        'src/styles/tokens.css':
            '@theme {\n    --color-bg: #000;\n    --color-text: #fff;\n}\n\n@theme {\n    --font-sans: system-ui;\n}\n',
    });
    assert.deepEqual(findings(result), [
        'src/styles/tokens.css: holds 2 `@theme` blocks, not one',
        'src/styles/tokens.css: `@theme` does not reset the palette with `--color-*: initial`',
    ]);
});

test('a colour token named for a hue or a shade fails; a role, a level or neutral passes', async (t) => {
    const tokens = TOKENS.replace(
        '--color-text: #fff;',
        '--color-text: #fff;\n    --color-indigo: #00f;\n    --color-accent-500: #f0f;\n    --color-surface-2: #111;\n    --color-neutral: #888;',
    );
    const themes = THEMES.replace(
        '--color-text: #000;',
        '--color-text: #000;\n        --color-indigo: #00f;\n        --color-accent-500: #f0f;\n        --color-surface-2: #eee;\n        --color-neutral: #777;',
    );
    const result = await run(t, { 'src/styles/tokens.css': tokens, 'src/styles/themes.css': themes });
    assert.deepEqual(findings(result), [
        'src/styles/tokens.css: `--color-indigo` is named for its value, not its role',
        'src/styles/tokens.css: `--color-accent-500` is named for its value, not its role',
    ]);
});

test('@theme lives in tokens.css and @apply in base.css alone', async (t) => {
    const result = await run(t, {
        'src/styles/base.css': `${BASE}\n.prose a {\n    @apply text-text underline;\n}\n`,
        'src/styles/themes.css': `${THEMES}\n@theme {\n    --radius-card: 1rem;\n}\n`,
        'src/Card.vue':
            '<template><div /></template>\n\n<style scoped>\n@reference "@/styles/index.css";\n\ndiv {\n    @apply bg-bg;\n}\n</style>\n',
    });
    assert.deepEqual(findings(result), ['src/Card.vue: uses `@apply`', 'src/styles/themes.css: declares `@theme`']);
});

test('a Vue style block references the entry; a stylesheet outside the styles folder fails under Vite', async (t) => {
    const result = await run(t, {
        'src/Card.vue': '<template><div /></template>\n\n<style scoped>\ndiv {\n    color: red;\n}\n</style>\n',
        'src/Empty.vue': '<template><div /></template>\n\n<style scoped></style>\n',
        'src/Other.vue': '<template><div /></template>\n\n<style>\n@reference "@/other/index.css";\n</style>\n',
        'src/components/card.css': '.card {\n    color: red;\n}\n',
    });
    assert.deepEqual(findings(result), [
        'src/Card.vue: has styles that do not start with `@reference` to `src/styles/index.css`',
        'src/Other.vue: has styles that do not start with `@reference` to `src/styles/index.css`',
        'src/components/card.css: is a stylesheet outside the styles folder',
    ]);
});

test('every theme carries every colour, and every theme sets color-scheme', async (t) => {
    const result = await run(t, {
        'src/styles/themes.css':
            "@layer base {\n    [data-theme='snow'] {\n        --color-bg: #fff;\n        --color-link: #00f;\n    }\n}\n",
    });
    assert.deepEqual(findings(result), [
        "src/styles/themes.css: `[data-theme='snow']` is missing 1 token(s): text",
        "src/styles/themes.css: `[data-theme='snow']` defines 1 token(s) no other theme has: link",
        "src/styles/themes.css: `:root`, `[data-theme='snow']` set no `color-scheme`",
    ]);
});

test("a var() resolves to a token, a Tailwind default or a component-local, and a reset namespace's defaults are gone", async (t) => {
    const base = `${BASE}\n.x {\n    color: var(--color-red-500);\n    gap: var(--gap-local);\n    margin: var(--nowhere);\n}\n`;
    const result = await run(
        t,
        { 'src/styles/base.css': base },
        { componentLocalVars: { 'gap-local': 'set by :style' } },
    );
    assert.deepEqual(findings(result), [
        'src/styles/base.css: uses `var(--color-red-500)`, which nothing declares',
        'src/styles/base.css: uses `var(--nowhere)`, which nothing declares',
    ]);
});

test('tailwindcss that does not resolve is named', async (t) => {
    const result = await run(t, {
        'node_modules/tailwindcss/package.json': null,
        'node_modules/tailwindcss/theme.css': null,
    });
    assert.ok(findings(result).includes('package.json: `tailwindcss` does not resolve from the project'));
});

test('fonts are self-hosted: no CDN, and @font-face in base.css has its LICENSE', async (t) => {
    const result = await run(
        t,
        {
            'index.html': '<link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet">',
            'src/styles/base.css': `@font-face {\n    font-family: Inter;\n    src: url('/fonts/inter.woff2') format('woff2');\n}\n\n${BASE}`,
        },
        { html: ['index.html'], fontDir: 'public/fonts' },
    );
    assert.deepEqual(findings(result), [
        'index.html: pulls a remote stylesheet or font (`fonts.googleapis.com…`)',
        'public/fonts: no LICENSE alongside the vendored fonts',
    ]);
});

test('Prettier loads the Tailwind plugin last, sorting against the entry', async (t) => {
    const missing = await run(t, { '.prettierrc.json': '{ "plugins": [] }' });
    assert.deepEqual(findings(missing), [
        '.prettierrc.json: does not load `prettier-plugin-tailwindcss`',
        '.prettierrc.json: `tailwindStylesheet` is not `src/styles/index.css`',
    ]);

    const misplaced = await run(t, {
        '.prettierrc.json':
            '{ "plugins": ["prettier-plugin-tailwindcss", "prettier-plugin-other"], "tailwindStylesheet": "./src/styles/tokens.css" }',
    });
    assert.deepEqual(findings(misplaced), [
        '.prettierrc.json: loads `prettier-plugin-tailwindcss` before another plugin',
        '.prettierrc.json: `tailwindStylesheet` is not `src/styles/index.css`',
    ]);
});
