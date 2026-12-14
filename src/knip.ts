/**
 * knip enables a plugin only when the project lists its package. The linters come
 * from this package instead, so without this their config files read as unused and
 * their CLIs and plugins as unlisted. Only those are ignored: knip warns about
 * ignore entries that match nothing. larry.config.ts and the i18n key checkers' configs
 * (i18next-cli's, transloco-keys-manager's) are made entry points the same way, since no
 * plugin knows them.
 */
import fs from 'node:fs';
import path from 'node:path';

import type { KnipConfiguration } from 'knip';

import { CONFIG_FILES } from './config.ts';
import { databaseTools, resolveDatabase, type Database } from './eslint/database.ts';
import { isFamily } from './eslint/presets.ts';
import { readStatedConfig, readStatedFamily } from './eslint/stated-config.ts';
import { I18NEXT_CONFIGS, TRANSLOCO_CONFIGS } from './gates/lib/i18n-key-checkers.ts';
import { PROJECT_CLIS } from './toolchain.ts';

type PackageEntriesOptions = {
    /** The package's directory. Defaults to the working directory, where knip and the gates run. */
    root?: string;
    /** Where the build writes. Defaults to `dist`. */
    outDir?: string;
    /** Where the build reads from. Defaults to `src`. */
    rootDir?: string;
};

/** The manifest fields that point an installer at a built file. */
const ENTRY_FIELDS = ['exports', 'main', 'bin'];

/** What stylelint.ts and commitlint.ts resolve to absolute paths, which knip's plugins read back as names. */
const CONFIG_PLUGINS = [
    'stylelint-config-standard',
    'stylelint-config-standard-scss',
    'stylelint-scss',
    'stylelint-declaration-strict-value',
    'postcss-html',
    '@commitlint/config-conventional',
];

/**
 * What knip takes as entry points when a workspace names none. Naming one replaces these,
 * so adding a config file to a workspace that names none writes them in as well.
 */
const KNIP_DEFAULT_ENTRY = [
    '{index,cli,main}.{js,mjs,cjs,jsx,ts,tsx,mts,cts}!',
    'src/{index,cli,main}.{js,mjs,cjs,jsx,ts,tsx,mts,cts}!',
];

/**
 * @param config The project's knip config.
 * @param root The project's directory. Defaults to the working directory, where knip runs.
 * @returns The config, with the plugins for this package's CLIs switched on and the configs only a CLI loads entry points.
 */
export function knip(config: KnipConfiguration, root = process.cwd()): KnipConfiguration {
    const bins = Object.values(PROJECT_CLIS);
    // Deno resolves the functions' imports from its own deno.json, which knip does not read.
    const { ownToolchain, binaries } = databaseTools(statedDatabase(root));
    const ignore = [...ownToolchain.map((dir) => `${dir}/**`), ...[config.ignore ?? []].flat()];
    return {
        ...(Object.fromEntries(bins.map((bin) => [bin, true])) as KnipConfiguration),
        ...withConfigEntries(config, root),
        ...(ignore.length > 0 ? { ignore } : {}),
        ignoreBinaries: [...bins, ...binaries, ...(config.ignoreBinaries ?? [])],
        ignoreDependencies: [...CONFIG_PLUGINS, ...(config.ignoreDependencies ?? [])],
    };
}

/**
 * The source files behind a published package's entry points, read back from what its
 * manifest points at: `./dist/gates/audit.js` in `exports`, `main` or `bin` is
 * `src/gates/audit.ts`. Declarations are skipped, and a subpath pattern stays a glob.
 * knip takes them as `entry` (with a `!` each, so `--production` keeps them), and the
 * dead-code gate as `publicApi`, so both read the API from the same place.
 */
export function packageEntries(options: PackageEntriesOptions = {}): string[] {
    const { root = process.cwd(), outDir = 'dist', rootDir = 'src' } = options;
    const manifest: unknown = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const pointed =
        typeof manifest === 'object' && manifest !== null
            ? Object.entries(manifest).flatMap(([field, value]: [string, unknown]) =>
                  ENTRY_FIELDS.includes(field) ? [value] : [],
              )
            : [];
    const targets = (value: unknown): string[] => {
        if (typeof value === 'string') return [value];
        if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(targets);
        return [];
    };
    const sources = pointed.flatMap(targets).flatMap((target) => {
        const file = path.posix.normalize(target);
        const ext = /\.([cm]?)js$/.exec(file);
        if (!file.startsWith(`${outDir}/`) || ext === null) return [];
        return [`${rootDir}/${file.slice(outDir.length + 1, ext.index)}.${ext[1] ?? ''}ts`];
    });
    return [...new Set(sources)];
}

/** The database larry.config.ts names, or null where it names no family knip can hold it to. */
function statedDatabase(root: string): Database | null {
    const family = readStatedFamily(root);
    return isFamily(family) ? resolveDatabase(family, readStatedConfig(root, family)) : null;
}

/**
 * The config with each file only a CLI loads made an entry of the workspace that holds it:
 * nothing imports one, so knip would read it as unused. larry.config.ts, at the root, is a
 * production entry, since what it imports from the project is used; the key checker's config,
 * which the i18n gate asks an app for beside its package.json, is a development one.
 */
function withConfigEntries(config: KnipConfiguration, root: string): KnipConfiguration {
    const found = (dir: string, names: readonly string[]): string[] =>
        names.filter((name) => fs.existsSync(path.join(root, dir, name))).slice(0, 1);
    const keyCheckers = (dir: string): string[] => [...found(dir, I18NEXT_CONFIGS), ...found(dir, TRANSLOCO_CONFIGS)];
    const rootFiles = [...found('.', CONFIG_FILES).map((file) => `${file}!`), ...keyCheckers('.')];
    const addEntry = <TWorkspace extends { entry?: string | string[] | undefined }>(
        workspace: TWorkspace,
        files: string[],
    ): TWorkspace =>
        files.length === 0
            ? workspace
            : {
                  ...workspace,
                  entry: [...(workspace.entry === undefined ? KNIP_DEFAULT_ENTRY : [workspace.entry].flat()), ...files],
              };
    if (config.workspaces === undefined) return addEntry(config, rootFiles);
    const workspaces = Object.fromEntries(
        Object.entries(config.workspaces).map(([dir, workspace]) => [
            dir,
            dir === '.' ? workspace : addEntry(workspace, keyCheckers(dir)),
        ]),
    );
    if (rootFiles.length > 0) workspaces['.'] = addEntry(config.workspaces['.'] ?? {}, rootFiles);
    return { ...config, workspaces };
}
