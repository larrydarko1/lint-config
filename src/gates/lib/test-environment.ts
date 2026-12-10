/**
 * The DOM environment the unit tests run on (testing gate, rule 9): a Vitest config's
 * `environment`, or what Angular's unit-test builder picks from angular.json.
 */
import fs from 'node:fs';
import path from 'node:path';

import { angularTargets } from './angular-workspace.ts';
import { dependencyNames, listAt, readJson, stringAt } from './json.ts';

export type DomEnvironment = {
    /** The environment the standard names, e.g. `jsdom`. */
    name: string;
    /** The config that sets it: a Vitest config, or angular.json. */
    config: string;
    /** A named Vitest project inside that config, where the config has more than one. */
    project?: string;
};

/** Where Angular's builder looks for a Vitest config when `runnerConfig` is `true`. */
const RUNNER_CONFIGS = [
    'vitest-base.config.ts',
    'vitest-base.config.mts',
    'vitest-base.config.js',
    'vitest-base.config.mjs',
];

/** The environment `environment` names, or null when the config does not read as one. */
export function configuredEnvironment(root: string, { config, project }: DomEnvironment): string | null {
    if (path.basename(config) === 'angular.json') return angularEnvironment(root, config);
    // Works for a named project's block and for a single-project config alike.
    const projectBlock = project === undefined ? '' : `name:\\s*'${RegExp.escape(project)}',[\\s\\S]{0,200}?`;
    const source = fs.readFileSync(path.join(root, config), 'utf8');
    return new RegExp(`${projectBlock}environment:\\s*'([\\w-]+)'`).exec(source)?.[1] ?? null;
}

/**
 * The builder's choice: the browsers listed in `browsers`; else the runner config's
 * `environment`; else `happy-dom` when the app depends on it, and `jsdom` otherwise.
 */
function angularEnvironment(root: string, config: string): string | null {
    const [test] = angularTargets(root, config, 'test');
    if (test === undefined) return null;
    const { dir, options } = test;
    const browsers = listAt(options, 'browsers').filter((entry) => typeof entry === 'string');
    if (browsers.length > 0) return browsers.join(', ');
    const runnerConfig =
        options['runnerConfig'] === true
            ? RUNNER_CONFIGS.find((name) => fs.existsSync(path.join(root, dir, name)))
            : stringAt(options, 'runnerConfig');
    const set =
        runnerConfig === undefined
            ? null
            : configuredEnvironment(root, { name: '', config: path.posix.join(dir, runnerConfig) });
    if (set !== null) return set;
    const manifest = path.join(root, dir, 'package.json');
    return fs.existsSync(manifest) && dependencyNames(readJson(manifest)).includes('happy-dom') ? 'happy-dom' : 'jsdom';
}
