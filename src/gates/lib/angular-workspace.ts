/**
 * angular.json, the workspace file that holds what a Vite app keeps in vite.config and
 * main.ts: the entry module, the global stylesheets, the Sass load paths, the test options.
 */
import fs from 'node:fs';
import path from 'node:path';

import { readJson, recordAt } from './json.ts';

/** One project's options for one architect target, with the paths they are relative to. */
type AngularTarget = {
    /** angular.json, repo-relative. */
    manifest: string;
    /** The folder holding angular.json, repo-relative (`.` at the root); every path in `options` starts here. */
    dir: string;
    options: Record<string, unknown>;
};

/** The nearest angular.json at or above `from` (repo-relative), or undefined. */
export function findAngularJson(root: string, from: string): string | undefined {
    let dir = path.posix.normalize(from);
    for (;;) {
        const manifest = path.posix.join(dir, 'angular.json');
        if (fs.existsSync(path.join(root, manifest))) return manifest;
        if (dir === '.' || dir === '/') return undefined;
        dir = path.posix.dirname(dir);
    }
}

/** Every project's `options` for `target` (`build`, `test`…) in one angular.json. */
export function angularTargets(root: string, manifest: string, target: string): AngularTarget[] {
    const dir = path.posix.dirname(manifest);
    return Object.values(recordAt(readJson(path.join(root, manifest)), 'projects'))
        .map((project) => recordAt(recordAt(project, 'architect'), target))
        .filter((entry) => Object.keys(entry).length > 0)
        .map((entry) => ({ manifest, dir, options: recordAt(entry, 'options') }));
}
