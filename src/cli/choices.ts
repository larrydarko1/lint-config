/**
 * The settings larry.config.ts names wherever the family leaves a choice, read from what
 * the project depends on and how it is laid out. `larry init` writes them into a new config,
 * and `larry upgrade` into the one it writes for a project that had none.
 */
import path from 'node:path';

import type { Architecture } from '../eslint/architecture.ts';
import { BACKEND_FAMILIES, DATABASES, assumedDatabase, isDatabaseFamily, type Database } from '../eslint/database.ts';
import { isAppFamily, type Frontend, type Styling } from '../eslint/frontend.ts';
import { HEXAGONAL_WORKSPACES } from '../eslint/fullstack-layout.ts';
import { FULLSTACK_WORKSPACES, type PresetName } from '../eslint/presets.ts';
import { isRecord } from '../gates/lib/json.ts';
import type { Tree } from './migrations/tree.ts';

export type Choices = {
    /** The framework an app's frontend is built with, or null for a family that has none. */
    frontend: Frontend | null;
    /** How an app's frontend is styled, or null for a family that has none. */
    styling: Styling | null;
    /** What the project stores its data in, or null for a family that stores none. */
    database: Database | null;
    /** How the backend is layered, or null for a family with no backend. */
    architecture: Architecture | null;
};

export function detectChoices(tree: Tree, family: PresetName): Choices {
    const lists = dependencyLister(tree, family);
    const app = isAppFamily(family);
    return {
        frontend: app ? frontendOf(lists) : null,
        styling: app ? (lists('tailwindcss') ? 'tailwind' : 'scss') : null,
        database: detectDatabase(family, lists),
        architecture: detectArchitecture(tree, family),
    };
}

/** The lines naming each choice the family has, for larry.config.ts's `defineConfig({ … })`. */
export function choiceLines(family: PresetName, choices: Choices): string[] {
    const { frontend, styling, database, architecture } = choices;
    return [
        ...(frontend === null ? [] : [`    frontend: '${frontend}',`]),
        ...(styling === null ? [] : [`    styling: '${styling}',`]),
        ...(isDatabaseFamily(family) ? [`    database: '${database ?? 'none'}',`] : []),
        ...(architecture === null ? [] : [`    architecture: '${architecture}',`]),
    ];
}

/**
 * Whether the project depends on a package. A full-stack app's workspaces each have a
 * package.json of their own, so their dependencies count too: the ones package.json lists,
 * and the family's, which a repository may not list yet.
 */
function dependencyLister(tree: Tree, family: PresetName): (name: string) => boolean {
    const { frontend, api, services } = FULLSTACK_WORKSPACES;
    const workspaces =
        family === 'fullstack' ? [...new Set([...declaredWorkspaces(tree), frontend, api, ...services])] : [];
    const manifests = ['package.json', ...workspaces.map((workspace) => path.posix.join(workspace, 'package.json'))]
        .map((file) => tree.read(file))
        .filter((text) => text !== undefined)
        .map((text): unknown => JSON.parse(text));
    return (name): boolean =>
        manifests.some((read) =>
            ['dependencies', 'devDependencies'].some((field) => {
                const deps = isRecord(read) ? read[field] : undefined;
                return isRecord(deps) && Object.hasOwn(deps, name);
            }),
        );
}

/** package.json `workspaces`, with a trailing `/*` expanded to the folders under it that hold a package.json. */
function declaredWorkspaces(tree: Tree): string[] {
    const text = tree.read('package.json');
    const manifest: unknown = text === undefined ? undefined : JSON.parse(text);
    const field = isRecord(manifest) ? manifest['workspaces'] : undefined;
    // The object form (yarn's) keeps the list under `packages`.
    const list = isRecord(field) ? field['packages'] : field;
    if (!Array.isArray(list)) return [];
    return list
        .filter((entry): entry is string => typeof entry === 'string')
        .flatMap((entry) => {
            if (!entry.endsWith('/*')) return [entry];
            const parent = entry.slice(0, -2);
            return tree
                .list(parent)
                .map((name) => `${parent}/${name}`)
                .filter((workspace) => tree.exists(`${workspace}/package.json`));
        });
}

/** The framework an app depends on: Angular when it lists `@angular/core`, React when it lists `react`, Vue otherwise. */
function frontendOf(lists: (name: string) => boolean): Frontend {
    if (lists('@angular/core')) return 'angular';
    return lists('react') ? 'react' : 'vue';
}

/** The database the client in the manifest talks to, where the family may store data there; else the family's assumed one, which the config then names for the project to correct. */
function detectDatabase(family: PresetName, lists: (name: string) => boolean): Database | null {
    const fallback = assumedDatabase(family);
    if (fallback !== null && (lists('kysely') || lists('pg'))) return 'postgres';
    const supabase: readonly PresetName[] = DATABASES.supabase.families;
    return supabase.includes(family) && lists('@supabase/supabase-js') ? 'supabase' : fallback;
}

/** Hexagonal for a full-stack repository with a core package where its standard puts one, layered for any other backend, null for a family with none. */
function detectArchitecture(tree: Tree, family: PresetName): Architecture | null {
    const backends: readonly PresetName[] = BACKEND_FAMILIES;
    if (!backends.includes(family)) return null;
    return family === 'fullstack' && tree.list(HEXAGONAL_WORKSPACES.core).includes('src') ? 'hexagonal' : 'layered';
}
