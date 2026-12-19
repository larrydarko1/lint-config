/**
 * The settings larry.config.ts names wherever the family leaves a choice. `larry init` asks
 * for each, offering the value the project shows: what it depends on and how it is laid out.
 * `larry upgrade` writes that value into a config that leaves a choice out, and says to check it.
 */
import path from 'node:path';

import { architectureOf, architecturesFor, type Architecture } from '../eslint/architecture.ts';
import {
    NO_DATABASE,
    assumedDatabase,
    databaseOf,
    databasesFor,
    isDatabaseFamily,
    type Database,
} from '../eslint/database.ts';
import {
    FRONTENDS,
    STYLINGS,
    frameworkOf,
    isAppFamily,
    stylingOf,
    type Frontend,
    type Styling,
} from '../eslint/frontend.ts';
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

/** A setting larry.config.ts names where the family leaves a choice. */
export type Choice = (typeof CHOICES)[number];

/** A choice as the project shows it: the value, and what shows it, or null when nothing does and the value is the family's guess. */
export type Found = { value: string; shownBy: string | null };

/** In the order init asks: the styling once the frontend is known. */
export const CHOICES = ['frontend', 'styling', 'database', 'architecture'] as const;

/** What each choice says about a project, for a message naming its flag. */
export const CHOICE_MEANINGS: Record<Choice, string> = {
    frontend: 'the framework its frontend is built with',
    styling: 'how its frontend is styled',
    database: 'what it stores its data in',
    architecture: 'how its backend is built',
};

/** Each database with a client that shows it, the first a project depends on winning. */
const DATABASE_CLIENTS: readonly (readonly [string, string])[] = [
    ['postgres', 'kysely'],
    ['postgres', 'pg'],
    ['supabase', '@supabase/supabase-js'],
    ['mongo', 'mongodb'],
];

/** Each choice the family has, as the project shows it. */
export function findChoices(tree: Tree, family: PresetName): Partial<Record<Choice, Found>> {
    const lists = dependencyLister(tree, family);
    const found: Record<Choice, Found> = {
        frontend: frontendFrom(lists),
        styling: stylingFrom(lists),
        database: databaseFrom(family, lists),
        architecture: architectureFrom(tree, family),
    };
    return Object.fromEntries(
        CHOICES.filter((choice) => optionsFor(family, choice).length > 0).map((choice) => [choice, found[choice]]),
    );
}

/** What the project shows for each choice, the family's guess where nothing does. */
export function detectChoices(tree: Tree, family: PresetName): Choices {
    const found = Object.entries(findChoices(tree, family)).map(([choice, { value }]): [string, string] => [
        choice,
        value,
    ]);
    const choices = choicesOf(family, Object.fromEntries(found));
    // Every value found is one of the family's options, so a problem here is a bug.
    if ('problem' in choices) throw new Error(choices.problem);
    return choices;
}

/** The values `choice` may take in a project of `family`, in the order init offers them: none where the family leaves no choice. */
export function optionsFor(family: PresetName, choice: Choice): readonly string[] {
    switch (choice) {
        case 'frontend':
            return isAppFamily(family) ? FRONTENDS : [];
        case 'styling':
            return isAppFamily(family) ? STYLINGS : [];
        case 'database':
            return isDatabaseFamily(family) ? [...databasesFor(family), NO_DATABASE] : [];
        case 'architecture':
            return architecturesFor(family);
    }
}

/**
 * The choices `stated` names, held to the family. A choice with a single value needs none
 * stated: there is nothing to choose.
 */
export function choicesOf(family: PresetName, stated: Partial<Record<Choice, string>>): Choices | { problem: string } {
    const value = (choice: Choice): string | undefined => {
        const options = optionsFor(family, choice);
        return stated[choice] ?? (options.length === 1 ? options[0] : undefined);
    };
    const frontend = frameworkOf(family, value('frontend'));
    if ('problem' in frontend) return frontend;
    const styling = stylingOf(family, frontend.frontend, value('styling'));
    if ('problem' in styling) return styling;
    const database = databaseOf(family, value('database'));
    if ('problem' in database) return database;
    const architecture = architectureOf(family, value('architecture'));
    if ('problem' in architecture) return architecture;
    return { ...frontend, ...styling, ...database, ...architecture };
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

function frontendFrom(lists: (name: string) => boolean): Found {
    if (lists('@angular/core')) return { value: 'angular', shownBy: 'depends on @angular/core' };
    if (lists('react')) return { value: 'react', shownBy: 'depends on react' };
    return { value: 'vue', shownBy: lists('vue') ? 'depends on vue' : null };
}

function stylingFrom(lists: (name: string) => boolean): Found {
    if (lists('tailwindcss')) return { value: 'tailwind', shownBy: 'depends on tailwindcss' };
    return { value: 'scss', shownBy: lists('sass') ? 'depends on sass' : null };
}

/** The database whose client the project depends on, where the family may name it; else the family's guess. */
function databaseFrom(family: PresetName, lists: (name: string) => boolean): Found {
    const options = optionsFor(family, 'database');
    const shown = DATABASE_CLIENTS.find(([database, client]) => options.includes(database) && lists(client));
    if (shown !== undefined) return { value: shown[0], shownBy: `depends on ${shown[1]}` };
    return { value: assumedDatabase(family) ?? NO_DATABASE, shownBy: null };
}

/** Hexagonal where the family allows it and the core package has source, layered otherwise. */
function architectureFrom(tree: Tree, family: PresetName): Found {
    const { core } = HEXAGONAL_WORKSPACES;
    if (optionsFor(family, 'architecture').includes('hexagonal') && tree.list(core).includes('src')) {
        return { value: 'hexagonal', shownBy: `has ${core}/src` };
    }
    return { value: 'layered', shownBy: null };
}
