/**
 * How the Tailwind entry reaches the build, the part each build tool spells its own way:
 * Vite runs `@tailwindcss/vite` and main.ts imports the entry; Angular lists the entry in
 * angular.json `styles` and runs `@tailwindcss/postcss` from `.postcssrc.json`. Prettier
 * sorts the classes against the same entry.
 */
import path from 'node:path';

import { resolveConfig, resolveConfigFile } from 'prettier';

import { angularTargets, findAngularJson } from './angular-workspace.ts';
import { repoReader } from './files.ts';
import { listAt, readJson, recordAt, stringAt } from './json.ts';
import { collectFailures, type GateFailure } from './report.ts';

type TailwindWiring = {
    root: string;
    /** The source tree, repo-relative: angular.json is found walking up from it. */
    src: string;
    /** The entry stylesheet, repo-relative. */
    entry: string;
    /** The script that starts the app, repo-relative. */
    mainScript: string;
};

/** The PostCSS config files Angular's builder reads, beside angular.json. */
const POSTCSS_CONFIGS = ['.postcssrc.json', 'postcss.config.json'];

/** Vite: main.ts imports the entry and no other stylesheet, and every config runs the plugin. */
export function viteTailwindProblems(
    { root, entry, mainScript }: TailwindWiring,
    viteConfigs: string[],
): GateFailure[] {
    const { problems, fail } = collectFailures();
    const { exists, read } = repoReader(root);
    const imports = [...(exists(mainScript) ? read(mainScript) : '').matchAll(/import\s+['"]([^'"]+\.css)['"]/g)].map(
        ([, spec = '']) => spec,
    );
    if (!imports.some((spec) => importsEntry(spec, entry))) {
        fail(
            mainScript,
            `does not import \`${entry}\``,
            'The entry is the one stylesheet the app loads: it brings in Tailwind, the tokens, the themes and the base layer. Without the import no class has any CSS.',
        );
    }
    if (imports.length > 1) {
        fail(
            mainScript,
            `imports ${imports.length} stylesheets`,
            'Every global rule reaches the bundle through the entry. A second stylesheet is a second way in, and a rule both reach ships twice.',
        );
    }
    for (const viteConfig of viteConfigs) {
        if (!exists(viteConfig)) {
            fail(viteConfig, 'does not exist', 'It runs the Tailwind plugin that turns the classes into CSS.');
            continue;
        }
        const source = read(viteConfig);
        const name = /import\s+(\w+)\s+from\s+['"]@tailwindcss\/vite['"]/.exec(source)?.[1];
        if (name === undefined || !new RegExp(String.raw`\b${RegExp.escape(name)}\(`).test(source)) {
            fail(
                viteConfig,
                'does not run `@tailwindcss/vite` in `plugins`',
                'The plugin is what scans the source for class names and generates their CSS. Without it the entry imports Tailwind and nothing builds the utilities.',
            );
        }
    }
    return problems;
}

/** Angular: main.ts imports no stylesheet, angular.json lists the entry alone, PostCSS runs Tailwind. */
export function angularTailwindProblems({ root, src, entry, mainScript }: TailwindWiring): GateFailure[] {
    const { problems, fail } = collectFailures();
    const { exists, read } = repoReader(root);
    if (exists(mainScript) && /import\s+['"][^'"]+\.css['"]/.test(read(mainScript))) {
        fail(
            mainScript,
            'imports a stylesheet',
            "Angular's builder takes the global stylesheets from angular.json `styles`, not from an import in TypeScript.",
        );
    }
    const manifest = findAngularJson(root, src);
    if (manifest === undefined) {
        fail(src, 'has no angular.json above it', 'It lists the global stylesheet the app loads.');
        return problems;
    }
    for (const { dir, options } of angularTargets(root, manifest, 'build')) {
        const globals = listAt(options, 'styles').flatMap((item) => {
            const input = typeof item === 'string' ? item : stringAt(item, 'input');
            return input === undefined ? [] : [path.posix.join(dir, input)];
        });
        if (globals.length !== 1 || globals[0] !== entry) {
            fail(
                manifest,
                `lists ${globals.length === 0 ? 'no global stylesheet' : globals.map((rel) => `\`${rel}\``).join(', ')} in \`styles\`, not \`${entry}\` alone`,
                'The entry is the one stylesheet the app loads. Without it no class has any CSS; a second stylesheet beside it is a second way in, and a rule both reach ships twice.',
            );
        }
    }
    const dir = path.posix.dirname(manifest);
    const config = POSTCSS_CONFIGS.map((name) => path.posix.join(dir, name)).find((rel) => exists(rel));
    const plugins = config === undefined ? {} : recordAt(readJson(path.join(root, config)), 'plugins');
    if (!('@tailwindcss/postcss' in plugins)) {
        fail(
            config ?? path.posix.join(dir, '.postcssrc.json'),
            config === undefined ? 'does not exist' : 'does not list `@tailwindcss/postcss` in `plugins`',
            "Angular's builder runs Tailwind through PostCSS, and reads the plugin list from this file beside angular.json. Without it the entry imports Tailwind and nothing builds the utilities.",
        );
    }
    return problems;
}

/**
 * Prettier sorts the classes: the Tailwind plugin is the last one, so no other plugin
 * reorders after it, and `tailwindStylesheet` names the entry, so it sorts the project's
 * own utilities, not only Tailwind's defaults.
 */
export async function prettierTailwindProblems(root: string, entry: string): Promise<GateFailure[]> {
    const { problems, fail } = collectFailures();
    const file = path.join(root, entry);
    const configFile = await resolveConfigFile(file);
    const config = configFile === null ? null : await resolveConfig(file);
    if (configFile === null || config === null) {
        fail(
            null,
            'no Prettier config applies to the source',
            'Prettier is what sorts the classes, through its Tailwind plugin.',
        );
        return problems;
    }
    const rel = path.relative(root, configFile);
    const plugins = (config.plugins ?? []).map((plugin) => (typeof plugin === 'string' ? plugin : ''));
    const at = plugins.findIndex((plugin) => plugin.includes('prettier-plugin-tailwindcss'));
    if (at === -1) {
        fail(
            rel,
            'does not load `prettier-plugin-tailwindcss`',
            'It sorts the classes in one order everywhere. Without it the order is whatever each author typed, and every review argues about it.',
        );
    } else if (at !== plugins.length - 1) {
        fail(
            rel,
            'loads `prettier-plugin-tailwindcss` before another plugin',
            'It has to run last: a plugin after it formats the same attributes again and undoes the sort.',
        );
    }
    const stylesheet = stringAt(config, 'tailwindStylesheet');
    if (stylesheet === undefined || path.resolve(path.dirname(configFile), stylesheet) !== file) {
        fail(
            rel,
            `\`tailwindStylesheet\` is not \`${entry}\``,
            "The plugin learns the project's utilities from the entry. Pointed elsewhere, or at nothing, it sorts against Tailwind's defaults and misplaces every class the tokens add.",
        );
    }
    return problems;
}

/** Whether an import or `@reference` specifier names the entry: its folder and `index.css`, by alias or relative path. */
export function importsEntry(specifier: string, entry: string): boolean {
    return specifier.endsWith(`${path.posix.basename(path.posix.dirname(entry))}/index.css`);
}
