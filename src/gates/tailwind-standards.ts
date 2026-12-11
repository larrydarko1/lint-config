/**
 * Tailwind v4 architecture. Four files in the styles folder: `index.css`, the one
 * entry the app loads; `tokens.css`, the `@theme` every class is generated from;
 * `themes.css`, one `[data-theme]` block per theme overriding the colours; `base.css`,
 * element defaults and `@font-face`.
 * –––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––
 *   1. The four files exist.
 *   2. The entry imports Tailwind first, then the other three, and holds nothing else.
 *   3. The entry reaches the build (Vite: main.ts and `@tailwindcss/vite`; Angular:
 *      angular.json `styles` and `@tailwindcss/postcss`), and no Sass is left.
 *   4. tokens.css holds the one `@theme`, and it resets Tailwind's palette.
 *   5. Colour tokens are named by role, never by hue or shade.
 *   6. `@theme` only in tokens.css; `@apply` only in base.css.
 *   7. A component's styles start with `@reference` to the entry.
 *   8. Theme parity, and every theme sets `color-scheme`.
 *   9. Every `var(--token)` resolves, Tailwind's own defaults included.
 *  10. Self-hosted fonts.
 *  11. Prettier sorts the classes against the entry.
 */
import { createRequire } from 'node:module';
import path from 'node:path';

import type { Frontend } from '../eslint/frontend.ts';
import { repoReader, walkFiles } from './lib/files.ts';
import { dependencyNames, readJson } from './lib/json.ts';
import { REPO_ROOT } from './lib/repo-root.ts';
import { collectFailures, createGateReport, type GateFailure } from './lib/report.ts';
import { blankComments, colourTokens, readTailwindTheme, themeDeclarations } from './lib/tailwind-theme.ts';
import {
    angularTailwindProblems,
    importsEntry,
    prettierTailwindProblems,
    viteTailwindProblems,
} from './lib/tailwind-wiring.ts';
import { fontProblems, themeParityProblems, unresolvedVarProblems } from './lib/theme-checks.ts';
import { readPalettes, type ThemeSource } from './lib/theme-palettes.ts';

export type TailwindStandardsOptions = {
    /** Defaults to the repo root resolved from the process cwd. */
    root?: string;
    /** The styles folder, repo-relative, holding index.css, tokens.css, themes.css and base.css. */
    styles: string;
    /** The app's framework: Angular wires the entry in angular.json, Vue and React through main.ts and Vite. */
    frontend: Frontend;
    /** The source tree swept for components and stylesheets, repo-relative. */
    src: string;
    /** The script that starts the app, repo-relative. */
    mainScript: string;
    /** Every Vite config that builds the app. Empty for Angular. */
    viteConfigs: string[];
    /** Custom properties a component sets through `:style`, absent from every theme. Mapped to the reason. */
    componentLocalVars?: Record<string, string>;
    /** Extra files swept for remote fonts, e.g. `index.html`. */
    html?: string[];
    /** Where vendored fonts live. Only consulted if base.css declares `@font-face`. */
    fontDir?: string;
    /** The manifest checked for Sass and `@fontsource*` dependencies. Defaults to `package.json`. */
    packageJson?: string;
};

type TailwindStandardsInspection = {
    problems: GateFailure[];
    /** Every stylesheet and component swept, repo-relative. */
    styleFiles: string[];
    /** The theme names found, `@theme`'s own first. */
    palettes: string[];
    /** How many colour tokens `@theme` declares. */
    tokenCount: number;
};

type TailwindStandardsInput = Omit<TailwindStandardsOptions, 'root'> & { root: string };

/** The palette `@theme` paints. No `[data-theme]` value can spell it, so it never collides with one. */
const DEFAULT_THEME = '@theme';

/** Tailwind's palette and the names that describe a value, not a role. `neutral` is a role. */
const HUES = new Set(
    'red orange amber yellow lime green emerald teal cyan sky blue indigo violet purple fuchsia pink rose slate gray grey zinc stone black white'.split(
        ' ',
    ),
);

/** Statements the entry may hold besides the four imports: where to look for classes, and plugins. */
const ENTRY_STATEMENT = /^@(?:import|source|plugin)\b/;

/** Inspect the Tailwind architecture without printing. */
export async function inspectTailwindStandards({
    root,
    styles,
    frontend,
    src,
    mainScript,
    viteConfigs,
    componentLocalVars = {},
    html = [],
    fontDir,
    packageJson = 'package.json',
}: TailwindStandardsInput): Promise<TailwindStandardsInspection> {
    const { problems, fail } = collectFailures();
    const { exists, read } = repoReader(root);
    const angular = frontend === 'angular';
    const entry = `${styles}/index.css`;
    const tokensFile = `${styles}/tokens.css`;
    const baseFile = `${styles}/base.css`;
    const css = (rel: string): string => (exists(rel) ? blankComments(read(rel)) : '');

    // ── 1. The four files (tokens.css and themes.css are rule 8's, where they are read) ──
    for (const [name, why] of [
        ['index.css', 'It is the one stylesheet the app loads, and what imports Tailwind.'],
        ['base.css', 'It holds the element defaults Preflight leaves out, and the `@font-face` rules.'],
    ] as const) {
        if (!exists(`${styles}/${name}`)) fail(`${styles}/${name}`, 'does not exist', why);
    }

    // ── 2. The entry only imports ───────────────────────────────────────────
    const statements = css(entry)
        .split(/;|\{[\s\S]*?\}/)
        .map((statement) => statement.trim())
        .filter((statement) => statement !== '');
    if (exists(entry) && !/^@import\s+['"]tailwindcss['"]/.test(statements[0] ?? '')) {
        fail(
            entry,
            "does not start with `@import 'tailwindcss'`",
            'Tailwind declares its layers first, so everything after it lands in the right one. Imported later, or not at all, the base layer and the utilities fight in the wrong order.',
        );
    }
    for (const name of ['tokens', 'themes', 'base']) {
        const count = statements.filter((s) =>
            new RegExp(String.raw`^@import\s+['"]\./${RegExp.escape(name)}\.css['"]`).test(s),
        ).length;
        if (exists(entry) && count !== 1) {
            fail(
                entry,
                `imports \`./${name}.css\` ${count === 0 ? 'nowhere' : `${count} times`}`,
                'The entry is the only file that loads the other three. A file it misses never reaches the app; one it loads twice ships twice.',
            );
        }
    }
    const stray = statements.find((statement) => !ENTRY_STATEMENT.test(statement));
    if (stray !== undefined) {
        fail(
            entry,
            `holds a rule (\`${stray.slice(0, 40)}\`), not only imports`,
            'The entry wires the files together. A rule written here has no file of its own, and the next person looks for it in tokens.css, themes.css or base.css.',
        );
    }

    // ── 3. The entry reaches the build, and Sass is gone ───────────────────
    const wiring = { root, src, entry, mainScript };
    problems.push(...(angular ? angularTailwindProblems(wiring) : viteTailwindProblems(wiring, viteConfigs)));
    const styleFiles = [
        ...new Set([...walkFiles(root, [styles, src], { match: /\.(?:css|scss|sass|less|vue)$/ })]),
    ].sort();
    for (const rel of styleFiles.filter((r) => /\.(?:scss|sass|less)$/.test(r))) {
        fail(
            rel,
            'is a preprocessor stylesheet in a Tailwind project',
            'A project styles with Tailwind or with Sass, never both: Tailwind v4 is not built to run through a preprocessor, and two token systems drift apart.',
        );
    }
    const manifest = exists(packageJson) ? readJson(path.join(root, packageJson)) : {};
    for (const dep of dependencyNames(manifest).filter((d) => d === 'sass' || d === 'sass-embedded' || d === 'less')) {
        fail(
            packageJson,
            `depends on \`${dep}\``,
            'Nothing in a Tailwind project compiles through it, so it is a dependency kept for nothing.',
        );
    }

    // ── 4. One @theme, resetting the palette ────────────────────────────────
    const theme = readTailwindTheme((rel) => (exists(rel) ? read(rel) : null), styles);
    if (exists(tokensFile) && theme.themeBlocks !== 1) {
        fail(
            tokensFile,
            `holds ${theme.themeBlocks} \`@theme\` blocks, not one`,
            'Every token lives in one block, so there is one place to look for what a class can be.',
        );
    }
    if (exists(tokensFile) && !theme.resets.some((prefix) => prefix === 'color-' || prefix === '')) {
        fail(
            tokensFile,
            '`@theme` does not reset the palette with `--color-*: initial`',
            "Without it Tailwind's whole palette compiles beside the project's: `bg-blue-500` works next to `bg-accent`, and a hard-coded colour is one autocomplete away.",
        );
    }

    // ── 5. Colours named by role ────────────────────────────────────────────
    for (const name of colourTokens(theme.tokens).keys()) {
        if (name.split('-').some((part) => HUES.has(part)) || /-(?:50|[1-9]00|950)$/.test(name)) {
            fail(
                tokensFile,
                `\`--color-${name}\` is named for its value, not its role`,
                'A theme changes the value and the name has to stay true: `--color-indigo` holding green in the light theme is a lie in every class that reads it. Name what it is for: accent, danger, surface.',
            );
        }
    }

    // ── 6. @theme only in tokens.css, @apply only in base.css ───────────────
    for (const rel of styleFiles.filter((r) => /\.(?:css|vue)$/.test(r))) {
        const source = css(rel);
        if (rel !== tokensFile && /@theme\b/.test(source)) {
            fail(
                rel,
                'declares `@theme`',
                'Tokens live in tokens.css alone, so there is one place to find what a class can be.',
            );
        }
        if (rel !== baseFile && /@apply\b/.test(source)) {
            fail(
                rel,
                'uses `@apply`',
                'A class list used twice is a component, not a rule: `@apply` brings back the stylesheet per component that Tailwind removes. It stays only for markup you do not write, in base.css.',
            );
        }
    }

    // ── 7. A component's styles reference the entry ─────────────────────────
    const own = (rel: string): boolean => rel.startsWith(`${styles}/`);
    const componentStyles = styleFiles.flatMap((rel) => {
        if (own(rel)) return [];
        if (rel.endsWith('.vue')) {
            return [...css(rel).matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style>/g)].map(([, attrs = '', body = '']) => ({
                rel,
                attrs,
                body,
            }));
        }
        return rel.endsWith('.css') ? [{ rel, attrs: '', body: css(rel) }] : [];
    });
    for (const { rel, attrs, body } of componentStyles) {
        if (!angular && rel.endsWith('.css')) {
            fail(
                rel,
                'is a stylesheet outside the styles folder',
                'Components style through classes in their markup. A stylesheet beside one is a second way in that no token check reaches.',
            );
            continue;
        }
        const lang = /\blang=['"](\w+)['"]/.exec(attrs)?.[1];
        if (lang !== undefined && lang !== 'css') {
            fail(
                rel,
                `has a \`<style lang="${lang}">\` block`,
                'Tailwind compiles plain CSS; a preprocessor in one component is a second token system.',
            );
        }
        const reference = /^\s*@reference\s+['"]([^'"]+)['"]/.exec(body)?.[1];
        if (body.trim() !== '' && (reference === undefined || !importsEntry(reference, entry))) {
            fail(
                rel,
                `has styles that do not start with \`@reference\` to \`${entry}\``,
                "A component's styles compile on their own. Without the reference they cannot see the tokens or the theme, and the first `@apply` or `@variant` in them breaks the build.",
            );
        }
    }

    // ── 8. Theme parity, and color-scheme ───────────────────────────────────
    const themes: ThemeSource = { source: 'tailwind', dir: styles, reference: DEFAULT_THEME };
    const { palettes, reference, fallback, themeFile } = readPalettes({ themes, root, read, exists, fail });
    problems.push(...themeParityProblems({ themes, palettes, reference, fallback, themeFile }));
    const schemeless = [
        ...(theme.root?.has('color-scheme') === true ? [] : ['`:root`']),
        ...[...theme.themes]
            .filter(([, decls]) => !decls.has('color-scheme'))
            .map(([name]) => `\`[data-theme='${name}']\``),
    ];
    if (exists(themeFile) && schemeless.length > 0) {
        fail(
            themeFile,
            `${schemeless.join(', ')} set no \`color-scheme\``,
            'It tells the browser whether the theme is light or dark, so scrollbars, form controls and the page behind a late stylesheet match it.',
        );
    }

    // ── 9. Every var() resolves, Tailwind's defaults included ───────────────
    const defaults = tailwindDefaults(root, theme.resets);
    if (defaults === undefined) {
        fail(
            packageJson,
            '`tailwindcss` does not resolve from the project',
            'The entry imports it, so the build cannot run without it. Its default theme is also what a `var(--…)` the project did not declare resolves to.',
        );
    }
    const declared = new Set([...(defaults ?? []), ...Object.keys(componentLocalVars)]);
    const swept = styleFiles.map((rel) => ({ rel, source: css(rel) }));
    problems.push(...unresolvedVarProblems(declared, swept));

    // ── 10. Self-hosted fonts ───────────────────────────────────────────────
    const sweep = [...new Set([...styleFiles, ...html])];
    problems.push(...fontProblems({ root, sweep, packageJson, fontDir, fontFaceFile: baseFile }));

    // ── 11. Prettier sorts against the entry ────────────────────────────────
    if (exists(entry)) problems.push(...(await prettierTailwindProblems(root, entry)));

    return { problems, styleFiles, palettes: [...palettes.keys()], tokenCount: reference?.size ?? 0 };
}

/** Run the gate and print. */
export async function checkTailwindStandards({ root = REPO_ROOT, ...rest }: TailwindStandardsOptions): Promise<void> {
    const report = createGateReport({ name: 'Tailwind architecture' });
    const { problems, styleFiles, palettes, tokenCount } = await inspectTailwindStandards({ root, ...rest });

    for (const { file, what, why } of problems) report.fail(file, what, why);

    report.done({
        summary: `entry wired and importing only the theme files, ${palettes.length} themes agreeing on ${tokenCount} colour tokens named by role, ${styleFiles.length} style files with \`@theme\` and \`@apply\` in their place, no remote font, and Prettier sorting against the entry.`,
        notMachineChecked:
            'Whether a token is the right token, whether a class list has earned a component, grid-vs-flex. The ESLint Tailwind rules own the classes themselves: unknown, built from pieces, arbitrary values, `dark:`.',
    });
}

/**
 * The custom properties Tailwind's default theme declares, without `--`, minus the
 * namespaces the project resets. Undefined when tailwindcss does not resolve.
 */
function tailwindDefaults(root: string, resets: string[]): string[] | undefined {
    let file: string;
    try {
        file = createRequire(path.join(root, 'package.json')).resolve('tailwindcss/theme.css');
    } catch {
        return undefined;
    }
    const { tokens } = themeDeclarations(repoReader(path.dirname(file)).read(path.basename(file)));
    return [...tokens.keys()]
        .filter((name) => !resets.some((prefix) => name.startsWith(`--${prefix}`)))
        .map((name) => name.slice(2));
}
