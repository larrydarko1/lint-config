/**
 * How the tokens reach every component, the part of the SCSS architecture each build
 * tool spells its own way: Vite prepends `_variables.scss` to every SFC through
 * `additionalData`; Angular lists the entry in angular.json `styles` and puts the
 * styles folder on Sass's load path, so each component stylesheet `@use`s the tokens.
 */
import path from 'node:path';

import { angularTargets, findAngularJson } from './angular-workspace.ts';
import { repoReader } from './files.ts';
import { listAt, recordAt, stringAt } from './json.ts';
import type { GateFailure } from './report.ts';

type StyleWiring = {
    root: string;
    /** The source tree, repo-relative: angular.json is found walking up from it. */
    src: string;
    /** The styles folder, repo-relative. */
    styles: string;
    /** The script that starts the app, repo-relative. */
    mainScript: string;
    /** The specifier components load the tokens by. */
    injectedSpecifier: string;
    /** Whether that specifier resolves to `_variables.scss`. */
    resolves: boolean;
};

/** Rule 5 for Vite: each config injects `_variables.scss` into every SFC, and spares the entry. */
export function viteWiringProblems(
    { root, styles, injectedSpecifier, resolves }: StyleWiring,
    viteConfigs: string[],
    injectionGuard: string,
): GateFailure[] {
    const { exists, read } = repoReader(root);
    const problems: GateFailure[] = [];
    const fail = (file: string, what: string, why: string): void => void problems.push({ file, what, why });
    for (const viteConfig of viteConfigs) {
        if (!exists(viteConfig)) {
            fail(
                viteConfig,
                'does not exist',
                'It carries the injection that puts the tokens in scope inside every SFC.',
            );
            continue;
        }
        const configSrc = read(viteConfig);
        const additionalData = /additionalData:\s*([\s\S]{0,400}?)\n\s*\},/.exec(configSrc);
        if (!configSrc.includes('additionalData:')) {
            fail(
                viteConfig,
                'has no `css.preprocessorOptions.scss.additionalData`',
                'It is what prepends the token `@use` to every SFC style block. Without it every `$`-variable in every component is an undefined-variable error.',
            );
            continue;
        }
        if (!resolves) {
            fail(
                viteConfig,
                `injects \`${injectedSpecifier}\`, which is not ${styles}/_variables.scss`,
                'Only _variables.scss is safe to prepend to every SFC, because it only declares. Inject the folder and Sass loads index.scss, which emits every global rule once per component.',
            );
        }
        if (!new RegExp(String.raw`@use\s+['"]${RegExp.escape(injectedSpecifier)}['"]\s+as\s+\*`).test(configSrc)) {
            fail(
                viteConfig,
                `additionalData does not inject \`@use '${injectedSpecifier}' as *\``,
                'The `as *` is what puts the tokens in the SFC’s own namespace; without it every reference needs a prefix. And it must name the module this gate walked for purity — inject anything else and the emit-once-per-component rule above is checking the wrong file.',
            );
        }
        const guard = (additionalData?.[1] ?? '').replaceAll(injectedSpecifier, '');
        if (additionalData !== null && !guard.includes(injectionGuard)) {
            fail(
                viteConfig,
                'additionalData does not exempt the styles directory',
                `Vite hands the preprocessor the entry stylesheet as well as every SFC, so without a \`${injectionGuard}\` test the entry is given a \`@use\` of the module it already loads. Sass fails the whole build on the circular load, and the message points at the wrong file.`,
            );
        }
    }
    return problems;
}

/**
 * Rules 3 and 5 for Angular: main.ts imports no stylesheet, and angular.json lists the
 * entry alone and puts the styles folder on the load path.
 */
export function angularWiringProblems(wiring: StyleWiring): GateFailure[] {
    const { root, src, styles, mainScript, injectedSpecifier, resolves } = wiring;
    const { exists, read } = repoReader(root);
    const problems: GateFailure[] = [];
    const fail = (file: string, what: string, why: string): void => void problems.push({ file, what, why });
    const entryPath = `${styles}/index.scss`;
    if (exists(mainScript) && /import\s+['"][^'"]*\.scss['"]/.test(read(mainScript))) {
        fail(
            mainScript,
            'imports a stylesheet',
            "Angular's builder takes the global stylesheets from angular.json `styles`, not from an import in TypeScript.",
        );
    }
    if (!resolves) {
        fail(
            `${styles}/_variables.scss`,
            `is not what \`${injectedSpecifier}\` resolves to`,
            'Component stylesheets `@use` the tokens by that name, and only _variables.scss is safe to load once per component, because it only declares. Name the folder and Sass loads index.scss, which emits every global rule once per component.',
        );
    }
    const manifest = findAngularJson(root, src);
    if (manifest === undefined) {
        fail(
            src,
            'has no angular.json above it',
            'It lists the global stylesheet and the Sass load path that puts the tokens in reach of every component.',
        );
        return problems;
    }
    const builds = angularTargets(root, manifest, 'build');
    if (builds.length === 0) {
        fail(manifest, 'has no build target', 'Its options list the global stylesheet and the Sass load path.');
    }
    for (const { dir, options } of builds) {
        const globals = listAt(options, 'styles').flatMap((entry) => {
            const input = typeof entry === 'string' ? entry : stringAt(entry, 'input');
            return input === undefined ? [] : [path.posix.join(dir, input)];
        });
        if (globals.length !== 1 || globals[0] !== entryPath) {
            fail(
                manifest,
                `lists ${globals.length === 0 ? 'no global stylesheet' : globals.map((rel) => `\`${rel}\``).join(', ')} in \`styles\`, not \`${entryPath}\` alone`,
                'The entry point is the single way global rules reach the bundle. Without it no global rule ships; a second stylesheet beside it is a second way in, and a rule both reach ships twice.',
            );
        }
        const loadPaths = listAt(recordAt(options, 'stylePreprocessorOptions'), 'includePaths').flatMap((entry) =>
            typeof entry === 'string' ? [path.posix.join(dir, entry).replace(/\/$/, '')] : [],
        );
        if (!loadPaths.includes(styles)) {
            fail(
                manifest,
                `\`stylePreprocessorOptions.includePaths\` does not list \`${styles}\``,
                `It is what lets every component stylesheet load the tokens by name, \`@use '${injectedSpecifier}' as *\`, instead of by a relative path that breaks each time the component moves.`,
            );
        }
    }
    return problems;
}

/**
 * Rule 6: what a component's styles may load. Vite already injects the tokens, so an SFC
 * loads them again for nothing; an Angular component stylesheet loads them and nothing else.
 * @param components Each SFC or component stylesheet, its source comments stripped.
 */
export function componentLoadProblems(
    angular: boolean,
    components: { rel: string; source: string }[],
    injectedSpecifier: string,
): GateFailure[] {
    if (!angular) {
        const manual = new RegExp(String.raw`@use\s+['"]${RegExp.escape(injectedSpecifier)}`);
        return components
            .filter(({ source }) => manual.test(source))
            .map(({ rel }) => ({
                file: rel,
                what: 'manually `@use`s the module Vite already injects',
                why: 'The injection puts it in scope in every SFC. A manual `@use` is redundant at best, and the day the file it names starts emitting, this component ships a second copy of it.',
            }));
    }
    return components.flatMap(({ rel, source }) =>
        [...source.matchAll(/@(?:use|forward|import)\s+['"]([^'"]+)['"]/g)]
            .map(([, spec = '']) => spec)
            .filter((spec) => !spec.startsWith('sass:') && spec !== injectedSpecifier)
            .map((spec) => ({
                file: rel,
                what: `loads \`${spec}\`, but a component stylesheet loads only \`${injectedSpecifier}\``,
                why: 'Angular compiles each component stylesheet on its own, so every rule a module it loads emits ships once per component. _variables.scss is the one module checked to emit nothing: a shared mixin or function belongs behind it.',
            })),
    );
}
